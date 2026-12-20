# Task 11 — Admin and Community Operations

**Depends on:** Tasks 00–10  
**Deliverable:** Minimum protected admin tools needed to operate the first NMIMS community and respond to reports.

## Claude prompt

Before implementing, inspect whether the MVP launch actually requires an admin UI. If this task is deferred, document safe bootstrap/admin operations and do not expose admin endpoints. If implemented, build a protected admin-only surface for community creation/edit/archive, restricted membership approval/rejection, user status actions, report review, and audit history. Use `admin_roles` as the trusted role source and `admin_actions` as an audit log; an audit record alone never grants authorization.

All privileged operations must be validated server-side (trusted Postgres functions or server-only code), use least privilege, require the caller's verified Supabase identity and admin role, write an audit record atomically, and prevent administrators from granting arbitrary privileges through client payload. Restrict community and membership data; do not expose private user details in admin screens except where necessary and explicitly authorized. User suspension/blocking must prevent future actions but preserve rides/payments/audit history. Do not hard-delete users or financial data.

Admin role bootstrap must not be a public signup flow. Document a one-time operator process using SQL/editor or protected server secret; never put service-role credentials in client, repo or logs. Add separate screens/routes or an internal/admin-only deployment path as appropriate.

## Acceptance criteria

- Non-admin users cannot read admin data or invoke admin mutations, even by direct RPC/API call.
- Every admin mutation is audited with actor, target, reason and timestamp.
- Restricted membership approvals update membership state atomically and notify the requester.
- Archive/suspension preserves history and applies expected access restrictions.
- Admin identity is bootstrapped securely and not self-assigned by ordinary users.

## Verification

Test ordinary user, moderator and admin sessions. Attempt direct unauthorized RPC calls; prove denial. Verify audit transaction rollback consistency and historical record retention. If deferred, confirm no unprotected admin feature has been added and document manual operations.
