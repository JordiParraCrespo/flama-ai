# @flama/backend-core

## 1.0.0

### Major Changes

- 58a05e0: Every dependency moves to its latest release, majors included: Expo SDK 58
  (React Native 0.88, React 19.3), NestJS 12, TypeORM 1, Zod 4, bullmq 6,
  ioredis 6, CASL 7, nestjs-zod 5, nestjs-pino 5, react-native-gesture-handler 3,
  better-auth 1.7. Versions on the mobile side are the ones SDK 58 lists, so
  `expo install --check` is clean.

  What a consumer has to move with:

  - **Zod 4.** The schemas in `@flama/shared` are Zod 4 schemas, and
    `createZodErrorMap` returns a Zod 4 error map (`core.$ZodErrorMap`), passed
    as `error`, not `errorMap`. The kits' `zod` peer is `^4`.
  - **NestJS 12** in every backend package, and `typeorm` `^1` as
    `@flama/backend-authz`'s peer.
  - **nestjs-zod 5** has no `patchNestJsSwagger`: the API runs the document
    through `cleanupOpenApiDoc` instead. The document now carries each schema's
    bounds and defaults, and Zod 4's `uuid()` is the RFC check, so a lookalike id
    such as `11111111-1111-1111-1111-111111111111` no longer passes.
  - **CommonJS packages resolve `node16`.** CASL 7 publishes its types only
    through `exports`, which the deprecated `node` resolution never read.
  - **React Native 0.88** types its strict API by default; the mobile tsconfigs
    select the legacy types with `react-native-legacy-deep-imports`, which
    NativeWind's `className` augmentation still targets.

  `@flama/shared` gains a `flama-source` export condition pointing at its
  TypeScript source. `apps/web` resolves it, because a CommonJS `require('zod')`
  pulls in all of Zod 4, every locale included, beside the copy the frontend
  packages import as ESM: 94KB gzipped on first load.

### Minor Changes

- 7fdcefc: Capability registry: a missing optional key disables a feature instead of
  booting with a `'not-set'` sentinel.

  - `@flama/shared` exports `DEPLOYMENT_CAPABILITIES` / `DeploymentCapabilities`
    — the catalog of optional features a deployment may or may not have
    (`google_oauth`, `github_oauth`, `stripe_billing`, `s3_storage`,
    `email_delivery`), plus the `CLIENT_CAPABILITIES` wire subset.
  - `@flama/backend-core` gains a `CapabilitiesService` registry: the app
    resolves its capability set from config once at boot, logs it at startup,
    and every consumer asks the registry instead of comparing raw config against
    sentinel values.
  - The API's OAuth config keys are now genuinely optional
    (`z.string().optional()`) rather than defaulting to `'not-set'`; blank or
    whitespace-only env vars normalize to `undefined` across the optional
    OAuth/Stripe/S3/email keys. The client-facing subset of the resolved set
    (`CLIENT_CAPABILITIES`: the OAuth providers and `stripe_billing`) is served
    at `GET /health/capabilities` (exempt from scope checks, like other
    anonymous reads); server-internal capabilities stay in the startup log.
  - `@flama/api-client` picks up the generated `HealthApi.deploymentCapabilities()`.
  - `@flama/frontend-core` adds a `capabilities` module and a
    `useDeploymentCapabilities()` hook; the web login page uses it to render
    only configured social providers, and to name the env vars to set when none
    are (only after a successful read — an unreachable API or a failed refetch
    with retained stale data is not a missing configuration).

- af46e89: Bring every user-facing error into the RFC 7807 catalog.

  The organization and admin façades threw bare `HttpException`s carrying Better
  Auth's `{ message, code }` body, expecting the code to survive. It did not:
  `AllExceptionsFilter` reads a `code` from `AppError` alone, so ~46 call sites
  answered with a codeless problem document whose `title` was only the status
  phrase ("Conflict"). The auth guards had the same gap.

  - **`@flama/backend-core`** — new `ApiAuthProblemResponses()` documents the
    401/403 every guarded route can produce, applied once per controller class.
    A test now pins the deliberate rule that a bare `HttpException` carries no
    `code`.
  - **`apps/api`** — new `AuthErrors` (`AUTH_001`/`AUTH_002`), `OrganizationErrors`
    (`ORG_001`–`ORG_016`) and `AdminErrors` (`ADMIN_001`–`ADMIN_008`) catalogs.
    `betterAuthInvoker` folds Better Auth's ~85 upstream codes onto them, keeping
    the original as an `upstreamCode` extension member. Guards throw catalog
    errors instead of Nest's codeless ones; `PoliciesGuard` now reports a missing
    principal as 401 rather than 403.
  - **`@flama/translations`** — new `errors` namespace with a message per code in
    both locales, so clients stop rendering the server's English `detail`.
  - **`@flama/frontend-core`** — new `createErrorMessageResolver` translating a
    failure from its problem `code`.
  - **`@flama/frontend-consumer`** — the organizations repository no longer
    swallows a failed read into an empty list.
  - **`@flama/api-client`** — regenerated; the documented failures now reach the
    OpenAPI document.

