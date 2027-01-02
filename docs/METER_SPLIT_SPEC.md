# Pay when you get off: V1 spec

**Status:** approved by the product owner (1 January 2027). Phase 1 is built (changelogs `025` and `026`) and being tested on preview; it is not in production. No Jira key is assigned yet.

## 1. The problem

Today one person, the ride's creator, pays the driver, enters the fare after the ride and waits for everyone to pay them back. Three things go wrong:

1. **The creator carries the loss.** If a rider doesn't pay, the creator is short, and by then the rider is gone.
2. **The creator may not see the final fare.** An auto's meter stops at the last drop. If the creator gets off earlier, they never see it.
3. **An equal split only suits people going to the same place.** Someone who gets off a third of the way pays the same as someone who stays to the end.

V1 fixes these without routes or distances. People read the fare off the meter when someone gets off.

### Goals

- Each rider pays **when they get off**, for the part they travelled.
- The person paying the driver can be anyone, and can change during the ride.
- Shares always add up exactly to the final fare.
- **Creating and starting a ride stay exactly as they are.** No new choices or questions.

### Not in V1

- Distance or route calculation, fare estimates, live location or automatic drop detection.
- VROAM holding money, or confirming a UPI payment by itself.
- Changes to how Uber and other fixed-price rides are split. They keep today's equal split.

### What V1 can't promise

VROAM holds no money, so it can't guarantee that a rider pays. Paying at the drop makes it much less likely that someone leaves without paying. If they do, the person paying the driver is still short by that amount.

## 2. Words used

| Word | Meaning |
| --- | --- |
| **Creator** | Posts the ride, accepts riders and starts it. Unchanged. |
| **Collector** | The person who will pay the driver. Riders who get off pay them. The app says **"Paying the driver"**. |
| **Stop** | A moment when someone gets on or off, with the amount on the meter. |
| **Share** | What one person's part of the trip cost. |
| **Due** | What one person must pay the collector: their share, plus any money they are passing on. |

"Collector" is used in code because `payments.payer_id` already means the rider who owes money.

## 3. How the split works

Between two stops, the amount the meter went up is split equally between the people in the auto.

| Stop | Meter | Added | In the auto | Each pays |
| --- | ---: | ---: | --- | ---: |
| A gets off | ₹90 | ₹90 | A, B, C | ₹30 |
| B gets off | ₹150 | ₹60 | B, C | ₹30 |
| C gets off (end) | ₹200 | ₹50 | C | ₹50 |

Shares: A ₹30, B ₹60, C ₹110. Total ₹200.

- **Same destination:** there is only the final stop, so the result is an equal split.
- **Getting on midway:** the meter amount is entered when they get on, and they pay only from there.
- **Rounding:** amounts are whole paise. Each part is rounded down, and leftover paise go one each to the people in the auto, in joining order. For example, ₹100 between three is ₹33.34, ₹33.33 and ₹33.33. For cash, people can settle to the nearest rupee; **Received** means "settled in full".
- **Tolls, night charges and waiting:** enter the **amount payable now**, not just the number on the meter. A charge added only at the end is shared by whoever is still in the auto.
- **Detours:** a detour to drop someone is shared by everyone in the auto at that time.

### When the collector gets off first

The collector passes on **their own share plus the money they collected**, and someone still in the auto becomes the collector.

Example: C created the ride, so C is collecting, but C gets off at ₹150 and B stays on.

| Step | Payment |
| --- | --- |
| A gets off at ₹90 | A pays C ₹30 |
| C gets off at ₹150 | C pays B ₹90 (own share ₹60 + A's ₹30) |
| B gets off at ₹200 | B pays the driver ₹200, so B's own cost is ₹110 |

Nobody has to work out in advance who is going farthest.

## 4. The flow

### 4.1 Create and start: no change

The creator posts the ride, accepts riders and taps **Start ride**, as today. At the start, everyone accepted counts as in the auto and the creator is the collector.

### 4.2 Which flow the ride uses

The app picks the flow from whether the creator tapped **Open in Uber** for this ride.

| | Uber not opened | Uber opened |
| --- | --- | --- |
| **Assumes** | Auto or taxi on a meter | Fixed-price Uber booked by the creator |
| **Main button after starting** | **I'm getting off** (this spec) | **Enter fare** (today's flow) |
| **Who is paid** | The collector, who can change | The creator |
| **Small link to switch, creator only** | "Fixed fare? Enter the total" | "Took an auto instead?" |

- Opening Uber doesn't prove a cab was booked, so this is only a default. The link covers someone who checks Uber and takes an auto, or books another cab app.
- The creator can switch until the first stop or the fare is entered.
- In an Uber, the price is known early, so the creator can enter it once the ride starts and riders can pay before they get off. If the price changes, they should wait for the final one, because an entered fare can't be edited.

