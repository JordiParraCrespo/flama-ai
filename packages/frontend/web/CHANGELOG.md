# @flama/frontend-web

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

- 0f089c6: Google and GitHub sign-in leave the starter, so the apps, the kits, the API and the capabilities it reports name no social provider.

### Minor Changes

- 23e7181: Add a pluggable analytics module with feature-flag support.

  `@flama/frontend-core` gains an `analytics` module following the same
  platform-adapter pattern as `storage` and `authClient`: an `IAnalyticsClient`
  port, an `AnalyticsService` that wraps every provider call so a failing SDK can
  never break the app, a typed event catalog, and a `NoopAnalyticsClient` used
  whenever no provider is configured.

  `FlamaApp.create()` takes an optional `analytics` adapter. The React entry point
  follows the same queries-and-mutations split as the other feature modules:
  `useFeatureFlags`, `useFeatureFlag`, `useFeatureFlagValue` and `analyticsKeys`
  for reads; `useCaptureEvent` and `useCapturePageView` for writes, with
  `useCaptureOnMount` and `usePageView` as convenience wrappers. `useAnalytics`
  remains for calls the module doesn't wrap. Sign-in, sign-up, sign-out and
  password-reset events are captured from `AuthService`, which also identifies the
  user on login and resets identity on logout.

  Feature flags are served through TanStack Query rather than a provider-specific
  subscription: an adapter implements a single async `getFeatureFlags()`, and
  caching, deduplication and refetching come from the query client. Providers that
  can push flag changes may also implement the optional `onFeatureFlags`, which
  invalidates the query when it fires.

  `@flama/frontend-web` and `@flama/frontend-mobile` ship the PostHog adapters,
  driven by `VITE_POSTHOG_KEY` / `EXPO_PUBLIC_POSTHOG_KEY`. Both default to the
  EU cloud region and are inert when unset.

- 396c114: Put everything before the console under one `_auth` layout, and let each route
  say for itself who may reach it.

  `_auth` used to be chrome _and_ a gate: it mounted `AuthLayout` and called
  `redirectSignedIn`, so every route beneath it had to be a signed-out route.
  Two things did not fit. `accept-invitation` is reachable by a signed-out
  invitee _and_ a signed-in one, which the guard handled with an exception —
  `allow: ['/accept-invitation']`. And `/onboarding`, which only a signed-in
  account should see, could not live under that layout at all, so it sat outside
  with its own copy of the layout's chrome.

  Now `_auth` renders and guards nothing, and its three children each answer for
  themselves: `_auth/_public.tsx` turns signed-in visitors away,
  `_auth/onboarding.tsx` turns signed-out ones away, and
  `_auth/accept-invitation.tsx` carries no guard because both are legitimate
  there.

  **`redirectSignedIn` drops its `allow` parameter.** An exception list beside a
  guard is a second copy of the tree and can drift from the paths it names; a
  route both readers may open belongs under a parent that guards nobody, which
  cannot. Nothing passed `allow` any more, and leaving it exported is how the
  next route that "does not fit" gets appended to it instead of placed.

  **`redirectSignedOut` joins it**, so the pair is symmetric. Three routes had
  each written the signed-out bounce inline — both apps' `_authenticated` and
  the onboarding step — and with it the `/login` target and the reason it sends
  `location.href` rather than `location.pathname`. Now a route picks one guard,
  the other, or neither.

  The onboarding screen had hand-rolled the auth column: the same padding, the
  same theme toggle in the same corner, the same 400px measure. It renders in
  the real layout now and its wrapper is a fragment.

  Every URL is unchanged — `/login`, `/register`, `/forgot-password`,
  `/reset-password`, `/accept-invitation` and `/onboarding` all resolve exactly
  as before.

