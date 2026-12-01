---
'@flama/api': patch
---

Better Auth's rate limit on `/api/auth/*` keys on the client address Express derives from `TRUST_PROXY` (`req.ip`), written into one header on every request, instead of `X-Forwarded-For` as the client sent it. A client could send a new address each request and get a fresh bucket, and unlimited password guesses with it; behind no proxy in production, every client also shared one bucket. Session rows record the same address.
