---
"@flama/api": patch
---

The rate limiter lets a request through after a second when Redis is connected and stops answering; every request used to wait on it for ever.
