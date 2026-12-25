---
"@flama/backend-core": patch
"@flama/api": patch
---

A request that fails with a 5xx is logged as one `error` instead of two: the exception filter's line, now with the causes of a wrapped failure and without the request's query string, and an `info` completion with the status. A stream that fails after its headers were sent is cut off and logged once.
