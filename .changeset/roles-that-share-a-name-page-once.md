---
"@flama/api": patch
---

`GET /v1/roles` orders by name, then id. Names are unique per scope only, so an organization's list can hold a global role and its own under one name, and a walk over the pages could read one of them twice and skip the other.