- 84133b7: The generic hooks (`useControlled`, `useDebouncedValue`, `useDebouncedCallback`, `useNow`) live once in the new `@flama/react-hooks`, which both design systems import instead of each keeping a copy, so import them from there — neither design system nor `@flama/frontend-web` exports them any more.
- d8f0f09: The profile and organization cards keep what is being typed when the saved
  record is read again, save only the fields that changed, and are usable after a
  reset: Cancel puts the saved values back on screen, a second edit is saved, and
  the password card empties its inputs. `KEEP_TYPED`, `DROP_TYPED` and
  `changedFields` are the pieces, for any edit form over a live record.
- d8f0f09: A failed read is said, with a way to try again, where it was drawn as an answer:
  the invitations on onboarding (web and mobile), the organization's settings, and
  the preferences, which showed the defaults and saved them over the person's own.
  `LoadFailed` is the web kit's component for it.
- 4dbb193: Hold the frontend to its architecture, and move what both platforms need into
  the kernel.

  `@flama/frontend-core` gains `./format` (the `Intl` date helpers, moved from
  the web kit), `useLocale`, `useAbilityState`/`useAbility` (moved from the web
  kit's shell), `useRespondToConsent` with an optional
  `IAuthClient.respondToConsent`, `HookMutationOptions`, `personInitials` and
  `UserEntity.initials`. `usersKeys.list()` appends its params only when a facet
  is set. The web kit re-exports what moved, so `@flama/frontend-web` callers
  keep their imports.

  `@flama/frontend-consumer` gains `slugify`, `toCreateOrganizationDto` and
  `useAcceptInvitationAsNewcomer`; its mutation hooks type `options` as
  `HookMutationOptions`, so a caller can no longer pass a `mutationFn`.

  `@flama/frontend-web` gains `SectionNav` and `PasswordChecklist`; `i18n`
  becomes a middle concern. `@flama/frontend-mobile` gains `SignOutButton`,
  `ScreenErrorFallback` takes an optional title, message and retrying state, and
  `newPasswordSchema` moves to `@flama/shared/schemas/auth` (removed from the
  mobile kit's exports); `config` becomes a middle concern.

- b87af0a: PostHog leaves the starter: the apps pass no analytics client to `FlamaApp.create`, so events go to the kernel's no-op one, and the kits no longer export a PostHog adapter.
- 6bf67a5: Adopt React Hook Form across `apps/web` and `apps/mobile`.

  Every auth form on both platforms now runs through `useForm`, validated against
  the Zod schemas in `@flama/shared` via `@hookform/resolvers`. Web forms were
  uncontrolled `FormData` reads leaning on native browser validation, and mobile
  screens held one `useState` per field and reported the first Zod failure in an
  `Alert`. Both now surface per-field errors inline, next to the input that caused
  them, and no longer submit until the whole form parses.

  `@flama/frontend-core` gains a `/validation` entrypoint exporting
  `createZodErrorMap`, and `@flama/frontend-web` and `@flama/frontend-mobile`
  each ship the `useZodResolver` hook that wires it into React Hook Form.
  The shared schemas carry English messages because the API validates against the
  same objects, so the map re-derives the message from the Zod issue code and
  resolves it against a `validation.*` translation key. Each app passes its own
  `t`, which keeps the messages localised without duplicating the schemas.
  `TranslateFn` is deliberately narrow — a `t` typed over the full catalog is
  assignable to it, so a missing key is a compile error rather than a raw key
  rendered to the user.

  The auth schemas in `@flama/shared` no longer hardcode their failure messages.
  Zod short-circuits any error map when a check states its own message, so
  `z.string().email('Invalid email address')` pinned every consumer to English. The
  shapes are unchanged, and nothing outside the two frontends read those strings —
  the API authenticates through Better Auth rather than these schemas.

  `@flama/shared` also adds a `./schemas/auth` export. `apps/web` could not import
  the schemas from the package root: that pulls in the scope catalog and CASL,
  neither of which belongs in the browser bundle. The narrow subpath depends on
  nothing but Zod. Because workspace `dist` folders sit outside `node_modules`,
  `apps/web/vite.config.ts` now points the CommonJS interop plugin and
  `optimizeDeps` at it — without that, Rollup cannot see the named exports.

  `@flama/translations` adds the `validation.*` messages the error map resolves
  (`required`, `email`, `minLength`, `maxLength`, `minItems`, `maxItems`) plus
  `apiTokens.permissionsRequired`, in both English and Spanish.

- aae7787: Stop paying for render coupling the React Compiler was hiding.

  `DataTable` was one 624-line component holding the search field, the selection,
  every row and the pager — three things on three different clocks, so each one's
  update redrew the other two. Measured, a keystroke re-rendered all eight rows of
  the roles table, for a query that was debounced anyway and had not been asked
  yet. It is now a shell over a header, a body, a row, a footer and a search field
  that keeps the half-typed word itself and commits once per burst: zero rows per
  keystroke.

  `useTableQuery` loses its own debounce, an effect, and the `searchQuery` alias
  with it. One `search`: the settled value, which seeds the field and which a
  request reads. The URL write is no longer debounced either — a second delay on
  the way out lands after the reader has typed on, and the field would take its
  own late echo as news and snap the caret string back.

  `*-render.spec.tsx` files run in a second vitest project with the compiler
  switched off, where this kind of regression is visible at all; the two projects
  are shared from `@flama/tsconfig/vitest-frontend.mjs` so a package cannot set up
  half of them. `pnpm check:structure` gained one check — a query subscribed to
  only so a single sibling can render it.

- f96d51a: Add server-evaluated feature flags, wired into the API, web and mobile.

  Flags are declared in code, targeted in the database, evaluated on the server
  and read on every client from one endpoint — the shape Stripe and Revolut
  describe for their own.

  - **`@flama/shared`** gains `feature-flags/`: the `FEATURE_FLAGS` catalog
    (every flag the code may read, with its kind, owner, safe default and — for
    temporary flags — expiry), the pure evaluator (ordered rules, segments,
    semver targeting on the app build, deterministic MurmurHash3 percentage
    splits bucketed by organization), and the Zod schemas for targeting writes.
    `@flama/shared/feature-flags/catalog` is a Zod-free subpath for the web
    bundle. A `flags` scope group and a `FeatureFlag` subject join the catalogs.
  - **`@flama/api`** gains a `feature-flags` module. Every replica holds all
    targeting in memory and evaluates without I/O, polling a cheap fingerprint
    to stay in sync and keeping its last good snapshot through a database blip.
    `GET /v1/feature-flags` serves the caller's evaluated client flags (signed
    out too); the control-plane endpoints under `/v1/feature-flags/admin`,
    `/segments` and `/changes` edit targeting, pull kill switches, manage
    segments, explain an evaluation and read the audit trail, which every change
    lands on through the outbox. `@RequireFlag('key')` gates a route on a flag,
    and token creation is now behind the `api_token_creation` kill switch. New
    error codes `FLAG_001`–`FLAG_007`. Migration `AddFeatureFlags`.
  - **`@flama/frontend-core`**: a `feature-flags` kernel module and
    `useFeatureFlag` / `useFeatureFlagValue` / `useFeatureFlags`, typed by the
    catalog, reading the API rather than PostHog. Flags are prefetched as soon as
    the session is known, persisted with the query cache, and an `experiment`
    flag records a `feature_flag_exposed` event. `FlamaApp.create` takes
    `featureFlags: { platform, appVersion }`.

    **Breaking:** feature flags leave the analytics port. `IAnalyticsClient` no
    longer has `getFeatureFlags` / `onFeatureFlags`, `AnalyticsService` no longer
    serves flags, `analyticsKeys.flags` is gone, and `isFlagEnabled` moved to the
    `feature-flags` module. `useFeatureFlag(key)` keeps its name but now takes a
    catalog key and reads the server's answer.

  - **`@flama/frontend-web` / `@flama/frontend-mobile`**: the PostHog adapters
    drop their flag methods and switch PostHog's own flag loading off. The mobile
    query client now follows `AppState`, so `refetchOnWindowFocus` works on a
    phone and a pulled kill switch lands when the app returns to the foreground.
    The unused `featureFlags` section of the mobile remote config is removed:
    remote config is for tunables, not flags.
  - **`@flama/web` / `@flama/mobile`** report their platform and build, and the
    web API-tokens screen reads `api_token_creation`.

  `pnpm check:flags` (in CI) fails on a temporary flag past its expiry date and
  on a flag the catalog declares but no code reads.

- dc5d229: Two-factor authentication: Better Auth's `twoFactor` plugin (an authenticator app plus single-use backup codes), optional per user. The `AddTwoFactor` migration adds `user."twoFactorEnabled"` and the `twoFactor` table, and the profile reports the enrolment and whether the account has a password sign-in (`hasPassword`, computed from Better Auth's `account` table); an account made through a social provider is not offered two-factor, which only guards password sign-in. A password sign-in on an account with it on rejects with `TwoFactorRequiredError`, which the web and mobile login screens answer with a code step (`TwoFactorChallengeForm` in each kit, `useVerifyTwoFactor`). The web profile sets it up behind the switch that was read-only, with a QR code, and turns it off or replaces the backup codes. `IAuthClient` gains `verifyTwoFactor`, `enableTwoFactor`, `confirmTwoFactor`, `disableTwoFactor` and `generateBackupCodes`, so every app's client implements them. `TWO_FACTOR_ISSUER` names the account in authenticator apps.

