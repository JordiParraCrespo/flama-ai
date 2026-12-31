---
paths:
  - "apps/api/**/*"
  - "packages/backend/**/*"
---

# NestJS Architecture Rules

The API (`apps/api`) follows **Domain-Driven Hexagon** architecture. Dependencies
point inward: the domain depends on nothing, the application orchestrates the
domain, and infrastructure/interface adapters depend on the inside. The shared
building blocks live in `@flama/backend-ddd`.

## Module layout: one shape, enforced

Every module under `apps/api/src/` is cut the same way. A directory appears
only when it has something to hold — there are no placeholder layers — but the
set of directories is closed, and so is the set of file names each admits.

**That table lives in one place:
[`apps/api/ARCHITECTURE.md`](../../apps/api/ARCHITECTURE.md), and is executable
as `pnpm check:api-structure`.** Read it there rather than from a copy here —
a second copy is a second thing to update when the contract moves.

Two commands decide whether a module conforms, and they answer different
questions:

```bash
pnpm check:api-structure        # where a file may live, what it may be called
pnpm --filter @flama/api arch   # what it is then allowed to import
```

### There is no `services/`

A "service" is not a layer, and a directory named after one is where a module
goes to stop being a hexagon. When you are about to write one, ask which of
these it is:

| It…                                        | goes in                                        |
| ------------------------------------------ | ---------------------------------------------- |
| decides something from the domain alone     | `domain/<name>.policy.ts` / `.factory.ts`      |
| calls out of the process                    | `infrastructure/<name>.port.ts` + an adapter   |
| is what a route does                        | `commands/<use-case>/` or `queries/<use-case>/`|
| needs ports but no route reaches it         | `application/<name>.{factory,policy,resolver}.ts` |

The same applies to `entities/`, `utils/`, `helpers/`, `common/`, `types/`,
`interfaces/`, `constants/` and `models/`. `pnpm check:api-structure` names
each of them and the question to ask instead. The command handler is
`<use-case>.command-handler.ts` — there is no `.service.ts` either.

### What a handler may import

This is the part that is local to writing code, rather than to laying it out:

- `domain/` imports **only** `@flama/backend-ddd`, `@flama/backend-authz`,
  `@flama/shared`, another module's `domain/` and node core. No `@nestjs/*`, no
  `typeorm`, no `oxide.ts`, no `express`.
- Handlers (`commands/`, `queries/`, `application/`) inject the **port** via
  its DI token — never a `*.repository.ts`, `*.adapter.ts` or `*.gateway.ts`.
