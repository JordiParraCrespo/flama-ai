---
"@flama/api": patch
---

`GET /v1/users` pages a total order: newest first, then by id for users created
in the same instant, so walking the pages lists each user exactly once.