### Patch Changes

- 228b3b8: A browser set to a region opens in its language. One that asked for `es-ES` got English, because the page's own `lang="en"` was an exact match and the region was not.
- 0993d8d: The `extension` namespace in `@flama/translations` — the copy of the Chrome extension `pnpm plugin:add extension` installs, including the strings Chrome itself shows, which its build writes into `_locales/`. The web kit's sign-out redirect is written as the `/login?redirect=…` URL it always produced (`loginHref`), so it typechecks outside an app whose router registers `/login` — the kit's own `typecheck`, and the extension; where it sends a reader is unchanged.
- 36da01a: Hardening from a pre-launch security review.

  - `@flama/api`: with `NODE_ENV=production` the API refuses to boot on the
    development database password (`flama`), which a blank `DB_PASSWORD` also
    falls back to. Development and test are unchanged.
  - `@flama/frontend-web`: `sanitizeRedirect` drops a path holding a C0 control
    character, DEL or a backslash anywhere: a browser strips the first and reads
    the last as a slash, so `/\t/evil.example` left the origin as
    `//evil.example`.
  - `@flama/web`: nginx's access log keeps no query string (and cuts the
    `Referer` at its `?`), and writes the token in a password-reset link's path
    as `[redacted]`. `CSP_EXTRA_ORIGINS` is split into `CSP_CONNECT_ORIGINS`
    (`connect-src`) and `CSP_SCRIPT_ORIGINS` (`script-src`), so a collector the
    app only posts to cannot run script; the old variable is still read, into
    `connect-src` only. A deployment that relied on it to load script from a
    third-party host moves that host to `CSP_SCRIPT_ORIGINS`.