- Only `database/` and `infrastructure/` name TypeORM; only `infrastructure/`
  (and the auth module's own guards) name Better Auth.
- A controller dispatches on the bus and maps; it never touches `database/` at
  runtime. It is capped at 110 lines, a handler at 120.
- Slices do not import each other's internals. Reusing another slice's
  `*.command.ts` / `*.query.ts` to dispatch is fine.
- A module publishes its `domain/`, `dtos/`, ports, DI tokens, bus messages and
  inbound adapters. Everything else is its own.

## CQRS command/query handlers

Use `@nestjs/cqrs`. Each use case is one handler — this is how
single-responsibility is enforced (no god-services).

- Commands extend `CommandBase`, queries extend `QueryBase` (both from `@flama/backend-ddd`).
- Controllers dispatch through `CommandBus` / `QueryBus`; they never call handlers directly.
- **Commands return only the aggregate id** (or nothing). To return a full DTO
  after a write, dispatch a follow-up query and map the result.
- Queries are read-only and may bypass the domain to read optimized models.
- Import `CqrsModule` in the feature module and register handlers as providers.

## Domain layer

- Aggregates extend `AggregateRoot`, entities extend `Entity`, value objects
  extend `ValueObject` (from `@flama/backend-ddd`). Invariants are enforced in
  `validate()` / value-object constructors — entities are always valid.
- Do **not** redeclare `_id` (or other base fields) in a subclass: under
  `useDefineForClassFields` a subclass field initializer resets the value the
  base constructor set. The base owns `_id`.
- State changes go through domain methods (e.g. `user.updateProfile(...)`),
  which raise domain events via `addEvent(...)`.
- No TypeORM, NestJS or HTTP imports in `domain/`.

## Repository ports & adapters

- Define a port interface in `database/<module>.repository.port.ts`, extending
  `RepositoryPort<Aggregate>` from `@flama/backend-ddd`. Lookups return
  `Option<T>` (from `oxide.ts`), not `T | null`.
- The TypeORM adapter implements the port, maps domain ↔ ORM via the mapper, and
  stages the aggregate's domain events on the **transactional outbox** inside
  the same transaction as the write (see "Event-driven async processing").
- Inject the port through a DI token (see `nestjs-di.md`), never the concrete class.

### A limit, a side effect or a loop is part of the write

A repository's `save` makes one aggregate consistent. The races around it
are the handler's to close:

- **A cap is checked in the statement or the lock that inserts.** "Count,
  then insert if under 50" in two statements lets two requests both see 49.
  Serialize per owner in the insert's transaction (`SELECT … FOR UPDATE` on
  the owner's row, or `pg_advisory_xact_lock(hashtext(owner))`), or keep the
  count in a row of its own and claim a slot atomically
  (`UPDATE … SET n = n + 1 WHERE owner = $1 AND n < $cap`, then read
  `affected`). One `INSERT … SELECT … WHERE (SELECT count(*) …) < $cap` is
  not enough: under READ COMMITTED each concurrent statement counts its own
  snapshot, and both insert.
- **What a save implies happens in the save's transaction, or through the
  outbox.** Revoking the credentials a removed member held, invalidating the
  invitation a new one replaced: done as a call after the commit, a failure
  leaves the two disagreeing.
- **Clearing a pending value is conditional on it still being yours.** A
  failed send that clears "the pending verification code" can clear a newer
  request's code: clear `WHERE code = $theOneThisCallCreated`.
- **Claim before you classify.** A batch that decides who owns a row and then
  acts on it claims the row first (`FOR UPDATE SKIP LOCKED`, as the outbox
  relay does), or a later item in the same batch, or another replica, acts on
  it too or not at all.
- **A loop of writes is one transaction, or reports what it changed.** A
  failure halfway through a bulk update leaves earlier items changed; either
  roll them back or answer with the ones that applied.
- **A slot is held until the work behind it is done.** A concurrency limit
  released when an upstream's response headers arrive, before the body is
  read, lets the next request start while this one still streams.
- **An older observation never overwrites a newer record.** A replayed event,
  a late webhook or a job retried after a newer one compares a version or a
  timestamp before it writes.

## Mapper

Use the `Mapper<DomainEntity, OrmEntity, ResponseDto>` interface from
`@flama/backend-ddd`:

- `toPersistence()` — domain entity → ORM record (only write columns the app owns)
- `toDomain()` — ORM record → domain entity
- `toResponse()` — domain entity → response DTO (never expose sensitive fields)

**Shape-to-shape translation belongs in the mapper, not in handlers.** Any
"copy these fields from representation A into representation B" logic — including
mapping an external adapter's normalized shape into domain input props (e.g. a
payment gateway's `NormalizedSubscription` → the aggregate's `SyncSubscriptionProps`)
— is a mapper method (`toSyncProps(...)`), injected into the handler. Handlers
orchestrate; they don't hand-assemble object literals field by field. A mapper
may add methods beyond the three interface ones for these cross-boundary shapes.

## Pluggable service pattern (backend packages)

Pluggable backend packages (`@flama/backend-email`, `-storage`, `-cache`,
`-queue`) put an abstract class in front of what they do, and a service that
can run on more than one driver (`email`, `storage`) follows this pattern:

1. **Abstract class** is the port (`EmailService`, `StorageService`)
2. **One driver ships in the package** (`ConsoleEmailService`,
   `LocalStorageService`); any other driver is a file of the app's
3. **`register(drivers)`** — the `@Global` DynamicModule takes the app's
   driver map (`emailDrivers`, `storageDrivers` in `apps/api/src/config/`),
   binds the port to the driver `<name>.provider` names and throws on a name
   no driver answers to. The config schema accepts exactly the map's keys

When adding a new pluggable service, follow this same pattern. Never hardcode a
specific implementation in consumer code. (Library packages like
`@flama/backend-core` and `@flama/backend-ddd` export building blocks instead —
see `backend-packages.md`.)

