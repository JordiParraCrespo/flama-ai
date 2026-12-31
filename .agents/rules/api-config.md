---
paths:
  - "apps/api/**/*"
---

# API Configuration Rules

## One `.env`, at the root of the repo

There is **one `.env`, at the workspace root**, and the root `.env.example` is
its documentation. Never add a per-package `.env` or `.env.example`.

- If you add a variable, add it to the root `.env.example` with a note on what
  it does. The inverse rule keeps the file honest: every variable the repo
  reads is in it, and nothing that is not read is in it.
- Loading goes through `@flama/env` (`packages/env`): it finds the workspace
  root, loads `.env` then `.env.local` (local wins between the files), and
  **never overwrites a value already in `process.env`** — real environment
  variables always win, so the same code is correct in CI and in production
  containers. `vercel env pull` writes `.env.local`, which therefore silently
  overrides `.env`.
- Entry points load it as their first import: `import '@flama/env/load';`
  (`main.ts`, `config/data-source.ts`, `database/seed.ts`,
  `generate-openapi.ts`, `auth/infrastructure/better-auth.config.ts`). Do not import `dotenv/config` —
  it resolves `.env` against `process.cwd()`, which is exactly the fragility
  `@flama/env` replaces.
- **Correlation ids are opened in middleware.** `RequestContextMiddleware`
  (applied to every route in `AppModule.configure`) opens the
  `RequestContextService` scope before any guard runs, so a 401/403/429 carries
  a `correlationId` too. The id is pino's `req.id` and is echoed as the
  `x-correlation-id` response header: a client's header is honoured only when it
  is 1–64 characters of `[A-Za-z0-9._:-]`, otherwise a UUID replaces it. Log
  the validated id, never the raw header.
- `apps/web` does not use the loader: `vite.config.ts` points `envDir` at the
  workspace root. `apps/mobile` calls `loadEnv()` in `app.config.ts` so Metro
  inlines `EXPO_PUBLIC_*` values from the root file.

## Optional capabilities: a missing key removes a feature, it never throws

Anything a self-hoster might not have — OAuth credentials, an integration's
API key — is **optional capability config**, and the code must work
without it. Model absence honestly:

- Optional keys are genuinely optional in the Zod schema
  (`z.string().optional()`). **Never** a sentinel default like
  `.default('not-set')` or `|| 'disabled'` — a sentinel is a string pretending
  to be an absence: nothing type-checks that consumers know the magic value,
  and a consumer that doesn't check hands it to a real service, surfacing as
  an opaque provider-side error instead of "this feature isn't configured".
  With `.optional()`, absence is `undefined` and the compiler forces the
  check.
- Normalize blank env vars (`FOO=`) to `undefined` before validation with the
  `orUndefined` helper in `config/env.ts`, so `.url().optional()` and friends
  still boot. It uses whitespace to decide **blankness only** and never trims
  the value it returns — a credential may legitimately be padded, and a config
  that quietly rewrote `DB_PASSWORD` would disagree with Better Auth's pool,
  which reads `process.env` directly. Do not add a trim here or at a call site.
- Declare the feature as a row of the `CAPABILITIES` table
  (`src/capabilities/capabilities.module.ts`): its name and what turns it on.
  That table is the one list — the `DeploymentCapability` type, the set
  `resolveCapabilities()` computes once at boot and the startup log all read
  it, so what a deployment can have is that file, and the log is how a
  self-hoster learns what this one can do. Only the
  **client-facing subset** (`CLIENT_CAPABILITIES` in `@flama/shared`) is
  served by `GET /health/capabilities`, as a map of those names to whether
  each is on, so clients can hide UI for capabilities that are off.
  Server-internal capabilities never go over the wire — a
  public endpoint must not describe a deployment's infrastructure beyond what
  its UI already reveals. Add a capability to `CLIENT_CAPABILITIES` only when
  a client has a UI decision hanging on it.
