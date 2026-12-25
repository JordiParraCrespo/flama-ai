---
"@flama/backend-cache": patch
---

A cache command fails within about a second while Redis is down or not answering, instead of after ioredis's twenty retries (ten seconds), so a request that can do without the cache is not held by it. The outage is logged as one warning per reconnect attempt.
