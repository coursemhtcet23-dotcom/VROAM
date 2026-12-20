# Task 07 — Ride Lifecycle and Controls

**Depends on:** Tasks 00–06  
**Figma:** [Creator lobby](https://www.figma.com/design/OHLEqr1McsbTUaWoXcofv3/SaathRide-%C2%B7-MVP?node-id=2-46), [Early-start confirmation](https://www.figma.com/design/OHLEqr1McsbTUaWoXcofv3/SaathRide-%C2%B7-MVP?node-id=2-50), [Leave](https://www.figma.com/design/OHLEqr1McsbTUaWoXcofv3/SaathRide-%C2%B7-MVP?node-id=14-53), [Remove](https://www.figma.com/design/OHLEqr1McsbTUaWoXcofv3/SaathRide-%C2%B7-MVP?node-id=14-57), [Removed](https://www.figma.com/design/OHLEqr1McsbTUaWoXcofv3/SaathRide-%C2%B7-MVP?node-id=14-61), [Cancel ride](https://www.figma.com/design/OHLEqr1McsbTUaWoXcofv3/SaathRide-%C2%B7-MVP?node-id=14-65), [Cancelled](https://www.figma.com/design/OHLEqr1McsbTUaWoXcofv3/SaathRide-%C2%B7-MVP?node-id=14-69)  
**Deliverable:** Creator/member lifecycle actions with persistent history and state transition enforcement.

## Claude prompt

Build the creator lobby and participant actions using existing state values and Figma. Show accepted members, creator label, total seats/occupied/remaining, route/time, and visible actions permitted for current state. Implement creator early-start, participant leave, creator removal, and creator cancellation before departure. Use clear confirm steps and notify affected people only after a committed transaction.

Use a new changeset with a transaction-safe function for each multi-row state change. Start operation should lock an open ride, prevent further requests/acceptance, record `started_at`, and transition to `in_progress` (or use the agreed `locked` state as an intermediate state with explicit semantics). The current schema has `locked`; design says capacity reached or creator starts early causes locked, then ride begins. Resolve exact UI-to-status transition explicitly and document it before coding. When early-starting, lock remaining seats; actual membership count becomes the basis for fare splitting.

Leaving/removal are allowed only before the ride begins. Set membership status and `left_at`, release capacity; removal is creator-only. Cancellation marks ride cancelled and closes pending requests without deleting history. Do not mutate historical rides or delete records. Creators must not remove themselves as participants. Define a product-safe rule for creator cancellation with accepted members before implementing; Figma shows confirm and notify. Disallow transitions from completed/cancelled or after start unless the product specs explicitly allow them.

## Acceptance criteria

- State transitions are explicit, validated by trusted SQL function and covered by tests.
- Start is idempotent and no join/accept can succeed after locking/start.
- Leave/remove updates history and seat count atomically and prevents post-start actions.
- Creator cancellation notifies accepted members and pending requesters; all see no payment due.
- No destructive cascade or hard delete for ride history.
- UI accurately labels actions, confirmation consequences and disabled states.

## Verification

Test lifecycle transitions and rejected illegal transitions, concurrent start-vs-accept, leave/rejoin capacity, removal authorization, cancellation notification count, and idempotent retries. Check `started_at`/`completed_at` constraints remain satisfied.