- Feature code that would need a missing key fails fast with a clear domain
  error ("Billing is not configured on this server", as the `billing`
  plugin's `StripePaymentGateway` does) — never by passing a placeholder
  downstream.

```typescript
// WRONG — crashes at boot if env var is empty
apiKey: configService.getOrThrow<string>('integration.apiKey'),

// WRONG — boots, but leaks a fake credential to every consumer
apiKey: z.string().default('not-set'),

// CORRECT — absence is representable; consumers must handle undefined
apiKey: z.string().optional(),
```

### Required vs optional — keep the boundary explicit

Not every variable gets the capability treatment, and conflating the two is
how a deployment boots into a broken state. Settings the app cannot function
without (database credentials, `BETTER_AUTH_SECRET`) are **required**: validate
strictly (`z.string().min(8)`) and fail fast and loud at boot, as
`app.config.ts` does. The capability pattern is only for keys whose absence
removes a feature rather than breaking the app. Say which one a key is in a
comment in the config file.

## Reading config in services — private getters, not inline lookups

Don't scatter `configService.get(...)` calls and their `?? default` ternaries
through a handler's `execute()`. Wrap each config-derived value in a named
`private get` accessor and let `execute()` read the intent, not the plumbing.
This keeps the method readable and the fallbacks in one place.

```typescript
// WRONG — inline lookups + nested ternaries in the use case
async execute(command: CreateCheckoutCommand): Promise<string> {
  const frontendUrl = this.configService.get<string>('app.frontendUrl') ?? '';
  const successUrl =
    command.successUrl ??
    this.configService.get<string>('stripe.successUrl') ??
    `${frontendUrl}/billing?status=success`;
  // ...
}

// CORRECT — the use case reads `command.x ?? this.defaultX`
async execute(command: CreateCheckoutCommand): Promise<string> {
  return this.gateway.createCheckoutSession({
    successUrl: command.successUrl ?? this.defaultSuccessUrl,
    // ...
  });
}

private get frontendUrl(): string {
  return this.configService.get<string>('app.frontendUrl') ?? '';
}

private get defaultSuccessUrl(): string {
  return (
    this.configService.get<string>('stripe.successUrl') ??
    `${this.frontendUrl}/billing?status=success`
  );
}
```

### Settings are an input to the domain, never a lookup inside it

A rule that depends on a setting (a ceiling, a TTL, a batch size) is written as
a pure function or policy in `domain/` that **takes the values as arguments**.
`ConfigService` is read outside the domain, in one place per set of values:

- a handler's private getter, when that handler is the only reader (the
  `defaultSuccessUrl` accessor above);
- a resolver in `application/`, when several readers share the values or they
  combine with stored ones: it reads the platform values from config and hands
  them, with the stored overrides, to a policy function in `domain/`.

So a policy spec passes numbers, not a mocked `ConfigService`, and a setting's
key and default live once, in the reader. The domain cannot import
`@nestjs/config` anyway (`nestjs-architecture.md`); this is the shape that
keeps the rule there instead of moving it into the reader.

Config files (`config/*.config.ts`) still own env parsing/validation via Zod;
normalize blank env vars (`FOO=`) to `undefined` before validation so
`.url().optional()` and friends still boot (e.g. an `orUndefined` helper).

## Controllers

Endpoints live in per-use-case `*.http.controller.ts` files inside their
`commands/` or `queries/` slice (see `nestjs-architecture.md`). Controllers only
dispatch through the `CommandBus` / `QueryBus` and map results — no business
logic. Multiple controllers share a `@Controller('<resource>')` path; order them
in the module's `controllers` array so static routes (e.g. `me`) are registered
before parameterized ones (e.g. `:id`).

## Swagger decorators required

All API endpoints need `@ApiOperation`, `@ApiResponse`, and `@ApiTags` decorators for the auto-generated client (`pnpm generate:api-client`).
A `@Post()` answers 201 unless `@HttpCode` says otherwise, so that is the status
its `@ApiResponse` names.