## Structured errors (RFC 7807)

Every error response is a **problem document** (`application/problem+json`,
[RFC 7807](https://datatracker.ietf.org/doc/html/rfc7807)) produced by the
global `AllExceptionsFilter`. Use `AppError` from `@flama/backend-core` with an
error catalog per module in `domain/<module>.errors.ts`:

```typescript
import { AppError } from "@flama/backend-core";
import { UserErrors } from "../../domain/user.errors";

throw new AppError(UserErrors.NOT_FOUND, {
  detail: `No user with id ${id}`, // specific to THIS request
  extensions: { userId: id }, // extra members on the problem document
});
```

**Title vs detail.** The catalog `message` becomes the problem `title` and must
stay stable per error type — never interpolate request data into it
(`{...UserErrors.NOT_FOUND, message: \`…: ${id}\`}`is the anti-pattern this
replaced). Anything that varies per occurrence goes in`detail`, and anything a
client should act on programmatically goes in `extensions`.

Each catalog entry has a code (e.g. `USER_001`), message and HTTP status; the
code becomes both the `code` member and the problem `type` URI
(`https://flama.dev/errors#user_001`, base configurable via
`ERROR_TYPE_BASE_URL`). Domain exceptions from `@flama/backend-ddd` (e.g.
`ArgumentInvalidException`, `NotFoundException`) carry their own `httpStatus`
and surface through the same filter. Validation failures list every rejected
field in `invalidParams`. 5xx responses never echo the underlying message —
only a correlation id.

### Only `AppError` gets a code — never throw a bare Nest exception

`AllExceptionsFilter` reads a `code` from **`AppError` alone**. A bare
`HttpException` — including `new HttpException({ message, code }, status)` —
renders as a problem document with **no `code`** and `type: about:blank`, whose
`title` is only the status phrase ("Conflict", "Forbidden"). That is deliberate:
only curated catalog codes are part of the public contract. The consequence is
that `throw new ForbiddenException(...)` / `new NotFoundException(...)` in a
handler or guard silently leaves the catalog, and every client — the web app's
translated messages, a script holding an API token — loses the thing it branches
on.

```typescript
// WRONG — reaches the client as a bare 403 with no code
throw new ForbiddenException('No user found in request');

// WRONG — the `code` is dropped; the filter does not read it off the body
throw new HttpException({ message: 'Slug taken', code: 'SLUG_TAKEN' }, 409);

// CORRECT
throw new AppError(AuthErrors.FORBIDDEN);
```

A guard that returns `false` also yields Nest's own codeless 403 — throw the
catalog error instead of returning `false`.

The only sanctioned non-`AppError` throws are the `@flama/backend-ddd` domain
exceptions (`ArgumentInvalidException`, `NotFoundException`, …), which carry
their own `code`/`httpStatus` and are documented as `GENERIC.*`; and plain
`Error` on paths that never reach an HTTP response (the outbox relay, queue
processors, the standalone `packages/backend/*` services, which have no `@flama` deps by
design).

### Wrapping a third-party service

When a module delegates to something with its own error vocabulary — as the
organization and admin façades do with Better Auth — **do not pass the upstream
error through**. Fold its code onto a catalog entry with a mapper, and keep the
original as an `upstreamCode` extension member. The vendor's sentence never
goes in `detail`: that field is our own words, or absent. It goes in
`AppError`'s `upstreamMessage`, which the filter logs, 4xx included, and never
sends:

```typescript
// organizations/infrastructure/organization-error.util.ts
export const invokeOrganizationApi = betterAuthInvoker(mapOrganizationError);
```

Group upstream codes by **what a client would do about them**, not one-to-one:
Better Auth has ~60 organization codes distinguished by the wording of an
English sentence. A mapper must be **total** — match the codes worth branching
on, then fall back on the HTTP status — so a code added by a future release
still produces a documented problem instead of an unhandled 500.

### Documenting failures

Document each failure on the controller so it reaches the OpenAPI document:

```typescript
@ApiProblemResponse({ status: 404, description: 'User not found', code: 'USER_001' })
```

The 401/403 every guarded route can produce are covered once at the **class**
level by `@ApiAuthProblemResponses()` from `@flama/backend-core` — apply that to
the controller rather than repeating two decorators on every method. A route
with a 403 of its own documents that one alone: `openapi-document.ts` puts the
guards' codes back beside it.

`route-documentation.spec.ts` reads the committed document and fails on a
success status the route does not answer, on a route with an id that documents
no refusal, and on an error its own controller or handler raises and nobody
documented. One raised deeper (a policy, a repository) is yours to add.

### A new code needs four things

A catalog entry alone is not enough. Adding one means:

1. the entry in `apps/api/src/<module>/domain/<module>.errors.ts`;
2. an `@ApiProblemResponse` on the endpoint that can raise it;
3. a row in `apps/docs/docs/errors.md` — the problem `type` URI is an anchor on
   that page, so an undocumented code points at a dead link;
4. a message under `errors.byCode.<CODE>` in **every** locale in
   `packages/translations`, or the apps fall back to a generic sentence
   (`error-code-translations.spec.ts` fails without it).

## Event-driven async processing (transactional outbox)

Domain events are raised by aggregates and **staged on the transactional
outbox** (`outbox_message`) by the repository, via
`OutboxService.stageEvents(manager, events)` from `@flama/backend-ddd`, **inside
the same TypeORM transaction as the aggregate write**. The state change and the
events it owes commit or roll back together — `commit(); emit();` has no window
in which a listener crash, a Redis blip, or a killed process can silently lose
the side effect. The row *is* the message: `aggregateId` is a plain column with
no foreign key, so a queued event outlives the record it names.

After commit the repository wakes the relay (`OutboxRelayService` in
`apps/api/src/outbox/`); a background poll is the safety net for rows whose
process died between commit and delivery. The relay claims due rows with
`FOR UPDATE SKIP LOCKED` — concurrent API replicas lease disjoint rows, which is
what makes the pattern safe under horizontal scaling — and delivers them:

- `channel: 'event'` rows → re-emitted on `EventEmitter2`, keyed by event class
  name. Existing `@OnEvent` handlers are unchanged, but they receive the
  deserialized **payload** (a plain object with the event's fields), not the
  class instance.
- `channel: 'queue'` rows (staged with `OutboxService.stageJob`) → added to the
  BullMQ queue named by `topic`.

Delivery failures retry with exponential backoff and park as `failed` after
`maxAttempts` — kept for inspection, never dropped. Leases expire
(`lockedUntil`), so rows owned by a dead process are reclaimed rather than
stuck; before each row of a batch the relay renews the lease on the rows still
waiting (`extendLease`), skips one it lost, and the marks that end a delivery
only touch rows the relay still owns. One publisher slower than the lease is
still delivered twice, so listeners must be idempotent. Every row records a human-readable **reason** (pass `reason` when raising
the event) so the table is self-explaining at 2am.

**Every listener that must not be skipped says so.** Nest's default logs a
listener's rejection and swallows it, so the relay sees a delivered row and
retries nothing. `@OnEvent(X.name, { suppressErrors: false })` hands the failure
to the relay, which delivers the event again, to every listener of it. The plain
`@OnEvent(X.name)` accepts the loss, which suits a listener that only logs. An
event can arrive minutes late, so a listener checks that what it reports still
holds before it acts, or it undoes what a person did since.

This does **not** replace BullMQ: BullMQ still owns retries, delayed jobs and
concurrency for queued work. The outbox sits in front of it and solves exactly
one problem BullMQ cannot — atomicity with the database transaction. Work that
can be deferred (e.g. sending email) must still not block the request.

```
DeleteUserCommand → UserEntity.delete() raises UserDeletedDomainEvent (with reason)
  → repository stages it on the outbox in the same transaction as the delete
  → commit → relay delivers (wake now; poll as safety net)
  → @OnEvent handler → (Email Queue → Processor)
```

## Cross-cutting concerns

- DDD building blocks (entity/value-object/aggregate/event/command/query bases,
  ports, mapper interface, domain exceptions) live in `@flama/backend-ddd`
- Filters, interceptors, pipes, and shared interfaces go in `@flama/backend-core`, not in `apps/api`
- Email templates go in `packages/backend/email/src/templates/` as React components
- Shared types/schemas go in `packages/shared`, not duplicated in apps
