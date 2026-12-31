---
"@flama/api": patch
"@flama/backend-core": minor
"@flama/api-client": patch
---

The OpenAPI document says what the routes answer and refuse. A route with a 403
of its own keeps the guards' codes beside it, the seven organization, invitation
and workspace actions that answer 201 say so, and the access-grant and role
routes name refusals they left out. `GUARD_FORBIDDEN` is the guards' description,
for whoever builds a document.
