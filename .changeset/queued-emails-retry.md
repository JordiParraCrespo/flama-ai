---
"@flama/api": patch
---

A queued email is tried five times over about two and a half minutes instead of
once, so a passing failure of the mail provider no longer loses a password
reset or an invitation. Redis keeps a sent job for an hour and a failed one for
a week, not for good. A job whose name the worker does not know fails and is
kept, where it used to count as sent, and an email given up on is logged once.
