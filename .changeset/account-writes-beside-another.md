---
"@flama/api": patch
---

Editing a profile, an avatar or a user no longer undoes what another request
wrote meanwhile (a role, a deactivation, a changed email), nor brings back an
account deleted in between: the repository's `save` is replaced by `edit`, which
locks the row and writes only what changed. Two deletions of one account at once
record one `UserDeletedDomainEvent`, and two first saves of the settings no
longer fail one of them with a 500.
