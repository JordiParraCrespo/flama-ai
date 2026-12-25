---
"@flama/api": minor
"@flama/backend-cache": patch
---

The API shuts down cleanly on `SIGTERM` and `SIGINT`: it refuses new connections, finishes the requests it is answering for up to four seconds, delivers the outbox batch it holds, then closes its queues, Redis and Postgres, and exits after eight seconds whatever is left. Nothing ran on a stop before: requests in flight were dropped, or `docker stop` waited its ten seconds and killed the process.
