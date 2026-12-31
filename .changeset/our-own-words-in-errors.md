---
"@flama/backend-core": minor
"@flama/api": patch
---

A refusal from Better Auth or a rate-limited provider is described in our own
words: the problem document no longer carries theirs as `detail`. They are
logged instead, for a 4xx too, through `AppError`'s new `upstreamMessage`;
Better Auth's code is still the `upstreamCode` member.
