---
"@flama/api": patch
---

`GET /v1/organizations/{orgId}/invitations` lists every pending invitation. It
filtered the first 100 of any status, so in an organization with many answered
invitations one still pending could be missing, and could not be cancelled.
