---
"@flama/api": patch
"@flama/shared": patch
"@flama/frontend-core": patch
---

An account with no last name, as a social sign-in under one word leaves it, can
be read and edited: its profile, its row in the user list and its API access
were all refused with a 400. An edit may leave the last name empty; sign-up
still asks for one.
