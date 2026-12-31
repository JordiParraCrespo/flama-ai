import { ExceptionBase } from '@flama/backend-ddd';
import {
  type ArgumentsHost,
  Catch,
  type ExceptionFilter,
  HttpException,
  HttpStatus,
  Injectable,
  Logger,
  Optional,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { Request, Response } from 'express';
import { ZodValidationException } from 'nestjs-zod';
import { ZodError, type ZodIssue } from 'zod';
import { AppError } from '../errors/app.error';
import {
  buildProblemDetails,
  DEFAULT_ERROR_TYPE_BASE_URL,
  type InvalidParam,
  PROBLEM_JSON_CONTENT_TYPE,
  type ProblemDetails,
  problemTypeFor,
  titleForStatus,
} from '../errors/problem-details';
import { recordErrorCode, recordFailureLogged, stripQuery } from '../logging/pino-http-options';
import { boundUpstreamWords } from '../logging/upstream-words';
import { RequestContextService } from '../services/request-context.service';

/** What a 5xx tells the client. Anything more would leak internals. */
const INTERNAL_ERROR_DETAIL =
  'An unexpected error occurred. Quote the correlation id when reporting it.';

/**
 * Translates every exception into an RFC 7807 problem document served as
 * `application/problem+json`.
 *
 * @see https://datatracker.ietf.org/doc/html/rfc7807
 *
 * The five standard members are always present or deliberately omitted:
 * `type` (the catalog entry, or `about:blank` when the status says it all),
 * `title` (stable per problem type), `status`, `detail` (specific to this
 * occurrence) and `instance` (the request path). `code`, `correlationId`,
 * `timestamp` and `invalidParams` are extension members.
 *
 * 5xx responses never carry the underlying message — the correlation id is
 * what ties the client's report back to the logged stack trace.
 *
 * Every 5xx is logged here, once, with its stack; the request's own line then
 * only says how it completed. A 4xx is logged here only when a system we do not
 * run refused the call: the answer leaves its words out, so this line is where
 * they are.
 */
@Injectable()
@Catch()
export class AllExceptionsFilter implements ExceptionFilter {
  private readonly logger = new Logger(AllExceptionsFilter.name);
  private readonly typeBaseUrl: string;

  constructor(@Optional() configService?: ConfigService) {
    this.typeBaseUrl =
      configService?.get<string>('app.errorTypeBaseUrl') ?? DEFAULT_ERROR_TYPE_BASE_URL;
  }

  catch(exception: unknown, host: ArgumentsHost) {
    const ctx = host.switchToHttp();
    const response = ctx.getResponse<Response>();
    const request = ctx.getRequest<Request>();

    const problem = this.toProblemDetails(exception, {
      instance: request?.originalUrl ?? request?.url,
      correlationId: RequestContextService.getCorrelationId(),
    });

    const said = exception instanceof AppError ? exception.upstreamMessage : undefined;
    if (problem.status >= HttpStatus.INTERNAL_SERVER_ERROR) {
      this.logger.error(headlineOf(problem), stackOf(exception, said));
      recordFailureLogged(response);
    } else if (said) {
      this.logger.warn({
        message: headlineOf(problem),
        errorCode: problem.code,
        said: boundUpstreamWords(said),
      });
    }

    recordErrorCode(response, problem.code);

    // A stream that failed partway: there is no document left to send, and
    // trying throws, which brings the same failure back here to be logged
    // again. Cutting the connection tells the client the answer is incomplete.
    if (response.headersSent) {
      response.statusCode = problem.status;
      response.destroy();
      return;
    }

    const retryAfter = retryAfterOf(exception);
    if (retryAfter !== null) response.setHeader('Retry-After', String(retryAfter));

    response.status(problem.status).contentType(PROBLEM_JSON_CONTENT_TYPE).json(problem);
  }

  /** Exposed for tests and for filters that want to reuse the mapping. */
  toProblemDetails(
    exception: unknown,
    context: { instance?: string; correlationId?: string } = {},
  ): ProblemDetails {
    if (exception instanceof ZodValidationException) {
      return buildProblemDetails(
        {
          status: HttpStatus.BAD_REQUEST,
          type: problemTypeFor('VALIDATION_FAILED', this.typeBaseUrl),
          title: 'Validation failed',
          detail: 'The request body or query string did not match the expected schema.',
          code: 'VALIDATION_FAILED',
          invalidParams: toInvalidParams(exception.getZodError()),
        },
        context,
      );
    }

    if (exception instanceof AppError) {
      return buildProblemDetails(
        {
          status: exception.getStatus(),
          type: exception.type ?? problemTypeFor(exception.code, this.typeBaseUrl),
          title: exception.title,
          detail: exception.detail,
          code: exception.code,
          extensions: exception.extensions,
        },
        context,
      );
    }

    if (exception instanceof HttpException) {
      const status = exception.getStatus();
      // A server-side failure keeps its status (a 503 stays a 503) but not its
      // message: only curated catalog errors are safe to hand back verbatim.
      if (status >= HttpStatus.INTERNAL_SERVER_ERROR) return this.internalProblem(context, status);

      const { detail, invalidParams } = readHttpExceptionBody(exception);
      return buildProblemDetails(
        { status, title: titleForStatus(status), detail, invalidParams },
        context,
      );
    }

    // Domain exceptions raised by `@flama/backend-ddd` carry their own status
    // and code, so they surface as first-class problems instead of a blanket
    // 500 — but only below 5xx, where the message is safe to hand back.
    if (exception instanceof ExceptionBase && exception.httpStatus < 500) {
      return buildProblemDetails(
        {
          status: exception.httpStatus,
          type: problemTypeFor(exception.code, this.typeBaseUrl),
          title: titleForStatus(exception.httpStatus),
          detail: exception.message,
          code: exception.code,
        },
        context,
      );
    }

    return this.internalProblem(context);
  }

  private internalProblem(
    context: { instance?: string; correlationId?: string },
    status: number = HttpStatus.INTERNAL_SERVER_ERROR,
  ): ProblemDetails {
    return buildProblemDetails(
      {
        status,
        title: titleForStatus(status),
        detail: INTERNAL_ERROR_DETAIL,
      },
      context,
    );
  }
}

/** What the log calls a failed request: its status, its path and its correlation id. */
function headlineOf(problem: ProblemDetails): string {
  const path = problem.instance ? stripQuery(problem.instance) : 'unknown route';
  return `${problem.status} on ${path}${problem.correlationId ? ` [${problem.correlationId}]` : ''}`;
}

/** How many causes of an error are logged under it. */
const CAUSES_LOGGED = 3;

/**
 * An error's stack with its causes' under it: the stack alone names a wrapped
 * failure (`new AppError(…, { cause })`) and not what went wrong. What an
 * upstream said goes under them, since the logger takes a stack only beside a
 * plain message: with fields it would log the stack as the message.
 */
function stackOf(exception: unknown, said?: string): string {
  if (!(exception instanceof Error)) return String(exception);
  const stacks = [exception.stack ?? String(exception)];
  let cause = exception.cause;
  while (cause instanceof Error && stacks.length <= CAUSES_LOGGED) {
    stacks.push(`Caused by: ${cause.stack ?? String(cause)}`);
    cause = cause.cause;
  }
  if (said) stacks.push(`Upstream said: ${boundUpstreamWords(said)}`);
  return stacks.join('\n');
}

/**
 * The `retryAfterSeconds` extension the problem document carries, as a header:
 * a client that reads `Retry-After` waits instead of retrying into the same
 * wall, and header and body cannot disagree.
 */
function retryAfterOf(exception: unknown): number | null {
  if (!(exception instanceof AppError)) return null;
  const seconds = exception.extensions.retryAfterSeconds;
  return typeof seconds === 'number' && Number.isFinite(seconds) && seconds > 0
    ? Math.ceil(seconds)
    : null;
}

/**
 * Flattens Zod issues into RFC 7807's `invalid-params` shape.
 *
 * nestjs-zod types the exception's payload `unknown`. Every pipe that throws it
 * hands over the parse's `ZodError`; anything else lists no fields rather than
 * failing inside the filter.
 */
function toInvalidParams(error: unknown): InvalidParam[] | undefined {
  if (!(error instanceof ZodError)) return undefined;
  return error.issues.map((issue: ZodIssue) => ({
    name: issue.path.length ? issue.path.join('.') : '(root)',
    reason: issue.message,
  }));
}

/**
 * Pulls a detail (and any field errors) out of a framework `HttpException`.
 * Nest's built-in exceptions use `{ message: string | string[] }`, and
 * class-validator puts one entry per failed field in the array.
 */
function readHttpExceptionBody(exception: HttpException): {
  detail?: string;
  invalidParams?: InvalidParam[];
} {
  const body = exception.getResponse();
  if (typeof body === 'string') return { detail: body };

  const { message, error } = body as { message?: unknown; error?: unknown };

  if (Array.isArray(message)) {
    return {
      detail: message.join('; '),
      invalidParams: message.map((reason) => ({
        name: '(body)',
        reason: String(reason),
      })),
    };
  }
  if (typeof message === 'string') return { detail: message };
  if (typeof error === 'string') return { detail: error };
  return {};
}
