# VROAM App Flows and Figma Screens

**Product:** VROAM  
**Design file:** [SaathRide · MVP in Figma](https://www.figma.com/design/OHLEqr1McsbTUaWoXcofv3/SaathRide-%C2%B7-MVP)  
**Purpose:** Document the current designed MVP journeys and provide direct links to each screen/frame.

> The Figma file title still uses the earlier project name, while the in-product brand is VROAM. The screen links below point to the current file and frame IDs. Figma remains the source of truth for visual design and interaction prototypes; this document summarizes the intended product behavior and flags open implementation decisions.

## Design overview

![VROAM Figma screen overview](https://www.figma.com/api/mcp/asset/02a453fa-bbcc-44e5-a98a-1137daf126f6.png)

*This image is a Figma-rendered overview preview and may expire. The links in the screen index are the durable references to the individual frames.*

## At a glance

The current file contains **39 screen frames** covering:

1. First launch, Google sign-in, profile completion, UPI setup, and community selection
2. Home, community rides feed, ride search, and empty search results
3. Ride creation, audience selection, review, posting, and creator request management
4. Joiner request states, seat availability, leaving/removal, and ride cancellation
5. Actual fare entry, distance-based share breakdown, UPI/cash reporting, confirmation, and dispute states
6. Profile and a ratings concept marked as future scope

```mermaid
flowchart TD
    A[Splash] --> B[Google sign-in]
    B -->|Success| C[Complete profile]
    B -->|Failure| B1[Retry sign-in]
    C --> D[Add UPI details]
    D --> E[Join or apply to communities]
    E --> F[Home and community feed]
    F --> G[Create ride: select audience]
    G --> H[Enter ride details]
    H --> I[Review and post]
    I --> J[Creator accepts or rejects requests]
    J --> K[Ride lobby: wait or start]
    K --> L[Enter actual fare]
    L --> M[Review calculated shares]
    M --> N[Participants pay by UPI or cash]
    N --> O[Creator confirms or disputes settlement]
    O --> P[End ride and retain ride history]
```

## 1. First-time onboarding and account setup

**Flow:** Splash → Google sign-in → profile details → UPI details → community selection → completion → Home.

- **Splash:** Introduces VROAM and its community travel proposition.
- **Google sign-in:** Supabase Auth provides Google sign-in. There is no phone OTP, email OTP, or password-creation screen in the MVP. A failed sign-in has a retry path and should not modify the profile.
- **Profile setup:** Collect a display name and phone number after authentication; email comes from Google. The current frame says the phone number is not verified. Do not treat it as verified unless a verification process is implemented.
- **Since VROAM-25 (decision log #28):** the profile setup screen asks for the name, phone number and UPI ID together, all required, and there is no separate UPI step or “Skip for now”. Each field shows its own message under it. Neither is verified. Someone who stopped halfway returns to this screen with what they saved filled in. Existing users missing either detail are asked for both (`ContactDetails` screen) when they tap **Create Ride** or **Request to join**; everything else, including current rides, settlement, chat and account deletion, keeps working. In Profile, **Phone number** and **UPI ID** can be changed but not removed.
- **UPI setup (before VROAM-25):** Collect the user's UPI ID for receiving direct payments. The design includes a “Verify” action and a verified state; the verification mechanism and provider must be specified before representing this as production verification. **Implemented (VROAM-15):** the step stays optional with “Skip for now”, and says the UPI ID can be added later in Profile. The UPI ID is entered as a name part, a fixed `@` and a searchable handle dropdown (by handle, app or bank; Google Pay, PhonePe, Paytm and BHIM first) with an always-available **“Other”** for unlisted handles; a pasted full UPI ID is split at `@`, both parts are required once either is filled in, and a preview shows the full ID before saving. See [UPI_VALIDATION.md](UPI_VALIDATION.md#entering-a-upi-id-vroam-15) and decision log #19.
- **Communities:** Communities can be open (instant join) or restricted (apply and wait for approval). The user can join or apply to multiple communities. Membership approval and verification criteria are community-specific and must be enforced server-side.
- **Completion:** Confirms setup and takes the user to Home.

### Onboarding screens

| Screen | Figma frame |
| --- | --- |
| Splash | [Open Splash](https://www.figma.com/design/OHLEqr1McsbTUaWoXcofv3/SaathRide-%C2%B7-MVP?node-id=2-2) |
| Sign in · Google | [Open Google sign-in](https://www.figma.com/design/OHLEqr1McsbTUaWoXcofv3/SaathRide-%C2%B7-MVP?node-id=2-6) |
| Google sign-in · Failed | [Open sign-in failure](https://www.figma.com/design/OHLEqr1McsbTUaWoXcofv3/SaathRide-%C2%B7-MVP?node-id=14-13) |
| Profile setup | [Open profile setup](https://www.figma.com/design/OHLEqr1McsbTUaWoXcofv3/SaathRide-%C2%B7-MVP?node-id=2-10) |
| Payment setup | [Open UPI setup](https://www.figma.com/design/OHLEqr1McsbTUaWoXcofv3/SaathRide-%C2%B7-MVP?node-id=2-14) |
| Community selection | [Open community selection](https://www.figma.com/design/OHLEqr1McsbTUaWoXcofv3/SaathRide-%C2%B7-MVP?node-id=2-18) |
| You’re all set! | [Open onboarding completion](https://www.figma.com/design/OHLEqr1McsbTUaWoXcofv3/SaathRide-%C2%B7-MVP?node-id=2-22) |

## 2. Home, communities, and ride discovery

Home shows the user's communities and provides a primary **Create Ride** action. A community page has a ride feed, members, and announcements tabs. The NMIMS ride feed includes search/filter controls and ride cards with route, departure time, host, rating, and remaining seats. An empty-results screen offers ways to adjust or clear the search.

MVP discovery is community-based. A user should only see a ride if they are an active member of at least one community selected as that ride's audience, subject to the creator/participant access rules. Search filters do not replace authorization checks.

### Discovery screens

| Screen | Figma frame |
| --- | --- |
| Home | [Open Home](https://www.figma.com/design/OHLEqr1McsbTUaWoXcofv3/SaathRide-%C2%B7-MVP?node-id=2-26) |
| Rides feed · NMIMS | [Open NMIMS rides feed](https://www.figma.com/design/OHLEqr1McsbTUaWoXcofv3/SaathRide-%C2%B7-MVP?node-id=2-30) |
| Rides feed · No results | [Open no-results state](https://www.figma.com/design/OHLEqr1McsbTUaWoXcofv3/SaathRide-%C2%B7-MVP?node-id=14-17) |

## 3. Create and publish a ride

The design uses a three-step creation flow:

1. **Audience:** Choose all communities or specific communities. The review step summarizes exactly which groups can see the ride.
2. **Ride details:** Enter origin, destination, departure time, total group capacity, ride type, split method, optional gender preference, and a meeting-point landmark.
3. **Review and post:** Review the route, time, capacity, split method, and audience; then publish. Posting makes the ride visible to eligible members and does not automatically reserve seats for requesters.

The design includes **Everyone / Women Only** as a gender preference. Confirm whether this is in the MVP. If retained, specify eligibility, account/profile requirements, privacy-safe enforcement, and what happens when a participant's eligibility cannot be established. Do not rely on an unverified client-side toggle.

From and To must each be chosen on the map (VROAM-17; required since VROAM-23). Tapping a field opens a full-screen picker with popular places first, address search, a map with a fixed centre pin, "Use my current location" (permission asked only on tap) and an editable name. Typing only searches; the place is saved only on **Use this place**, after a popular place, search result, current location or map move put the pin there. The field then shows the name, "Exact location set" and **Change**. Continue is blocked until both places are set, with a message naming the missing one; the rest of the form is kept. If the two places are almost the same spot (within 50 m), the user is asked to check them but can continue. The meeting point stays optional text. The review step shows a small map of the pins; the ride list shows names only. See [MAP_LOCATIONS.md](MAP_LOCATIONS.md).

Seats are the **total people including the creator**, capped at four. Keep copy clear between total capacity, occupied seats, and remaining seats. A request reserves no seat until the creator accepts it.

### Creator creation and posting screens

| Screen | Figma frame |
| --- | --- |
| Create ride · Choose communities | [Open audience selection](https://www.figma.com/design/OHLEqr1McsbTUaWoXcofv3/SaathRide-%C2%B7-MVP?node-id=2-34) |
| Create ride · Ride details | [Open ride details form](https://www.figma.com/design/OHLEqr1McsbTUaWoXcofv3/SaathRide-%C2%B7-MVP?node-id=2-38) |
| Create ride · Review & post | [Open review and post](https://www.figma.com/design/OHLEqr1McsbTUaWoXcofv3/SaathRide-%C2%B7-MVP?node-id=14-21) |
| Create ride · Posted | [Open published state](https://www.figma.com/design/OHLEqr1McsbTUaWoXcofv3/SaathRide-%C2%B7-MVP?node-id=14-25) |

## 4. Request to join and creator decisions

A community member opens ride details, checks the route/time/host/audience and their own pickup/drop-off, and submits a request. Pending requests do not reserve a seat and do not create a payment obligation. The creator sees requests separately from accepted members and can accept or reject them. Acceptance adds the person as a ride member only if the ride is still open and a seat remains.

The designs cover a race outcome where a ride fills before the request is submitted. The app should reject the late request cleanly, without creating an accepted membership or payment. Creator accept operations must enforce capacity atomically to prevent two simultaneous acceptances from exceeding the limit.

### Joiner request and creator inbox screens

| Screen | Figma frame |
| --- | --- |
| Joiner · Ride details | [Open joiner ride details](https://www.figma.com/design/OHLEqr1McsbTUaWoXcofv3/SaathRide-%C2%B7-MVP?node-id=14-29) |
| Incoming requests · Creator view | [Open creator request inbox](https://www.figma.com/design/OHLEqr1McsbTUaWoXcofv3/SaathRide-%C2%B7-MVP?node-id=2-42) |
| Joiner · Request pending | [Open pending request](https://www.figma.com/design/OHLEqr1McsbTUaWoXcofv3/SaathRide-%C2%B7-MVP?node-id=14-33) |
| Joiner · Withdraw request | [Open withdraw confirmation](https://www.figma.com/design/OHLEqr1McsbTUaWoXcofv3/SaathRide-%C2%B7-MVP?node-id=14-37) |
| Joiner · Request accepted | [Open accepted state](https://www.figma.com/design/OHLEqr1McsbTUaWoXcofv3/SaathRide-%C2%B7-MVP?node-id=14-41) |
| Joiner · Request declined | [Open declined state](https://www.figma.com/design/OHLEqr1McsbTUaWoXcofv3/SaathRide-%C2%B7-MVP?node-id=14-45) |
| Joiner · Ride full | [Open ride-full state](https://www.figma.com/design/OHLEqr1McsbTUaWoXcofv3/SaathRide-%C2%B7-MVP?node-id=14-49) |
| Joiner · Request withdrawn | [Open withdrawn state](https://www.figma.com/design/OHLEqr1McsbTUaWoXcofv3/SaathRide-%C2%B7-MVP?node-id=14-73) |

The requester must choose their own pickup and drop-off on the map (VROAM-17; required since VROAM-23), the same way. The fields start empty: the ride's route is shown only as a hint ("This ride goes from X to Y…"), and a pending requester never gets the ride's exact pins. **Request to join** is blocked until both are set. Exact pins are visible only to the requester and the creator; a ride's own pins only to the creator and accepted riders, who see them on a small map in ride details.

A withdrawn request can be submitted again if there is still room, as stated in the current design. The data model should retain request history while preventing duplicate pending requests.

## 5. Ride lobby, start, leave, remove, and cancel

The creator lobby lists accepted members, total capacity, remaining seats, and ride details. The creator can remove a member before the ride begins. A participant can leave before start; this releases their seat and excludes them from the fare. The creator can cancel before departure; accepted riders and pending requesters are notified, and no fare is due. These operations need explicit confirmation and a transaction-safe state/capacity update.

When the creator starts early, remaining seats close and the fare is allocated across the actual group. After start, new requests and pre-start leave/remove/cancel actions should no longer be allowed; the exact exception policy should be agreed and reflected in the UI. *(Task 07 implements no exceptions: nothing but fare entry (Task 08) happens after start. See [DECISION_LOG.md](DECISION_LOG.md) #12.)*

### Ride lobby and lifecycle edge-case screens

| Screen | Figma frame |
| --- | --- |
| Ride lobby · Creator view | [Open ride lobby](https://www.figma.com/design/OHLEqr1McsbTUaWoXcofv3/SaathRide-%C2%B7-MVP?node-id=2-46) |
| Start confirmation | [Open start confirmation](https://www.figma.com/design/OHLEqr1McsbTUaWoXcofv3/SaathRide-%C2%B7-MVP?node-id=2-50) |
| Participant · Leave ride | [Open leave confirmation](https://www.figma.com/design/OHLEqr1McsbTUaWoXcofv3/SaathRide-%C2%B7-MVP?node-id=14-53) |
| Creator · Remove rider | [Open remove confirmation](https://www.figma.com/design/OHLEqr1McsbTUaWoXcofv3/SaathRide-%C2%B7-MVP?node-id=14-57) |
| Participant · Removed | [Open removed state](https://www.figma.com/design/OHLEqr1McsbTUaWoXcofv3/SaathRide-%C2%B7-MVP?node-id=14-61) |
| Creator · Cancel ride | [Open cancellation confirmation](https://www.figma.com/design/OHLEqr1McsbTUaWoXcofv3/SaathRide-%C2%B7-MVP?node-id=14-65) |
| Joiner · Ride cancelled | [Open cancelled state](https://www.figma.com/design/OHLEqr1McsbTUaWoXcofv3/SaathRide-%C2%B7-MVP?node-id=14-69) |

## 6. Fare entry, calculation, and settlement

**Autos on a meter: pay when you get off (decision log #31, [METER_SPLIT_SPEC.md](METER_SPLIT_SPEC.md)).** If the creator didn't open Uber from VROAM, starting the ride opens a ride screen for everyone on it: who is in the auto, who is paying the driver, and what you owe or are owed. **I'm getting off** asks for the amount on the meter and leads straight to paying that person by QR, UPI or cash. The person paying the driver taps **Received** or **Not received**, can record other people, correct the last amount or ask someone else to pay the driver, and passes the role on when they get off. **End of ride** takes the final amount after a review; the ride completes by itself once every payment is received. The creator can tap **Fixed fare? Enter the total** or **Took an auto instead?** until someone gets off or a fare is entered. There are no Figma frames; existing components are reused.

**Uber and other fixed fares** use the flow below.

After the ride, the creator enters the actual amount paid to the driver. The fare screen explicitly identifies the creator as the person who paid the driver in full. The creator reviews the resulting fare split before confirming it. *(Task 08: fare entry opens from the lobby once the ride has started; confirming stores the fare and every share in one step and moves the ride to awaiting settlement. Distance split is implemented but blocked until recorded distances exist. See [DECISION_LOG.md](DECISION_LOG.md) #5 and #13.)*

The current distance-split design illustrates a **₹684** total fare and a total participant distance of **20.95 km**:

| Rider | Distance | Displayed calculation | Share |
| --- | ---: | --- | ---: |
| Creator (Dhruvesh) | 7.23 km | 7.23 ÷ 20.95 × ₹684 | ₹236 |
| Akanksha | 8.21 km | 8.21 ÷ 20.95 × ₹684 | ₹268 |
| Mahir | 5.51 km | 5.51 ÷ 20.95 × ₹684 | ₹180 |
| **Total fare allocation** | **20.95 km** |  | **₹684** |

This produces **₹448 owed to the creator** by the other riders (₹268 + ₹180); the creator's own ₹236 share is part of the fare allocation but is not a payment due to themselves. The implementation must preserve each input distance, calculation version, and share; define deterministic rounding and ensure allocations add exactly to the actual fare.

Participants choose UPI or cash. The UPI flow is paid inside the rider's own UPI app (VROAM-20, below) and the rider returns to report payment; a receipt may be uploaded. Cash is reported by the participant and confirmed by the creator. Neither a UPI app handoff nor an uploaded receipt is, by itself, proof that funds cleared. The current design includes unpaid and disputed states; disputed amounts should not count as collected until resolved. Creator confirmation of self-reported payments is the MVP authority unless a trusted payment-provider integration is added.

**Implemented (VROAM-20):** because some UPI apps decline a payment opened from another app (for example Google Pay's "exceeded the bank limit" message), VROAM no longer opens a UPI app with a payment link. A rider pays by UPI in one of two ways, or in cash: **scan the creator's payment QR** (the creator taps "Show payment QR" on Payment status and shows a standard UPI QR with that rider's exact amount; the rider scans it with their UPI app's own scanner), or **"Copy UPI ID and open UPI app"** (copies the creator's UPI ID and opens the only installed UPI app, or asks which one, at its home screen; the rider pastes it, types the amount shown in large text and pays). Either way the rider then taps "Report paid". Every UPI or cash report asks "Have you paid [amount] to [creator]? They'll be asked to check that they received it." ("Yes, I've paid" / "Not yet"), and "Confirm payment" asks the creator to check their bank or UPI app, not a screenshot, because it can't be undone. Showing a QR, scanning or copying never reports or confirms a payment. "Not received", reporting again and ending the ride only when every payment is confirmed are unchanged. See [UPI_VALIDATION.md](UPI_VALIDATION.md#paying-by-upi-vroam-20).

### Fare and settlement screens

| Screen | Figma frame |
| --- | --- |
| Enter cab fare · Creator | [Open actual fare entry](https://www.figma.com/design/OHLEqr1McsbTUaWoXcofv3/SaathRide-%C2%B7-MVP?node-id=2-54) |
| Split summary | [Open split calculation](https://www.figma.com/design/OHLEqr1McsbTUaWoXcofv3/SaathRide-%C2%B7-MVP?node-id=2-58) |
| Payment · UPI | [Open UPI payment instructions](https://www.figma.com/design/OHLEqr1McsbTUaWoXcofv3/SaathRide-%C2%B7-MVP?node-id=2-62) |
| Payment · Cash | [Open cash payment instructions](https://www.figma.com/design/OHLEqr1McsbTUaWoXcofv3/SaathRide-%C2%B7-MVP?node-id=2-66) |
| Settlement · Unpaid | [Open unpaid state](https://www.figma.com/design/OHLEqr1McsbTUaWoXcofv3/SaathRide-%C2%B7-MVP?node-id=14-77) |
| Settlement · Disputed | [Open disputed state](https://www.figma.com/design/OHLEqr1McsbTUaWoXcofv3/SaathRide-%C2%B7-MVP?node-id=14-81) |
| Payment confirmation · Creator | [Open creator settlement dashboard](https://www.figma.com/design/OHLEqr1McsbTUaWoXcofv3/SaathRide-%C2%B7-MVP?node-id=2-70) |
| Payment completed | [Open settled state](https://www.figma.com/design/OHLEqr1McsbTUaWoXcofv3/SaathRide-%C2%B7-MVP?node-id=2-74) |

The creator can end the ride once the designed settlement conditions are met. Define whether unpaid or disputed balances block ending the ride, or whether the creator can end it with outstanding balances clearly recorded.

**Implemented (Task 09), interim rules:** the creator can end the ride only after confirming every rider’s payment, and only the creator can mark a payment disputed (“Not received”). Payment screens show exact amounts, and there is no receipt upload. See decision log #3 and #14.

### Ride chat (VROAM-21)

**Implemented:** ride details and the lobby show **Ride chat** with an unread count to the creator and accepted riders only. The chat opens on the latest messages and loads older ones on scroll; system lines show joins, leaves and removals. Before the first message the user agrees to the chat rules (the typed message is kept and sent after **Agree and send**). Long-press another person's message to report the message or the person, or to block them (a confirmation explains blocking doesn't remove them from the ride). The options button mutes the chat or unblocks people. When the ride is completed or cancelled, or 30 days after departure, the chat becomes read-only; 10 days later it's gone. A chat push opens the chat. Staff open a reported chat from Admin tools → Reports → **View chat messages** and can hide a message. Rules, limits and retention: [RIDE_CHAT.md](RIDE_CHAT.md).

## 7. Profile and future scope

The profile screen shows account summary and navigation to rides, payment history, saved places, communities, and settings. Ratings appear in a frame explicitly marked **Future scope** and unavailable in the MVP. Keep the rating UI out of MVP acceptance criteria unless that scope changes.

**Implemented (Task 10):** the Home bell opens the in-app notification inbox (unread badge, mark read, mark all read, links to the ride screen each one is about). The Rides tab and Profile → My Rides list the user’s active and past rides; Profile → Payment History lists shares owed and owed to the user; Profile shows the completed-ride count. Saved Places and Settings remain placeholders. See decision log #15.

**Implemented (VROAM-16):** Android push notifications. After setup, Home shows a one-time card offering push; Android's permission prompt appears only after **Turn on**. Each inbox notification is also sent as a push with the same text to the user's phones; tapping it opens the same screen as the inbox item (after sign-in if needed). Profile → Push notifications turns push on or off for this phone and links to phone settings when Android blocks it. See [NOTIFICATIONS.md](NOTIFICATIONS.md) and decision log #20.

**Implemented (Task 11):** staff accounts see **Admin tools** on Profile. Moderators can approve or decline restricted community requests (the requester is notified), review reports and read the audit log; admins can also create, edit and archive communities and suspend, block or reinstate accounts. Every action asks for a reason. A suspended or blocked user sees a notice on Profile and can't join communities, create rides or request seats, but can still settle payments on existing rides. There are no Figma frames for these screens. See decision log #16.

**Implemented (VROAM-15):** Profile has a **UPI ID** item. It opens a screen that shows the saved UPI ID (or “None yet”) and uses the same input as setup to add one or change it. Both parts of a saved ID are filled in; an unlisted handle appears under “Other”, and nothing is saved unless the user enters a new ID. Success is shown only after the backend saves; on failure the typed value stays for a retry. A new UPI ID is used the next time a rider opens a UPI payment to the user; payments already made or reported don't change. There is no way to remove a UPI ID, and nothing claims the ID is verified. No Figma frame exists for this screen; it reuses the setup step's components. See decision log #19.

| Screen | Figma frame |
| --- | --- |
| Profile | [Open profile](https://www.figma.com/design/OHLEqr1McsbTUaWoXcofv3/SaathRide-%C2%B7-MVP?node-id=2-82) |
| Future scope · Ratings | [Open future ratings concept](https://www.figma.com/design/OHLEqr1McsbTUaWoXcofv3/SaathRide-%C2%B7-MVP?node-id=2-78) |

## Complete screen index

Every current frame is listed below for convenient access.

### Onboarding and discovery

| # | Screen | Figma |
| ---: | --- | --- |
| 1 | Splash | [Frame](https://www.figma.com/design/OHLEqr1McsbTUaWoXcofv3/SaathRide-%C2%B7-MVP?node-id=2-2) |
| 2 | Sign in · Google | [Frame](https://www.figma.com/design/OHLEqr1McsbTUaWoXcofv3/SaathRide-%C2%B7-MVP?node-id=2-6) |
| 3 | Google sign-in · Failed | [Frame](https://www.figma.com/design/OHLEqr1McsbTUaWoXcofv3/SaathRide-%C2%B7-MVP?node-id=14-13) |
| 4 | Profile setup | [Frame](https://www.figma.com/design/OHLEqr1McsbTUaWoXcofv3/SaathRide-%C2%B7-MVP?node-id=2-10) |
| 5 | Payment setup | [Frame](https://www.figma.com/design/OHLEqr1McsbTUaWoXcofv3/SaathRide-%C2%B7-MVP?node-id=2-14) |
| 6 | Community selection | [Frame](https://www.figma.com/design/OHLEqr1McsbTUaWoXcofv3/SaathRide-%C2%B7-MVP?node-id=2-18) |
| 7 | You’re all set! | [Frame](https://www.figma.com/design/OHLEqr1McsbTUaWoXcofv3/SaathRide-%C2%B7-MVP?node-id=2-22) |
| 8 | Home | [Frame](https://www.figma.com/design/OHLEqr1McsbTUaWoXcofv3/SaathRide-%C2%B7-MVP?node-id=2-26) |
| 9 | Rides feed · NMIMS | [Frame](https://www.figma.com/design/OHLEqr1McsbTUaWoXcofv3/SaathRide-%C2%B7-MVP?node-id=2-30) |
| 10 | Rides feed · No results | [Frame](https://www.figma.com/design/OHLEqr1McsbTUaWoXcofv3/SaathRide-%C2%B7-MVP?node-id=14-17) |

### Create ride and creator controls

| # | Screen | Figma |
| ---: | --- | --- |
| 11 | Create ride · Choose communities | [Frame](https://www.figma.com/design/OHLEqr1McsbTUaWoXcofv3/SaathRide-%C2%B7-MVP?node-id=2-34) |
| 12 | Create ride · Ride details | [Frame](https://www.figma.com/design/OHLEqr1McsbTUaWoXcofv3/SaathRide-%C2%B7-MVP?node-id=2-38) |
| 13 | Create ride · Review & post | [Frame](https://www.figma.com/design/OHLEqr1McsbTUaWoXcofv3/SaathRide-%C2%B7-MVP?node-id=14-21) |
| 14 | Create ride · Posted | [Frame](https://www.figma.com/design/OHLEqr1McsbTUaWoXcofv3/SaathRide-%C2%B7-MVP?node-id=14-25) |
| 15 | Incoming requests · Creator view | [Frame](https://www.figma.com/design/OHLEqr1McsbTUaWoXcofv3/SaathRide-%C2%B7-MVP?node-id=2-42) |
| 16 | Ride lobby · Creator view | [Frame](https://www.figma.com/design/OHLEqr1McsbTUaWoXcofv3/SaathRide-%C2%B7-MVP?node-id=2-46) |
| 17 | Start confirmation | [Frame](https://www.figma.com/design/OHLEqr1McsbTUaWoXcofv3/SaathRide-%C2%B7-MVP?node-id=2-50) |
| 18 | Enter cab fare · Creator | [Frame](https://www.figma.com/design/OHLEqr1McsbTUaWoXcofv3/SaathRide-%C2%B7-MVP?node-id=2-54) |
| 19 | Split summary | [Frame](https://www.figma.com/design/OHLEqr1McsbTUaWoXcofv3/SaathRide-%C2%B7-MVP?node-id=2-58) |

### Joiner and lifecycle states

| # | Screen | Figma |
| ---: | --- | --- |
| 20 | Joiner · Ride details | [Frame](https://www.figma.com/design/OHLEqr1McsbTUaWoXcofv3/SaathRide-%C2%B7-MVP?node-id=14-29) |
| 21 | Joiner · Request pending | [Frame](https://www.figma.com/design/OHLEqr1McsbTUaWoXcofv3/SaathRide-%C2%B7-MVP?node-id=14-33) |
| 22 | Joiner · Withdraw request | [Frame](https://www.figma.com/design/OHLEqr1McsbTUaWoXcofv3/SaathRide-%C2%B7-MVP?node-id=14-37) |
| 23 | Joiner · Request accepted | [Frame](https://www.figma.com/design/OHLEqr1McsbTUaWoXcofv3/SaathRide-%C2%B7-MVP?node-id=14-41) |
| 24 | Joiner · Request declined | [Frame](https://www.figma.com/design/OHLEqr1McsbTUaWoXcofv3/SaathRide-%C2%B7-MVP?node-id=14-45) |
| 25 | Joiner · Ride full | [Frame](https://www.figma.com/design/OHLEqr1McsbTUaWoXcofv3/SaathRide-%C2%B7-MVP?node-id=14-49) |
| 26 | Participant · Leave ride | [Frame](https://www.figma.com/design/OHLEqr1McsbTUaWoXcofv3/SaathRide-%C2%B7-MVP?node-id=14-53) |
| 27 | Creator · Remove rider | [Frame](https://www.figma.com/design/OHLEqr1McsbTUaWoXcofv3/SaathRide-%C2%B7-MVP?node-id=14-57) |
| 28 | Participant · Removed | [Frame](https://www.figma.com/design/OHLEqr1McsbTUaWoXcofv3/SaathRide-%C2%B7-MVP?node-id=14-61) |
| 29 | Creator · Cancel ride | [Frame](https://www.figma.com/design/OHLEqr1McsbTUaWoXcofv3/SaathRide-%C2%B7-MVP?node-id=14-65) |
| 30 | Joiner · Ride cancelled | [Frame](https://www.figma.com/design/OHLEqr1McsbTUaWoXcofv3/SaathRide-%C2%B7-MVP?node-id=14-69) |
| 31 | Joiner · Request withdrawn | [Frame](https://www.figma.com/design/OHLEqr1McsbTUaWoXcofv3/SaathRide-%C2%B7-MVP?node-id=14-73) |

### Payments, settlement, and profile

| # | Screen | Figma |
| ---: | --- | --- |
| 32 | Payment · UPI | [Frame](https://www.figma.com/design/OHLEqr1McsbTUaWoXcofv3/SaathRide-%C2%B7-MVP?node-id=2-62) |
| 33 | Payment · Cash | [Frame](https://www.figma.com/design/OHLEqr1McsbTUaWoXcofv3/SaathRide-%C2%B7-MVP?node-id=2-66) |
| 34 | Payment confirmation · Creator | [Frame](https://www.figma.com/design/OHLEqr1McsbTUaWoXcofv3/SaathRide-%C2%B7-MVP?node-id=2-70) |
| 35 | Payment completed | [Frame](https://www.figma.com/design/OHLEqr1McsbTUaWoXcofv3/SaathRide-%C2%B7-MVP?node-id=2-74) |
| 36 | Settlement · Unpaid | [Frame](https://www.figma.com/design/OHLEqr1McsbTUaWoXcofv3/SaathRide-%C2%B7-MVP?node-id=14-77) |
| 37 | Settlement · Disputed | [Frame](https://www.figma.com/design/OHLEqr1McsbTUaWoXcofv3/SaathRide-%C2%B7-MVP?node-id=14-81) |
| 38 | Future scope · Ratings | [Frame](https://www.figma.com/design/OHLEqr1McsbTUaWoXcofv3/SaathRide-%C2%B7-MVP?node-id=2-78) |
| 39 | Profile | [Frame](https://www.figma.com/design/OHLEqr1McsbTUaWoXcofv3/SaathRide-%C2%B7-MVP?node-id=2-82) |

## Behaviors to carry into implementation

- Google is the only MVP sign-in provider; profile completion is a separate step, not a second password registration flow.
- A ride is visible only to authorized users in its selected communities.
- A pending join request does not reserve a seat; an accepted request creates an active ride membership.
- Concurrent acceptances cannot exceed the ride's total capacity (maximum four, creator included).
- Withdrawing, declining, cancellation, leaving, and removal preserve meaningful history and do not create an amount owed.
- Starting the ride closes unused seats; only actual riders are included in fare allocation.
- Fare shares sum to the exact final fare. The creator share is not owed to the creator; the creator's collection total is only other riders' shares.
- A UPI handoff or receipt upload is not treated as independently verified payment. Keep payer-reported, creator-confirmed, unpaid, and disputed states distinct.
- Phone number and UPI ID are private profile fields; do not expose them broadly in community feeds.

## Open product/design decisions

1. Is **Women Only** a committed MVP feature? If yes, what eligibility and privacy policy governs it?
2. What actual process validates the UPI ID before the UI says **UPI Verified**?
3. Is UPI confirmation always manual in MVP, or will a payment provider provide trusted status?
4. Can a creator end a ride while amounts remain unpaid or disputed? If so, how are balances surfaced in history?
5. Which profile fields, meeting details, and joiner route details are visible to whom, and at what point in the request lifecycle?
6. Are open/restricted community join and student verification flows fully covered, including pending approval and rejection states?
7. ~~Does the product require ride chat in the MVP?~~ Decided (VROAM-21, decision log #24): one group chat per ride. There is still no Figma frame for it; it reuses the shared app bar, list, sheet and input patterns.
8. ~~The designed travel state between **Start ride** and **Enter actual fare** is not shown as a separate screen; confirm whether a ride-in-progress view is needed.~~ Decided (decision log #31): autos on a meter have a ride-in-progress screen; rides with one total fare don't.

## Related documentation

- [Product overview](../README.md)
- [Database and Architecture Design](DATABASE_DESIGN.md)
