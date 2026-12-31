---
"@flama/api": patch
"@flama/translations": patch
---

Better Auth's own sign-up and update-user routes refuse a name made only of
spaces with a 400 `BLANK_NAME`, as the forms and the API's own routes do.