**Stops in Uber.** Open in Uber already sends several destinations in one link: one pickup and up to 7 stops. This doesn't change. Two limits matter here:

- The starting order is riders' drop-offs in joining order, then the ride's end, which is the **creator's** destination. If the creator gets off before someone else, they must move the stops into the right order before opening Uber.
- Places without an exact shareable pin aren't sent and must be added in Uber by hand.

### 4.3 During the ride

The ride screen shows who is in the auto, who is paying the driver and the last meter amount.

If someone hasn't got in yet, the collector taps **"[Name] isn't in the auto yet"** before the first stop, then records them getting in later. Nobody is asked about this unless it's needed.

**I'm getting off** is the main button. It takes two steps:

1. **Enter the amount on the meter.** A collector who is getting off is also asked **"Anyone else getting off here?"** Riders record only themselves.
2. **Pay.** "Pay B ₹30", with a breakdown, and UPI or cash as today.

On the collector's phone, A's row opens at once with the amount, a **QR** and **Received**.

- The collector can tap **Received** even if the rider never reported paying. It still asks for confirmation, because it can't be undone.
- The collector can also record someone else getting off or on.
- Not paying doesn't stop anyone from getting off. The due stays open.

### 4.4 The collector gets off

1. The collector enters the meter amount.
2. If a rider said they paid and the collector hasn't answered, the screen says so and suggests tapping **Received** first. They can also answer later.
3. They choose who pays the driver next. This is the only time the app asks. If one person remains, it's them.
4. That person accepts on their phone. If they can't, the collector can tick **"They agreed in person"**.
5. The app shows one amount to pass on.

If the collector leaves without tapping anything, someone still in the auto can tap **"I'm paying the driver now"**. This marks the collector as off at the meter amount entered.

### 4.5 The last stop

1. The collector taps **End of ride** and enters the final amount.
2. They review everyone's share and confirm. It can't be changed after that.
3. Anyone else getting off there pays the collector.
4. When every due is confirmed, the ride **completes by itself**. Until then it is "awaiting settlement", as today.

## 5. Rules

### Stops

1. A stop's amount can't be lower than the previous stop's. Equal is allowed.
2. People in the auto can record only themselves getting off. The collector can record anyone.
3. Only the final stop can leave the auto empty.
4. Someone who got off can't get on again in the same ride.
5. Only the **latest** stop can be corrected or undone, only by the collector, and only until a payment from it is confirmed. Affected riders are told, and their due goes back to unpaid with the new amount.
6. If two people record a stop at once, the second sees "Someone just added a stop" and the new state, so nobody is counted twice.
7. Someone who never got on owes nothing.
8. A missed reading can be entered as an **estimate**. It is labelled that way to everyone.

### Dues

| Status | Set by | Meaning |
| --- | --- | --- |
| `unpaid` | System | Nothing reported yet |
| `payer_reported` | Person who owes | They say they paid; not proof |
| `confirmed` | Collector owed | Received in full; final |
| `disputed` | Collector owed | Reported but not received |
| `replaced` | System | Corrected, or moved to a new collector; history only |

Allowed changes: `unpaid` → `payer_reported`, `confirmed` or `replaced`; `payer_reported` → `unpaid` (rider withdraws), `confirmed`, `disputed` or `replaced` (correction only); `disputed` → `payer_reported`, `confirmed` or `replaced`.

### Changing collector

1. Before the collector has received any money, the role can move to anyone in the auto who accepts. Afterwards it moves only when the collector gets off.
2. When it moves, `unpaid` and `disputed` dues move to the new collector. The old row becomes `replaced`.
3. `payer_reported` dues stay with the old collector, who may already have that money. Their answer creates the next step:
   - **Received:** the old collector owes the new one that amount.
   - **Not received:** the due moves to the new collector.
4. The amount passed on counts only money the old collector **confirmed** receiving.
5. Becoming collector creates no debt by itself.

### Ending

The ride completes only when every due is confirmed, which keeps today's rule (decision log #3). An unpaid due keeps the ride open.

## 6. Edge cases