## Validation

- Request DTOs use Zod schemas from `packages/shared`
- The global pipes run on every body, query and route parameter: `SanitizePipe`
  drops the characters Postgres refuses (NUL, a lone surrogate half), then
  `ZodValidationPipe` validates. Text arrives as typed, markup included, so
  escape it wherever it is written into HTML

## Lists

- A list people keep adding to is paged: its request extends
  `paginationSchema`, and the response carries the total. A `GET` that answers
  a bare array (`type: [FooResponseDto]`) names what keeps it small on a
  `// Bounded: <why>` line among its decorators (a cap enforced on write, a
  catalog in code, a vendor's own page). `pnpm check:api-structure` fails one
  that does not; its `LEDGER` holds the routes still owed a page

## Rate limiting

Apply `@Throttle()` on public-facing endpoints:

| Endpoint        | Limit  |
| --------------- | ------ |
| Register        | 5/min  |
| Login           | 10/min |
| Forgot password | 3/min  |
| Two-factor code | 10/min |

The `/api/auth/*` routes never reach the NestJS `ThrottlerGuard` (Better Auth
mounts them on the HTTP adapter first), so their limits live in Better Auth's
own `rateLimit` block in `auth.ts`, stored in the `rateLimit` table so they
hold across replicas. It is on in production and opt-in elsewhere
(`AUTH_RATE_LIMIT_ENABLED`).

**The tracker is keyed on the credential, not the IP.**
`CredentialThrottlerGuard` (`src/throttling/`) is the app's `APP_GUARD`: it
buckets by `credentialId`, falling back to the user id and only then to the
IP. The default IP tracker is wrong for every machine caller — a relay forwards
many callers' traffic from one address, so an IP bucket is shared by all of
them and the per-route number describes nothing anybody intended.

**Counters live in Redis** (`RedisThrottlerStorage`), because the in-memory
default multiplies every limit by the replica count without saying so. It
increments atomically in one round trip, and **fails open** if Redis is
unreachable: a limiter must not be a second thing that can take the API down.

## Versioning

All routes use URI versioning with `@Version('1')`. The default version is `v1`.

## Logging

Request logging comes from `LoggingModule` in `@flama/backend-core`
(`nestjs-pino` with hardened defaults), imported once in `AppModule`.

- **Never log headers, query strings, or request bodies.** They routinely carry
  session cookies, bearer tokens, and personal data. The module's serializers
  drop them (and redact credential headers as a backstop) — log only the
  specific fields a handler knows are safe.
- **Structured fields, one object per line.** Nest prints one line per
  argument, so `logger.log('Saved', { userId })` emits two lines. Hoist fields
  to the top level of a single object instead:

  ```typescript
  // WRONG — two log lines; fields never attach to the message
  this.logger.log("Saved user", { userId });

  // CORRECT — one JSON line with searchable top-level fields
  this.logger.log({ message: "Saved user", userId });
  ```

- **Errors pass the stack as the second argument.** Passing the error object
  itself loses the trace:

  ```typescript
  this.logger.error(
    { message: "Subscription sync failed", subscriptionId },
    error instanceof Error ? error.stack : String(error),
  );
  ```

- **User context is automatic.** `UserContextInterceptor` attaches `userId`
  (and the credential's effective `scopes`) to the request log context once the
  auth guards resolve — never add them by hand, and never log emails or names.
- **`/api/auth/*` is logged through Better Auth's `middleware` option** on
  `BetterAuthModule.forRoot` in `AppModule`. Better Auth mounts its handler
  onto the HTTP adapter before Nest binds consumer middleware, so the main
  request logger cannot see those routes — keep that option wired.
- **SQL query logging is opt-in** via `DB_LOG_QUERIES=true`, off by default
  because it buries every other line under a wall of SELECTs. Even when
  enabled, `TypeOrmQueryLogger` drops bound parameters — they carry user data.
