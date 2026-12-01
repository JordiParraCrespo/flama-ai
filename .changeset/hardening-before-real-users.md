---
"@flama/api": patch
"@flama/frontend-web": patch
"@flama/web": patch
---

Hardening from a pre-launch security review.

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
