---
"@flama/backend-core": minor
"@flama/api": patch
---

Text people type is stored as typed. `SanitizePipe` no longer removes `<…>` spans and stray angle brackets from request bodies, queries and route parameters, which changed passwords and names without a word. It now only drops the characters Postgres refuses (NUL, lone surrogate halves), which answered a 500, and leaves passwords untouched. It also no longer rebuilds custom parameters: an uploaded avatar kept no bytes, and an access scope lost its grants.