- e5a762a: `RequestContextMiddleware` replaces `RequestContextInterceptor`, so guard 401/403/429 answers carry `correlationId`; the id is echoed as `x-correlation-id` and an inbound one is honoured only if 1-64 of `[A-Za-z0-9._:-]`.
- d8f0f09: Text people type is stored as typed. `SanitizePipe` no longer removes `<…>` spans and stray angle brackets from request bodies, queries and route parameters, which changed passwords and names without a word. It now only drops the characters Postgres refuses (NUL, lone surrogate halves), which answered a 500, and leaves passwords untouched. It also no longer rebuilds custom parameters: an uploaded avatar kept no bytes, and an access scope lost its grants.
- b079e83: Logging hardening: `LoggingModule` in `@flama/backend-core` wraps `nestjs-pino`
  with hardened defaults — request log lines carry only known-safe fields (no
  headers, query strings, or bodies; credential headers redacted as a backstop) —
  and registers `UserContextInterceptor`, which attaches `userId` and the
  credential's effective scopes to the request log context once the auth guards
  resolve. `createAuthRouteLoggingMiddleware` brings the Better Auth
  `/api/auth/*` routes (mounted ahead of Nest's middleware) into the request log
  via the `middleware` option of `@thallesp/nestjs-better-auth`. The API also
  gains opt-in SQL query logging (`DB_LOG_QUERIES=true`) that never logs bound
  parameters.
- 69f4247: Observability for the cache and the logs. The API exports `cache_reads_total` for the Redis cache (hits, misses, errors by key namespace), with dashboard panels and an alert. `LOG_FILE` also writes the API's log lines as JSON to a file, which `pnpm monitoring:up` now ships to Loki through Grafana Alloy, and `pnpm logs` queries with LogQL. `@flama/backend-cache` takes an `onRead` observer (`CacheModule.register(options)` / `registerAsync`); `@flama/backend-core`'s logging takes a `file`.
- 228b3b8: A refusal from Better Auth or a rate-limited provider is described in our own
  words: the problem document no longer carries theirs as `detail`. They are
  logged instead, for a 4xx too, through `AppError`'s new `upstreamMessage`;
  Better Auth's code is still the `upstreamCode` member.
- e825c1a: Prometheus metrics.

  - `@flama/backend-core` gains `MetricsModule.forRoot` (the application's own
    registry, with process metrics), `createMetricsProvider` / `InjectMetric` for
    a module's own counters, gauges and histograms, and
    `HttpMetricsModule.register`: `http_requests_total{route,status_class}` and
    `http_request_duration_seconds{route}`, labelled by route group through a
    policy the application owns (at most 100 rules and 20 groups), every series
    created at zero, aborted connections counted apart and never timed. Built on
    `@prometheus-io/client`, the maintained successor of `prom-client`.
  - The API serves the registry at `GET /api/v1/metrics` when `METRICS_TOKEN` is
    set, to HTTP Basic auth with the token as password, and answers 404
    otherwise. The endpoint is not in the OpenAPI document. A plugin that adds
    controllers gives them a route group at the `api-metrics-routes` anchor of
    `apps/api/src/health/infrastructure/http-metrics.config.ts`.

- b692b5d: Logs say more with less. A request's line takes its level from its status
  (4xx `warn`, 5xx `error`) and carries the problem's `errorCode`; a path in
  `quietPaths` (the API's health and readiness probes) is not logged while it
  succeeds; every line's text is `msg`, never `message`; Nest's boot listing
  of modules and routes is at `debug` (`QuietBootLogger`); and the middleware
  routes are written as `{*splat}`, so Nest no longer warns about `*` at every
  start.
- 07eb972: Serve every API error as an RFC 7807 problem document.

  `AllExceptionsFilter` now answers with `application/problem+json` and the
  standard members — `type`, `title`, `status`, `detail`, `instance` — plus the
  `code`, `correlationId`, `timestamp` and `invalidParams` extensions, instead of
  the ad-hoc `{ statusCode, code, message }` body.

  - **Title vs detail.** `AppError` takes a second argument: `detail` (specific to
    one occurrence) and `extensions` (extra members). The catalog message stays
    the stable problem `title`, so handlers no longer interpolate request data
    into it — `TOKEN_002` and `TOKEN_005` now report the offending scopes in
    `detail` and as `ungrantableScopes` / `missingScopes`.
  - **Validation failures** list every rejected field in `invalidParams`.
  - **Domain exceptions** from `@flama/backend-ddd` carry an `httpStatus`, so a
    `NotFoundException` surfaces as 404 rather than a blanket 500.
  - **5xx responses** no longer echo the underlying message; the correlation id
    ties the response to the logged stack trace.
  - `type` URIs point at the new error reference (`https://flama.dev/errors`),
    configurable per deployment with `ERROR_TYPE_BASE_URL`.

  The `ProblemDetails` wire type lives in `@flama/shared`, replacing the unused
  `ApiErrorResponse`. The CLI and MCP clients
  read problem documents (still understanding the old body shape),
  `@flama/frontend-core` exposes `toAppError` and the `@MapApiError` method decorator so screens can show
  the server's `detail` and per-field errors, and `ApiProblemResponse` puts the
  schema in the OpenAPI document and the generated client.

- 228b3b8: The OpenAPI document says what the routes answer and refuse. A route with a 403
  of its own keeps the guards' codes beside it, the seven organization, invitation
  and workspace actions that answer 201 say so, and the access-grant and role
  routes name refusals they left out. `GUARD_FORBIDDEN` is the guards' description,
  for whoever builds a document.
- 4c48c8b: User and role search match `%` and `_` literally (`likeContains`, new in backend-core), and the term is trimmed and capped at 100 characters.
- 20f35fa: An error whose extensions carry `retryAfterSeconds` is now answered with a `Retry-After` header, and `UpstreamLimiter` gives integrations one way to stop calling a provider that told us to slow down.

### Patch Changes

- d8f0f09: A request that fails with a 5xx is logged as one `error` instead of two: the exception filter's line, now with the causes of a wrapped failure and without the request's query string, and an `info` completion with the status. A stream that fails after its headers were sent is cut off and logged once.
- 1283d25: Every offset list refuses a `page` past `PAGINATION.MAX_PAGE` (1,000,000) with a
  400; the only bound was the largest safe integer. `@flama/backend-core`'s
  `paginationSchema` is now the one in `@flama/shared` rather than a copy of it,
  so a bound set there reaches the API's lists.
- Updated dependencies [d8f0f09]
- Updated dependencies [228b3b8]
- Updated dependencies [a033f38]
- Updated dependencies [c6da16b]
- Updated dependencies [755b293]
- Updated dependencies [b99e3a4]
- Updated dependencies [548b754]
- Updated dependencies [7fdcefc]
- Updated dependencies [e5a762a]
- Updated dependencies [264520f]
- Updated dependencies [58a05e0]
- Updated dependencies [60cb5a9]
- Updated dependencies [4dbb193]
- Updated dependencies [d8f0f09]
- Updated dependencies [0f089c6]
- Updated dependencies [e5d510f]
- Updated dependencies [7a771b0]
- Updated dependencies [89faaca]
- Updated dependencies [d8f0f09]
- Updated dependencies [cbc0b25]
- Updated dependencies [1283d25]
- Updated dependencies [6bf67a5]
- Updated dependencies [07eb972]
- Updated dependencies [d8f0f09]
- Updated dependencies [d532ef4]
- Updated dependencies [f96d51a]
- Updated dependencies [9cf59be]
- Updated dependencies [d06200f]
- Updated dependencies [dc5d229]
  - @flama/shared@1.0.0
  - @flama/backend-ddd@0.3.0

## 0.2.0

### Minor Changes

- aa0eefd: Refactor the API toward Domain-Driven Hexagon architecture.

  - Add `@flama/backend-ddd`, a building-blocks package with `Entity`,
    `AggregateRoot`, `ValueObject`, `DomainEvent`, `CommandBase`, `QueryBase`,
    the `RepositoryPort`/`Paginated` abstractions, a domain/persistence/response
    `Mapper` interface, domain exceptions and `Guard`.
  - Restructure the users module into vertical slices (`commands/`, `queries/`,
    `domain/`, `database/`, `dtos/`, `application/`) on top of `@nestjs/cqrs`,
    with a `UserEntity` aggregate, an `Email` value object, a
    `UserRepositoryPort` and its TypeORM adapter, and domain-event publishing.
  - Invert the `@flama/backend-ddd` ↔ `@flama/backend-core` layering: the
    framework-free `RequestContextService` and the `ErrorDefinition` contract now
    live in `@flama/backend-ddd` (re-exported from `@flama/backend-core` for
    backwards compatibility), so the domain layer depends on no infrastructure.
  - Document the architecture in `apps/api/ARCHITECTURE.md`, add a
    `/scaffold-module` skill, and enforce the layer boundaries with
    dependency-cruiser (`pnpm arch`, wired into CI and a Stop hook).

### Patch Changes

- Updated dependencies [aa0eefd]
  - @flama/backend-ddd@0.2.0
