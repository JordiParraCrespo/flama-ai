---
"@flama/backend-ddd": patch
---

`OutboxRelay.stop()` waits for the batch being delivered and leaves the rest of the backlog pending for the next relay, instead of draining all of it first.
