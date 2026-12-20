# Task 06 — Join Requests

**Depends on:** Tasks 00–05  
**Figma:** [Joiner ride details](https://www.figma.com/design/OHLEqr1McsbTUaWoXcofv3/SaathRide-%C2%B7-MVP?node-id=14-29), [Pending](https://www.figma.com/design/OHLEqr1McsbTUaWoXcofv3/SaathRide-%C2%B7-MVP?node-id=14-33), [Withdraw](https://www.figma.com/design/OHLEqr1McsbTUaWoXcofv3/SaathRide-%C2%B7-MVP?node-id=14-37), [Accepted](https://www.figma.com/design/OHLEqr1McsbTUaWoXcofv3/SaathRide-%C2%B7-MVP?node-id=14-41), [Declined](https://www.figma.com/design/OHLEqr1McsbTUaWoXcofv3/SaathRide-%C2%B7-MVP?node-id=14-45), [Full](https://www.figma.com/design/OHLEqr1McsbTUaWoXcofv3/SaathRide-%C2%B7-MVP?node-id=14-49), [Withdrawn](https://www.figma.com/design/OHLEqr1McsbTUaWoXcofv3/SaathRide-%C2%B7-MVP?node-id=14-73)  
**Deliverable:** Request lifecycle with race-safe acceptance and accurate user feedback.

## Claude prompt

Implement join requests using `ride_requests` and `ride_members`. A requester must be authenticated, not the creator, eligible through an active ride audience community, and the ride must be `open` and have apparent capacity. Capture their own origin/destination labels. A pending request does **not** reserve a seat or create a fare obligation. Support pending, accepted, rejected and withdrawn/cancelled states. The creator can accept/reject only requests on their own ride. The requester can withdraw only their own pending request. Keep history and permit a new request only after the previous pending request has ended, per the Figma statement.

Acceptance is the critical transaction. In a single DB transaction/RPC: lock the ride row, re-check status and user eligibility, ensure no active member already exists, count active members including the creator, reject if at capacity, mark request accepted/responded, create active ride member with requested route, and create necessary notification event. Concurrent acceptances must never exceed seats_limit. If the final seat is taken first, show the designed ride-full result and do not add the requester. Do not fake acceptance from optimistic UI.

Create new Liquibase migrations for security policies/functions and include explicit rollback. Do not alter the applied schema changelog. Prevent multiple simultaneous pending requests using the existing partial unique index. Avoid exposing other pending applicants to requesters.

## Acceptance criteria

- Pending requests don't consume capacity; accepted members do.
- Creator-only accept/reject and requester-only withdrawal are verified in the database.
- Atomic transaction prevents overbooking under concurrent last-seat requests.
- No duplicate active membership, duplicate pending request, or payment record is created on acceptance.
- Notifications/outcomes reflect committed state and distinguish rejected, withdrawn, and ride-full.
- Retrying a request action is safe and reports actual persisted state.

## Verification

Write integration tests for two concurrent accepts competing for one seat (exactly one succeeds), self-join, non-member request, creator authorization, request withdrawal, repeat request after withdrawal, rejected request, and full ride. Test RLS using two distinct Supabase users.