| Case | What happens |
| --- | --- |
| Two people get off together | One stop, one amount, two dues |
| Creator gets off before others | They are the collector, so they pass on the role and the money (section 4.4) |
| Uber opened, then the group takes an auto | The creator taps "Took an auto instead?" |
| Another cab app with a fixed price | The creator taps "Fixed fare? Enter the total" |
| Uber not opened, but a rider taps "I'm getting off" in a fixed-price cab | The creator can undo that stop, then switch |
| Rider forgets to tap | The collector records it, at the real amount if no later stop exists |
| A forgotten drop is noticed after a later stop | If the later stop can still be undone, undo it and enter both in order. Otherwise the drop is recorded at the latest amount, and the group settles the difference themselves |
| Rider enters the wrong amount | The collector corrects it before tapping Received |
| Rider already paid the wrong amount | They settle the difference directly, then the collector taps Received |
| UPI fails | Pay cash, or pay later; the due stays open |
| Collector has no usable UPI ID | Cash only for that collector, as today |
| No internet | Nothing is saved until the phone is back online. The app says so and keeps the typed amount on screen |
| Collector's phone is dead | Riders can still record getting off and report paying. The collector confirms later |
| Rider never shows up | The creator removes them before starting, as today, or taps "[Name] isn't in the auto yet" before the first stop; they owe nothing |
| Driver gives a discount below the last reading | Enter the last reading as the final amount. The group settles the difference themselves |
| Collector never enters the final amount | The ride stays in progress. Reminders cover this in phase 2 |

## 7. Technical design

### 7.1 Why new tables

The older payment tables can't hold a payment during the ride:

- `payments` needs a `fare_shares` row, which needs the final `ride_fares` row, and both are immutable (changelog 009).
- The `payments_integrity` trigger allows only the ride's creator as receiver (changelog 010).

Released app versions also read those tables as "owed to the ride's creator". So rides using this flow ("meter rides" below) keep everything, including the final fare and shares, in their own tables and **never write to `ride_fares`, `fare_shares` or `payments`**. Equal-split rides are untouched.

`rides.creator_id` is never changed. It controls requests and who may see riders' exact pins, and riders were told only the ride's creator sees those.

### 7.2 Data

Changelog `025-pay-when-you-get-off.sql` (changesets `086`–`090`) and a fix in `026-meter-ride-just-started.sql` (`091`), with explicit rollbacks. Clients get no direct access to these tables.

| Table | Contents |
| --- | --- |
| `meter_rides` | One row per ride: `supported` (the creator started it from an app version with this flow), `uber_opened_at` (only a hint, never proof of a booking), `chosen_flow`, `collector_id`, `proposed_collector_id`, `proposal_accepted`, `last_seq`, `version`, `fare_paise`, `finished_at` |
| `meter_stops` | The amount at each stop, whether it was estimated or final, and who recorded it |
| `meter_stop_people` | Who got `on`, `off`, or was marked `later` (not in yet) |
| `meter_dues` | Who owes whom: `share_paise`, `passed_on_paise`, `status`, `method` |
| `meter_shares` | Everyone's final share, written once at the end (`fare-meter-v1`) |
| `meter_events` | Append-only history of every stop, due and collector change, with who did it |

- Amounts are integer paise. A zero due isn't created.
- The first action in this flow sets the creator as collector and writes stop 0: amount 0, everyone accepted in the auto.
- A request key per action makes a retry return the first result. `version` changes with every action, so a change made from an out-of-date screen is refused.
- Triggers enforce the status changes, refuse deletes, keep `meter_events` append-only, refuse one total fare once someone has got off, and refuse completing a ride while anything is open.

### 7.3 Functions

Every write is a `SECURITY DEFINER` function that acts as `auth.uid()`, locks the ride row first and makes all its changes in one transaction.

| Function | Who | Does |
| --- | --- | --- |
| `start_ride_with_meter` | Creator | `start_ride`, plus marking that this app version has the flow |
| `note_uber_opened` | Creator | Saves the hint |
| `set_fare_flow` | Creator | Switches flow before the first stop or fare |
| `set_in_auto` | Collector | Marks someone as not in yet, or in, before the first stop |
| `record_meter_stop` | Anyone in the auto for themselves; collector for anyone | Adds a stop and its dues |
| `correct_meter_stop` | Collector | Corrects or undoes the latest stop |
| `propose_collector` | Collector | Asks someone to pay the driver, or records that they agreed in person |
| `respond_to_collector_role` | Proposed person | Accept or decline |
| `hand_over_collector` | Collector getting off | Records the exit, moves dues, creates the amount to pass on |
| `take_over_collector` | Someone in the auto | The same, when the collector left without recording it |
| `finish_meter_ride` | Collector | Final stop and shares, `in_progress` → `awaiting_settlement` (or `completed`) |
| `report_meter_due`, `withdraw_meter_report` | Person who owes | Report or withdraw |
| `confirm_meter_due`, `dispute_meter_due` | Collector owed | Received or Not received |
| `start_meter_upi_payment` | Person who owes | Returns that collector's UPI ID and the exact amount, only while the due is open |
| `get_meter_ride` | People on the ride | Who is in the auto, stops and collector; dues only to the two people involved |
| `get_meter_qr` | Collector owed | Details for the payment QR |
| `list_my_ride_payments` | Anyone, their own | Payment history for both kinds of ride |

