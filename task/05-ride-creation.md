# Task 05 — Ride Creation

**Depends on:** Tasks 00–03  
**Execution order:** Do this before Task 04 (Home and Ride Discovery), so a created ride exists before implementing the discovery feed.  
**Figma:** [Audience selection](https://www.figma.com/design/OHLEqr1McsbTUaWoXcofv3/SaathRide-%C2%B7-MVP?node-id=2-34), [Ride details](https://www.figma.com/design/OHLEqr1McsbTUaWoXcofv3/SaathRide-%C2%B7-MVP?node-id=2-38), [Review & post](https://www.figma.com/design/OHLEqr1McsbTUaWoXcofv3/SaathRide-%C2%B7-MVP?node-id=14-21), [Posted](https://www.figma.com/design/OHLEqr1McsbTUaWoXcofv3/SaathRide-%C2%B7-MVP?node-id=14-25)  
**Deliverable:** Validated create/review/post workflow, recorded audience, creator membership.

## Claude prompt

Implement the three-step ride creation flow against the existing schema: (1) choose audience communities, (2) enter ride facts, (3) review and post. Require one or more active communities. Ride details include origin/destination labels, departure timestamp with timezone-aware conversion, total seats including creator (1–4), ride type, split method, optional note and meeting-point landmark. The already-applied schema does not contain a dedicated meeting-point column. Add it with a new Liquibase changeset (for example `meeting_point text` on `rides`) and explicit rollback. Do not edit the applied initial migration or put the meeting point into an unrelated field.

The `rides` and `ride_communities` insert plus creator membership must be coherent. The existing DB trigger adds the creator as a `ride_members` record when a ride is inserted; verify and account for that. Implement posting as a trusted transactional RPC/server function or another demonstrably atomic approach: validate active audience memberships, insert ride and audience associations, and ensure the creator member exists. A ride must not be visible without audience links. Do not allow arbitrary users to create a ride for another `creator_id`.

Add field-level validation, date/time constraints, duplicate-submit protection, retry-safe behavior, and review screen that accurately summarizes audience, route, time, meeting point, capacity, vehicle and split. A pending join request does not reserve a seat. The design's Women Only option is unresolved: keep disabled/feature-gated pending written eligibility/privacy rules; do not represent it as a safety guarantee. Do not implement route maps or distance estimates.

## Acceptance criteria

- All required fields validate and errors are attached to the appropriate controls.
- Creating a ride writes ride, `ride_communities`, and creator member coherently; failures leave no partial/orphan visible ride.
- Audience can contain multiple communities but only communities the creator actively belongs to.
- Meeting point has its own persisted field and new migration; it is shown in review and ride details.
- Capacity means total people including creator and is bounded by 1–4.
- A successful post is shown only after the backend confirms commit; retry does not duplicate rides.
- Women-only behavior is gated/deferred, not silently enforced with unverified profile data.

## Verification

Unit-test validation, time-zone conversion, retry behavior, and review summary. Integration-test transaction rollback on invalid audience, creator membership trigger, no audience leakage, and seat boundaries. Run new Liquibase migration round-trip if schema changes are required.