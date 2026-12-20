# Task 07 — Ride Lifecycle and Controls

**Depends on:** Tasks 00–06  
**Figma:** [Creator lobby](https://www.figma.com/design/OHLEqr1McsbTUaWoXcofv3/SaathRide-%C2%B7-MVP?node-id=2-46), [Early-start confirmation](https://www.figma.com/design/OHLEqr1McsbTUaWoXcofv3/SaathRide-%C2%B7-MVP?node-id=2-50), [Leave](https://www.figma.com/design/OHLEqr1McsbTUaWoXcofv3/SaathRide-%C2%B7-MVP?node-id=14-53), [Remove](https://www.figma.com/design/OHLEqr1McsbTUaWoXcofv3/SaathRide-%C2%B7-MVP?node-id=14-57), [Removed](https://www.figma.com/design/OHLEqr1McsbTUaWoXcofv3/SaathRide-%C2%B7-MVP?node-id=14-61), [Cancel ride](https://www.figma.com/design/OHLEqr1McsbTUaWoXcofv3/SaathRide-%C2%B7-MVP?node-id=14-65), [Cancelled](https://www.figma.com/design/OHLEqr1McsbTUaWoXcofv3/SaathRide-%C2%B7-MVP?node-id=14-69)  
**Deliverable:** Creator/member lifecycle actions with persistent history and state transition enforcement.

## Claude prompt

Build the creator lobby and participant actions using existing state values and Figma. Show accepted members, creator label, total seats/occupied/remaining, route/time, and visible actions permitted for current state. Implement creator early-start, participant leave, creator removal, and creator cancellation before departure. Use clear confirm steps and notify affected people only after a committed transaction.

Use a new changeset with a transaction-safe function for each multi-row state change. Apply these exact status semantics, which match the current schema timestamp constraints:

- `open`: accepting requests; creator and accepted members occupy seats.
- `locked`: not accepting more requests because capacity is full, but the journey has not been marked started. `started_at` remains null.
- When a participant leaves/is removed while a ride is `locked` and the creator has not started it, reopen it to `open` and release that seat.
- The Figma **Start Ride Now / Yes, Start Ride** action is one atomic transition from `open` or `locked` to `in_progress`; it closes any unused seats, blocks new requests, and sets `started_at = now()`. Do not leave an early-started ride in `locked` awaiting an unspecified second button.
- `in_progress` means the ride has started; no join, leave, removal or creator cancellation is allowed.
- After actual fare and shares are committed, transition `in_progress` to `awaiting_settlement`; `completed` requires `completed_at`.

A full ride may transition from `open` to `locked` when the last seat is accepted. Ensure this cannot race with a join. An early-start function locks the row, checks the current state and creator, changes it to `in_progress` with `started_at`, and commits atomically. Do not attempt to write a ride with `status='locked'` and `started_at` set; the database check rejects that.

Leaving/removal are allowed only before the ride begins. Set membership status and `left_at`, release capacity; removal is creator-only. Cancellation marks ride cancelled and closes pending requests without deleting history. Do not mutate historical rides or delete records. Creators must not remove themselves as participants. Creator cancellation is allowed only while `open` or `locked`, before start; notify accepted members and pending requesters. Disallow transitions from completed/cancelled or after start.

## Acceptance criteria

- State transitions are explicit, validated by trusted SQL function and covered by tests.
- Start is idempotent and no join/accept can succeed after locking/starting.
- Early start closes remaining seats and transitions directly to `in_progress` with timestamp.
- Full-capacity `locked` remains pre-start; a pre-start leave reopens it correctly.
- Leave/remove updates history and seat count atomically and prevents post-start actions.
- Creator cancellation notifies accepted members and pending requesters; all see no payment due.
- No destructive cascade or hard delete for ride history.
- UI accurately labels actions, confirmation consequences and disabled states.

## Verification

Test lifecycle transitions and rejected illegal transitions, concurrent start-vs-accept, leave/reopen capacity, removal authorization, cancellation notification count, and idempotent retries. Check `started_at`/`completed_at` constraints remain satisfied. Specifically test that a locked ride has null `started_at` and early-start sets status and timestamp together.