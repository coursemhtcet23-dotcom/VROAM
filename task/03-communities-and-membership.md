# Task 03 — Communities and Membership

**Depends on:** Tasks 00–02  
**Figma:** [Community selection](https://www.figma.com/design/OHLEqr1McsbTUaWoXcofv3/SaathRide-%C2%B7-MVP?node-id=2-18) and community rows in [Home](https://www.figma.com/design/OHLEqr1McsbTUaWoXcofv3/SaathRide-%C2%B7-MVP?node-id=2-26)  
**Deliverable:** Discover communities and join open communities or request restricted membership.

## Claude prompt

Implement the community selection experience using the existing `communities` and `community_members` tables. Inspect the migration and current RLS state. Do not assume that a client-side filter enforces access. Create a new Liquibase migration for narrowly scoped RLS policies and transactional membership operations. Policies must use the authenticated Supabase user ID and avoid unrestricted membership writes.

List active communities and show name, type, description/logo if present, access type, approximate member count only if an accurate query is available, and membership state. Open communities can be joined immediately; restricted communities create a `pending` membership request for authorized admin review. A user can request once, see pending/rejected/active state, and leave an active community. If re-joining after leave is supported, update the existing unique `(community_id,user_id)` membership row while retaining the appropriate state/history; do not attempt to insert a duplicate. Admin acceptance/rejection belongs to Task 11.

Home/onboarding should allow multiple memberships. Ride audience will only allow active communities. Do not seed fabricated counts or NMIMS statuses that are not in the database. Create seed data only through a separately documented, repeatable dev-only seed script or migrations approved for the environment; never put fake production members in user data.

## Acceptance criteria

- Open vs restricted behavior matches Figma copy and schema statuses.
- Membership operations are idempotent, authenticated, and cannot be performed for another user.
- Pending membership does not grant ride visibility; only active community membership does.
- User can belong to multiple communities and see current state; leave/rejoin behavior is deterministic.
- RLS tests prove unauthorized reads/writes are denied and active-membership checks work.
- UI includes loading, empty, network failure, pending and rejected states.

## Verification

Test two users with open/restricted communities and active/pending/left membership. Verify an unauthenticated caller cannot read personal membership records or join as another user. Test indexes/query pagination with realistic community list size. Apply/rollback the new migration against disposable PostgreSQL before deployment.
