# Task 04 — Home and Ride Discovery

**Depends on:** Tasks 00–03 and Task 05 (Ride Creation)  
**Figma:** [Home](https://www.figma.com/design/OHLEqr1McsbTUaWoXcofv3/SaathRide-%C2%B7-MVP?node-id=2-26), [Rides feed](https://www.figma.com/design/OHLEqr1McsbTUaWoXcofv3/SaathRide-%C2%B7-MVP?node-id=2-30), [No results](https://www.figma.com/design/OHLEqr1McsbTUaWoXcofv3/SaathRide-%C2%B7-MVP?node-id=14-17)  
**Deliverable:** Authenticated Home and community-scoped ride feed/search after the create-ride flow is available.

## Claude prompt

Implement Home and ride browsing on the existing database and reusable UI after Task 05 (Ride Creation) is complete. Home shows the signed-in user's active communities and clear Create Ride action, routing to the completed creation flow. A community ride feed shows open rides only, with route labels, departure time, creator's approved public profile fields, ride type, split method, total capacity/occupied count/remaining seats, and audience/community label as product policy allows.

The backend query must enforce visibility: the viewer is an active member of at least one community in `ride_communities`, or the user is the creator/accepted participant and authorized by policy. Do not reveal private details or pending requests to the general feed. Apply pagination and deterministic ordering by departure time; do not rely on fetching every row. Search/filter by route labels, departure window/date, ride type and seats only if UI supports it. Filters are for discovery, never authorization. Provide empty result, loading, network error, stale/offline refresh and clear-filter states from Figma.

The schema stores text origin/destination and has no coordinates; do not add maps, geocoding, route matching or fabricated distance calculations. Verify that only active, open, future rides are presented as joinable and show a non-joinable state for full/locked/cancelled rides if a user reached them via history/deep link.

## Acceptance criteria

- This task starts only after Task 05's ride creation workflow is complete; preserve that dependency in Jira and repository documentation.
- Community scoping is enforced in database/RLS, not just client filters.
- Feed displays accurate total capacity and occupied/remaining seats, counting creator.
- Sorting/pagination stable; search clear/empty/error states match the design intent.
- Feed contains no phone number, UPI ID, pending request or private member route leakage.
- Rides outside the user's active communities cannot be queried by manipulating IDs or filters.

## Verification

Create test fixtures with two communities, user with overlapping memberships, and rides visible in one/both groups. Assert authorized visibility and denied cross-community access at the SQL/RLS integration layer. Test pagination and empty/error UI states.