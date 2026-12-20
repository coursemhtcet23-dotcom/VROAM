# Task 08 — Fare Calculation

**Depends on:** Tasks 00–07  
**Figma:** [Actual fare entry](https://www.figma.com/design/OHLEqr1McsbTUaWoXcofv3/SaathRide-%C2%B7-MVP?node-id=2-54), [Split summary](https://www.figma.com/design/OHLEqr1McsbTUaWoXcofv3/SaathRide-%C2%B7-MVP?node-id=2-58)  
**Deliverable:** Exact final fare allocation and reproducible, transparent participant shares.

## Claude prompt

Implement creator-entered actual fare and share calculation exactly from the Figma and design docs. The creator is the person who paid the driver in full in the current MVP. Require a completed/in-progress ride at the approved point in its lifecycle, a positive INR amount with two decimal precision, and the creator identity. Store one authoritative `ride_fares` row per ride and one immutable `fare_shares` snapshot per actual active/participating ride member. Include the creator's share in allocation totals; do not create a payment owed by creator to self.

Equal split: allocate actual fare evenly among actual riders. Distance split: use recorded participant `distance_km` values. The designed formula is participant distance divided by total participant distance multiplied by actual fare. Do not invent distances or route estimates: if required distance is absent/zero/invalid, block distance split with a clear explanation and offer equal split only if product rules permit changing method before finalization. Preserve every calculation input in `fare_shares.calculation_input`, distance value, `calculation_version`, and exact allocated amount.

Use integer minor currency units or PostgreSQL `numeric`/decimal arithmetic—not binary floating point. Define deterministic rounding to paise and distribute any remainder in a stable documented order so all shares sum exactly to actual fare. Confirm the Figma example: ₹684 across 7.23 km, 8.21 km and 5.51 km is ₹236, ₹268 and ₹180 (displayed whole rupees); maintain full paise values internally and present a consistent display policy. The creator's own share is included in total fare but collection owed to creator equals only the non-creator participants' shares.

Finalize fare and all share rows atomically, idempotently; prevent edits after settlement starts. Any correction strategy must be audited and use a later migration/adjustment design, not silent overwrite. Add unit and database tests before connecting payment UI.

## Acceptance criteria

- The creator submits actual fare once; fare and shares commit all-or-nothing.
- Equal and distance shares use deterministic exact arithmetic and sum exactly to the fare.
- Creator share is shown in split breakdown but excluded from “amount owed to creator.”
- Distance formula inputs and calculation version are visible/explainable to riders.
- Missing distances, zero total distance, invalid amount and duplicate finalization are handled explicitly.
- Retry cannot create duplicate fare/share rows.

## Verification

Test the ₹684 three-rider example, four-way equal split with remainder paise, one-rider case, distance rounding, missing/zero distance, high/low valid fare boundaries, unauthorized fare entry, concurrent duplicate finalization, and immutable snapshots after a payment report. Test UI totals against backend allocation values.
