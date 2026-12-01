---
'@flama/api': patch
---

Better Auth's own organization writes (`/api/auth/organization/*`: the roster, invitations, workspaces, and organization create, update and delete) now answer 404 to clients; the `/v1` façade is the one door, so the roster never changes without the application role that goes with it. Accepting an invitation again grants the member's current role instead of the invitation's, so a demoted admin cannot win `owner` back by replaying it. Ending a membership (removed, or leaving) stages `MembershipEndedDomainEvent` on the outbox in the same transaction, for a module that keeps something per membership. The `admin` platform role no longer holds `set-role` (nor a `role` on create or update user), which is `superadmin`'s alone, and `superadmin` now holds every statement Better Auth defines, `set-email` included.
