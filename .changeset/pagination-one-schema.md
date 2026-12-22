---
"@flama/shared": minor
"@flama/backend-core": patch
"@flama/api": patch
---

Every offset list refuses a `page` past `PAGINATION.MAX_PAGE` (1,000,000) with a
400; the only bound was the largest safe integer. `@flama/backend-core`'s
`paginationSchema` is now the one in `@flama/shared` rather than a copy of it,
so a bound set there reaches the API's lists.
