---
"@flama/api": patch
"@flama/api-client": patch
---

The OpenAPI document names the 404 of four routes that read a row after they
checked or wrote it: creating a role (`ROLE_001`), creating an access grant
(`GRANT_001`), inviting a member (`ORG_008`) and `GET /v1/users/me`
(`USER_001`). What the routes answer did not change.