- 9e33509: Web: a tab opened before a deploy reloads when a lazily loaded chunk the deploy removed fails to load, instead of failing into the nearest error boundary.
- 6f6ce8c: A chunk a deploy removed no longer breaks the app until the cache expires: nginx answers a missing `/assets/` file with an uncached 404 instead of a cacheable `index.html`, and the stale-build reload no longer swallows the import error, which had made the router crash on "reading 'component'" before the page reloaded. Ported from Oppenheimer #803.
- d06200f: Name the config package after what it holds, and put the endpoint policies next
  to CASL.

  `@flama/config` is now `@flama/tsconfig`, in `packages/tsconfig/`. "Config" said
  nothing — the repo has seven other things that answer to it (`src/config/` in
  the API, `ShellConfig`, `vite.config.ts`, the root `.env`) — while the package
  holds tsconfig presets and the two build-time helpers that travel with them
  (`vite-chunks.mjs`, `depcruise/*.cjs`). Every `extends`, devDependency,
  Dockerfile `COPY` and doc reference moved with it; nothing else changed.

  `@flama/shared` no longer exports `./navigation`. `SCREENS` paired a web route
  (`/team`, `/api-tokens`) with the endpoint behind it and the rules that endpoint
  demands. The endpoint half is a real contract and stays, as `ENDPOINT_POLICIES`
  in `@flama/shared/permissions` — keyed by the path Nest mounts the handler at,
  which is what `apps/api/src/auth/__tests__/endpoint-policies.spec.ts` (renamed
  from `screen-policies.spec.ts`) pins the controllers to.

  The route half is deleted rather than rehoused. Those five paths are not routes
  any app mounts: `apps/web` serves `/dashboard`, `/settings` and
  `/settings/api-tokens`, `apps/admin-web` serves `/users` and `/roles`, and
  neither read the catalog — both nav files write their rows out by hand. A list
  of one product's leftover URLs does not earn a home in the platform kit both
  Vite apps compile. The rule that survives is smaller and is now what the docs
  say: a gated nav row takes `policies: ENDPOINT_POLICIES['/tokens']` where the
  row is declared, never a literal rule list, and the route string stays in the
  app that mounts it.

  The catalog also carries its own invariants now. `ENDPOINT_POLICIES` is typed
  `Record<string, readonly [EndpointPolicy, ...EndpointPolicy[]]>`, so an empty
  rule list and a misspelled member are both compile errors — which is what the
  package-local spec was asserting at runtime, so it is gone. `HANDLERS` in the
  API test is a `Record<GuardedEndpoint, …>`, so a new catalog entry fails to
  compile until a handler is named for it. Nothing casts.

  `permissions/index.ts` became a barrel over `abilities.ts` (a verbatim move of
  the old file) and `endpoint-policies.ts`.

