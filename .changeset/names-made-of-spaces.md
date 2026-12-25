---
"@flama/shared": minor
"@flama/api": patch
---

A person's first, last or full name and an organization's or workspace's name
are trimmed before they are measured, so a name made of spaces is refused with
a 400 on the field instead of stored as a blank row.
