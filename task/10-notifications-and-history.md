# Task 10 — Notifications and History

**Depends on:** Tasks 00–09  
**Figma:** [Home](https://www.figma.com/design/OHLEqr1McsbTUaWoXcofv3/SaathRide-%C2%B7-MVP?node-id=2-26), [Profile](https://www.figma.com/design/OHLEqr1McsbTUaWoXcofv3/SaathRide-%C2%B7-MVP?node-id=2-82)  
**Deliverable:** In-app notification inbox, ride history and profile sections needed for MVP.

## Claude prompt

Implement in-app notification persistence and the minimum usable user history/profile pages using existing tables. Required events: join request received; request accepted/rejected/withdrawn; participant leaves or is removed; ride cancelled/started; final fare entered; amount due; payment reported/confirmed/disputed; cash received confirmation. Notifications must be created only after the underlying transaction commits. For multi-row database operations, write notification rows in the same transaction/outbox mechanism so a failed operation does not leave a false notification. Make event generation retry-safe to avoid duplicates.

Build read/unread states, mark-read behavior, deep link into authorized ride/payment details, pagination, empty/error/loading states. Read access is only recipient; no notification payload may leak private phone/UPI or other applicants' routes. Keep push delivery out of scope unless provider/configuration is already approved; database in-app notifications are sufficient.

Build user profile and ride/payment history from persisted records: profile fields, active communities, rides as creator/participant, completed/cancelled history, fare share and payment status. Do not add rating functionality (future scope). The Figma has a Chats tab but no dedicated ride-chat flow; retain only a placeholder if necessary, with no chat backend or claims of messaging support.

## Acceptance criteria

- Every required state change has the correct recipient(s) and no false success notification.
- Notification creation is atomic or backed by retry-safe outbox behavior.
- Read/unread state is private to recipient; pagination and deep links respect RLS.
- History reflects backend state and reconciles amounts with fare/payment data.
- No chat, ratings, push vendor, or unsupported profile fields added without approval.

## Verification

Test notification fan-out and deduplication for each event, recipient authorization, read state, stale/deleted entity links, pagination and no notification on rolled-back state changes. Cross-check totals with settlement queries.