- Updated dependencies [d8f0f09]
- Updated dependencies [228b3b8]
- Updated dependencies [a033f38]
- Updated dependencies [97f6f1e]
- Updated dependencies [228b3b8]
- Updated dependencies [9290a8e]
- Updated dependencies [23e7181]
- Updated dependencies [491bc21]
- Updated dependencies [c6da16b]
- Updated dependencies [755b293]
- Updated dependencies [548b754]
- Updated dependencies [228b3b8]
- Updated dependencies [7fdcefc]
- Updated dependencies [af46e89]
- Updated dependencies [f2c0a22]
- Updated dependencies [58a05e0]
- Updated dependencies [84133b7]
- Updated dependencies [0993d8d]
- Updated dependencies [d8f0f09]
- Updated dependencies [60cb5a9]
- Updated dependencies [4dbb193]
- Updated dependencies [b3f625e]
- Updated dependencies [5dadf6d]
- Updated dependencies [36da01a]
- Updated dependencies [d8f0f09]
- Updated dependencies [c27a7f4]
- Updated dependencies [d8f0f09]
- Updated dependencies [0f089c6]
- Updated dependencies [e5d510f]
- Updated dependencies [1283d25]
- Updated dependencies [510fb79]
- Updated dependencies [2bbd591]
- Updated dependencies [6bf67a5]
- Updated dependencies [07eb972]
- Updated dependencies [d8f0f09]
- Updated dependencies [d532ef4]
- Updated dependencies [f96d51a]
- Updated dependencies [1283d25]
- Updated dependencies [e6657cb]
- Updated dependencies [d06200f]
- Updated dependencies [dc5d229]
- Updated dependencies [e6895ae]
- Updated dependencies [dee2e19]
- Updated dependencies [48d1b41]
  - @flama/shared@1.0.0
  - @flama/frontend-core@1.0.0
  - @flama/translations@1.0.0
  - @flama/design-system-web@0.2.0
  - @flama/react-hooks@0.2.0