### 7.4 Existing behaviour

| Where | Now |
| --- | --- |
| `create_ride`, `start_ride` | Unchanged |
| `finalize_ride_fare`, `complete_ride` | Refused by triggers once someone has got off, or while anything is open |
| `list_my_payment_history` | Unchanged for older apps. The updated app uses `list_my_ride_payments` |
| **Open in Uber** button | Also saves the hint, only after Uber opened. If saving fails nothing else changes, and the creator can still switch |
| `account_deletion_blockers` | Also blocks the current collector and anyone with an open meter due on either side |
| Live updates | Id-only ride signals cover the new tables |
| Notifications | New `meter_*` types, listed in [NOTIFICATIONS.md](NOTIFICATIONS.md) |

**Older app versions.** Nothing changes in the ride list, ride details or creating a ride. Someone on an older version can't tap **I'm getting off**, but the collector can record it for them and they can pay by QR or cash. If the creator started the ride on an older version, the whole ride uses one total fare.

### 7.5 Privacy and safety

- A collector's UPI ID goes only to someone with an open due to them, only when that person taps to pay. It is never logged.
- People on a meter ride see each other's names and who is in the auto. Today's fare split hides co-riders' names (decision log #13), so this is a change.
- Stops store an amount and a time, never a location.
- `uber_opened_at` stores only a time, never the link or places.
- The new collector gets no access to anyone's pins.

## 8. Screens

There are no Figma frames for these. The product owner approved reusing existing components. Entering an amount, handing over and ending the ride are full screens, not sheets, so the number pad never covers the button.

| Screen | New or changed |
| --- | --- |
| Create ride, start ride | No change |
| Ride details | One line: "In an auto, you pay for the part you travel. In an Uber, the fare is split equally." |
| Ride in progress, Uber opened | Today's screen plus the switch link |
| Ride in progress, Uber not opened | New: who's in the auto, collector, last amount, **I'm getting off** |
| Getting off | New: amount, then straight to paying |
| Pay your share | Changed: pay the collector, show the breakdown |
| Collector's payments | New, on the ride screen: one row per due, QR, Received, Not received |
| Collector getting off | New: amount, others getting off, who pays the driver next |
| End of ride and review | New |
| Payment history | Changed: include dues and money passed on |

Every screen needs loading, empty, error and offline states. Getting off happens quickly at the roadside, so the amount field opens with a number pad and the main button stays within thumb reach.

## 9. Decisions

| # | Question | Decision |
| --- | --- | --- |
| 1 | Is an equal split acceptable for Uber rides with different destinations? Uber shows one total and no amount per stop, so a fairer split needs distances | **Decided by the product owner (1 January 2027): yes, equal for V1.** Riders are told before they join; distance-based splitting comes in V2 |
| 2 | Can co-riders see each other's names on these screens? | **Decided (1 January 2027): yes.** People need to know who is in the auto and whom to pay |
| 3 | Can a ride close while someone still owes money? | **Decided (1 January 2027): not in V1.** Look again once we see how often it happens |
| 4 | Should late payers be blocked from new rides? | **Decided (1 January 2027): only in phase 2**, after agreeing how a rider contests a false claim |

## 10. Phases

**Phase 1: pay when you get off.** Everything in sections 3 to 8.

**Phase 2: chasing late payments.**

- Reminders 2 hours, 1 day and 3 days after a due is created, then stop. They pause while a payment is reported.
- A **Remind** button for the collector, at most once a day per rider.
- A reminder to the collector if the final amount hasn't been entered.
- People with a due more than 24 hours old can't request a new seat (decision 4).

**Later (V2):** distance-based splitting for Uber and other fixed-price rides.

## 11. Done when

- [ ] Both examples in section 3 give exactly those amounts.
- [ ] For random rides with up to four people, any order of getting on and off and any collector changes, shares add up to the final fare.
- [ ] If every due is paid, the last collector's net cost equals their own share.
- [ ] Every status change outside section 5 is refused, including by direct table writes.
- [ ] Two people recording a stop at the same moment never creates a double count.
- [ ] Retrying any action after a lost connection changes nothing the second time.
- [ ] A rider, collector, creator, unrelated user and signed-out user each see only what section 7.5 allows.
- [ ] Creating and starting a ride take the same taps as before.
- [ ] Opening Uber makes **Enter fare** the default; not opening it makes **I'm getting off** the default; both switches work.
- [ ] Rides using **Enter fare** behave exactly as before, including on older app versions.
- [ ] Each migration and its rollback pass on a disposable PostgreSQL database.
- [ ] Tested on real phones with two and three people, UPI and cash, including a collector change.

The first eleven are covered by automated tests, including a real PostgreSQL race for two people getting off at once. Testing on real phones is still to do.
