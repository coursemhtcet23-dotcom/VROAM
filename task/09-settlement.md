# Task 09 — Settlement

**Depends on:** Tasks 00–08  
**Figma:** [UPI payment](https://www.figma.com/design/OHLEqr1McsbTUaWoXcofv3/SaathRide-%C2%B7-MVP?node-id=2-62), [Cash payment](https://www.figma.com/design/OHLEqr1McsbTUaWoXcofv3/SaathRide-%C2%B7-MVP?node-id=2-66), [Creator payment dashboard](https://www.figma.com/design/OHLEqr1McsbTUaWoXcofv3/SaathRide-%C2%B7-MVP?node-id=2-70), [Completed](https://www.figma.com/design/OHLEqr1McsbTUaWoXcofv3/SaathRide-%C2%B7-MVP?node-id=2-74), [Unpaid](https://www.figma.com/design/OHLEqr1McsbTUaWoXcofv3/SaathRide-%C2%B7-MVP?node-id=14-77), [Disputed](https://www.figma.com/design/OHLEqr1McsbTUaWoXcofv3/SaathRide-%C2%B7-MVP?node-id=14-81)  
**Deliverable:** Direct UPI handoff and cash reporting with honest, auditable settlement states.

## Claude prompt

Implement settlement over `fare_shares` and `payments`. VROAM does not hold money and has no payment provider confirmation integration in this MVP. Do not claim a UPI transfer is successful because the app opened/returned from GPay, an OS callback says success, or a screenshot/receipt was uploaded. Use states: `pending`, `payer_reported`, `confirmed`, `disputed`, `cancelled`. For UPI, create the appropriate UPI intent/deep link only from the recipient's private UPI ID and due amount, with amount/payee shown for user confirmation. Do not expose UPI ID in public feed; the payer may see payee details inside their external UPI app. Treat UPI handoff return as non-authoritative. The participant reports payment; creator checks their account and confirms or disputes. Cash follows participant report then creator receipt confirmation.

UPI ID format validation follows [`docs/UPI_VALIDATION.md`](../docs/UPI_VALIDATION.md): use the user's saved private ID, and ensure the backend has applied the documented basic shape check before saving it. The mobile app may also validate for immediate feedback, but client validation is not authoritative. This format-only check needs no external API and establishes neither account existence/ownership nor ability to receive payment. Never label the ID or account “verified” based on it and do not set `upi_verified_at`. If the payee ID is missing or malformed, do not create a broken UPI handoff; report the issue and allow the participant to use cash if supported. Keep the ID out of general responses/logs; disclose it only through the intended payment handoff.

The payment row represents a non-creator share owed to ride creator. Ensure payment creation verifies payer corresponds to that share's ride member and receiver corresponds to ride creator; prevent self-payment, duplicate records and arbitrary status writes. The participant may report paid; only recipient/creator may confirm or dispute; dispute must include clear status and not count as collected. Do not allow rider to mark their own payment confirmed. Do not implement receipt upload unless storage privacy/access/retention is designed; if implemented, store private, short-lived, authorized proof and never use it as automatic verification.

Show participant their owed amount and recipient's display name, creator dashboard with total fare, amount owed/collected/remaining/disputed, and per-rider status. Ensure collected total sums only creator-confirmed non-creator shares. The creator's own fare allocation is not collectible. Implement ending ride only per the product decision whether unpaid/disputed balances block completion; unresolved decision means expose it as a configuration/product gate and do not silently assume all payments are complete.

## Acceptance criteria

- UPI action performs external handoff only; no client return marks confirmed automatically.
- Invalid or missing payee UPI ID cannot produce a malformed handoff; cash remains available where supported.
- Format validation is clearly distinct from account/ownership/payment verification and never sets `upi_verified_at`.
- Rider report and creator confirm/dispute are distinct persisted transitions with actor authorization.
- Cash and UPI use the same transparent settlement status semantics with method-specific instructions.
- Dashboard totals reconcile against all fare shares, excluding creator's own share from amount owed.
- Only correct payer/creator can read/update each payment; no broad private UPI exposure.
- No card/bank credentials or money custody implemented.

## Verification

Test permitted and forbidden payment state transitions, UPI app unavailable/cancel/return, payer-reported status, creator confirmation, dispute exclusion from collected total, cash confirmation, payer/receiver identity mismatch and duplicate payment creation. Test UPI ID format edge cases, backend invalid-value rejection, privacy of ID reads, and that no format-check or UPI-app callback sets verified/confirmed state. Test RLS as payer, creator, unrelated user and unauthenticated user.