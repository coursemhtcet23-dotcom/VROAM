# UPI ID Format Validation and Privacy

## MVP policy

VROAM may perform a basic, free format check on a user's UPI ID (required since VROAM-25, decision log #28) (also called a UPI Virtual Payment Address or VPA). This is input validation only. It does **not** establish that the ID exists, is active, belongs to the user, is supported by a particular bank/app, or can receive money. Do not display a “verified” badge or set `user_private_details.upi_verified_at` based on a regex result.

No third-party validation API is needed for this format check. A payment-provider or other approved real verification mechanism would be required to make stronger claims; that is not included in the MVP.

## Basic shape check

The following anchored expression is a starting point for a basic shape check:

```regex
^[a-zA-Z0-9._-]{2,256}@[a-zA-Z0-9.-]+$
```

> **PostgreSQL note:** PostgreSQL regular expressions reject repetition bounds above 255, so `{2,256}` fails there with "invalid repetition count(s)". The database constraint (Liquibase changeset `011-fix-upi-id-format-check`) expresses the same rule as `^[a-zA-Z0-9._-]+@[a-zA-Z0-9.-]+$` plus `length(split_part(upi_id, '@', 1)) BETWEEN 2 AND 256`. The client-side JavaScript check can use the expression above unchanged.

Trim surrounding whitespace before validation, require exactly one `@` (the anchored expression already rejects additional `@` characters), and reject an empty value. Use the programming language's full-string match operation where available. Treat this pattern as a deliberately basic screen, not an authoritative specification: it may accept values that a UPI app rejects and may need adjustment as provider rules evolve. Do not silently rewrite the user's ID beyond trimming surrounding whitespace; preserve the entered value for payment handoff.

Examples that pass this shape check include `rahul@oksbi`, `9876543210@ybl`, and `user.name@okaxis`. Values such as `rahul@`, `@oksbi`, and `rahul@upi@bank` should fail. Passing examples only demonstrate the shape rule; they are not claims about real accounts.

## Where validation runs

- The mobile client may mirror the check for immediate field feedback.
- The backend/database write path is authoritative and must validate the private value before saving it. Do not rely on client-only validation.
- Keep the UPI ID in restricted private profile storage. Never include it in public profile/feed responses, analytics, crash reports, or routine application logs.
- At payment time, only provide the intended payee details where the payment is made: in the payment QR on the creator's own screen, or to the rider who taps to copy it (VROAM-20, below). The rider's UPI app shows the payee identity; do not promise that it remains hidden there.
- If the ID is missing or fails the shape check, explain the issue and provide the supported alternative (for example cash) rather than creating a malformed payment handoff.

## Entering a UPI ID (VROAM-15)

The setup step and Profile → UPI ID use the same input (`src/features/upi/UpiIdInput.tsx`, rules in `src/features/upi/upiId.ts`):

- **Two parts:** a text field for the name part, a fixed `@`, and a handle dropdown. The parts are joined and saved as **one value** through the existing `set_my_upi_id` function; the database format check stays authoritative.
- **Handle dropdown:** searchable by handle and by app or bank name (a leading `@` in the search is ignored). Google Pay, PhonePe, Paytm and BHIM handles come first. **"Other"** is always offered, including when a search matches nothing; choosing it opens a field for the part after `@` (filled with the search text when nothing matched).
- **"Other":** a leading `@` is ignored and the format is checked; the user is asked to check the spelling because VROAM can't tell whether the handle exists. If the typed handle is in the list (ignoring case), the listed one is selected and the screen says so.
- **Pasting or typing a full UPI ID in the name field:** it is split at the first `@` (at once for a paste, when the field loses focus for typing). A listed handle is selected; otherwise "Other" is filled in. Anything after a second `@` stays in the handle so the check reports it.
- **Both parts required** once either is filled in; an empty input means "no UPI ID" in setup. A preview shows the full UPI ID before saving.
- **Saved values:** both parts are filled in from the saved ID. Only an exact match selects a listed handle; anything else (for example an upper-case handle) is shown under "Other" exactly as saved. If the fields are left as they were, nothing is saved, so the saved value never changes unless the user enters a new one.
- **Profile → UPI ID:** shows the saved ID (or "None yet"). Success is shown only after the backend saves; if saving fails, what the user typed stays and they can try again. Emptying the input doesn't remove a UPI ID (there is no remove action); setup keeps its existing behaviour (Skip saves nothing). The screen explains that a new UPI ID is used the next time a rider opens a UPI payment to the user (`start_upi_payment` reads the current ID each time) and that payments already made or reported don't change (payments never store a UPI ID).
- Picking or typing a handle is **not verification**: no "verified" wording, and `upi_verified_at` is never set.

## Paying by UPI (VROAM-20)

Some UPI apps decline a payment to a personal UPI ID when another app opens it through the `upi://pay` link. Google Pay shows "You've exceeded the bank limit for this payment" after the UPI PIN. It is not a real bank limit: in the owner's check (2026-12-25) it happened for ₹50, on a phone where UPI had been set up for four months, with no failed payment in Google Pay's history and no bank SMS, so the payment never reached the payer's bank. Paying the same UPI ID by hand inside Google Pay works. Google doesn't document the rule; the likely cause is Google Pay's own check on person-to-person payments opened from another app with the amount filled in. VROAM can't remove that check and doesn't try to get around it (no merchant code or transaction reference, no payment provider; that would need an RBI-authorised payment aggregator and the owner's approval).

**Decided by the product owner and stakeholders (2026-12-26):** VROAM no longer opens a UPI app with a payment link. "Open UPI app to pay" is removed. A rider pays by UPI in one of two ways, both started inside their own UPI app, or pays in cash as before:

### 1. Scan the creator's payment QR

- At drop-off, the creator opens **Payment status → "Show payment QR"** (shown while the ride is `awaiting_settlement` and at least one rider still has to pay). The QR screen shows one rider at a time, chosen from the riders who still have to pay ("Show the QR for"), with "[rider] pays you", the exact amount, the QR and short steps for the rider.
- The QR holds the standard UPI payment text `upi://pay?pa=<creator's UPI ID>&pn=<creator's name>&am=<exact amount>&cu=INR&tn=VROAM%20ride%20share`. Values are percent-encoded except the `@` of the UPI ID. The note is a fixed short text, so it stays within UPI's 50-character note limit.
- The rider opens their UPI app, taps Scan, checks the name and amount, and pays. Scanning inside the UPI app is a payment the rider starts themselves, like paying anyone's QR.
- Rows come from `get_payment_qr` (changelog 021): the ride's creator only, only while the ride is `awaiting_settlement`, only if the creator's stored UPI ID passes the format check, and only riders whose payment is unpaid, pending, cancelled or disputed (not those who reported paying or were confirmed). Riders, other members, people not on the ride and signed-out callers are refused. It reads only: showing a QR never creates, reports or confirms a payment.
- The creator's UPI ID is drawn only inside the QR: never shown as text, stored on the phone or logged. A creator without a usable UPI ID is asked to add one ("Add UPI ID" opens Profile → UPI ID); until then riders pay in cash.
- The QR is drawn with plain views, black on white with a quiet zone, from a pure-JavaScript encoder (`qrcode`; error correction M). No native module or network call is involved.
- **Not checked on a phone yet:** that Google Pay and other UPI apps accept a scanned person-to-person QR with the amount filled in. It is common practice, but the first real-phone test must confirm it.

### 2. Copy the UPI ID and pay

- **"Or copy the UPI ID and pay"**, for when the rider can't scan (for example, they're no longer together), shows the exact amount in large text ("Type this amount", ₹268.05, "to [creator]") and one button, **"Copy UPI ID and open UPI app"**, with short steps: in the UPI app choose to pay a UPI ID, paste it, type the amount, check the name, pay, then come back and tap "Report paid".
- **One tap** fetches the UPI ID from `start_upi_payment`, copies it (marked sensitive, so Android hides it in its clipboard preview), then opens a UPI app at its **home screen**: the only UPI app installed, or the one the rider picks from **"Open which UPI app?"** when there are several. The app is sent nothing (no UPI ID, amount or link), so Google Pay's check on opened payments doesn't apply. Installed UPI apps are found with Android's package query for `upi://` links (a small local Expo module, `modules/upi-apps`); the list never leaves the phone. Every app that handles `upi://pay` is listed under its own name, sorted by name, with none favoured or chosen in advance. VROAM-25 fixed Google Pay missing from the list: the manifest's package query had the `upi` scheme but no host, and Android hides apps whose link filter requires a host (Google Pay registers only for `upi://pay`). The query now covers both forms and declares Google Pay's package by name; `QUERY_ALL_PACKAGES` isn't used. With no UPI app installed, the screen says so (the UPI ID is still copied); if the chosen app doesn't open, it says to open it by hand. If copying fails, no app is opened and the UPI ID is shown to type instead.
- `start_upi_payment`'s rules apply as before: only a rider who owes an unpaid share on a ride that is `awaiting_settlement`; the creator, other community members, users not on the ride, signed-out callers, a rider whose payment is confirmed and anyone after the ride ends are refused. Nothing loads when the screen opens. The button marks the payment pending ("Not paid") at most.
- The ID is kept only in the screen's memory while it is open, and shown on this screen only after the rider taps the button. It is never logged, saved on the device, or shown on any other screen, list or notification. Copying puts it on the phone's clipboard because the rider asked to copy it.
- "UPI ID copied" is shown and announced to screen readers; a failed copy says so. After a UPI app was opened, the rider is asked "Did you finish paying?" and told to tap "Report paid" if the money went through, or else to scan the creator's QR, try again or pay in cash.

### Reporting and confirming (unchanged)

Scanning, copying, opening a UPI app or returning from one never reports or confirms the payment. The rider taps **"Report paid"** (or "Report cash payment"), which first asks "Have you paid [amount] to [creator]? They'll be asked to check that they received it." ("Yes, I've paid" / "Not yet"); only the creator can confirm, after being asked to check their bank or UPI app rather than a screenshot.

### Privacy policy: draft change for review

`docs/PRIVACY_POLICY.md` (and `site/privacy`) still say a rider's UPI app is sent the creator's UPI ID. Suggested replacement for that bullet, not applied:

> **A rider who owes you an unpaid share** on a ride waiting for payments can get your UPI ID only to pay you: by scanning the payment QR you show them on your phone, or by copying it in VROAM to pay from inside their own UPI app (VROAM-20). Their UPI app shows it when they pay. Your UPI ID is never shown in ride feeds, profiles, lists or notifications, and VROAM doesn't keep it on their phone.

## UPI handle list

The list lives in one typed file, [`src/features/upi/upiHandles.ts`](../src/features/upi/upiHandles.ts), with each entry's source and the date it was last checked (`UPI_HANDLES_LAST_CHECKED`, **2026-12-23**). Every listed handle was confirmed against one of these primary sources:

- **SEBI**, “Mobile applications for UPI” (list of registered intermediaries, “as on” 7 March 2025): Google Pay (`okaxis`, `okhdfcbank`, `okicici`, `oksbi`), BHIM (`upi`) and the bank and other apps in rows 1–25 of 42 (`aubank`, `abfspay`, `barodampay`, `bandhan`, `dlb`, `indus`, `kbl`, `federal`, `pnb`, `sbi`, `uco`, `citi`, `citigold`, `dbs`, `freecharge`, `yesg`, `hsbc`, `idbi`, `icici`, `inhdfc`, `indianbank`, `allbank`, `indie`).
- **PhonePe press releases** (26 June 2020 and 8 February 2021): `ybl` (Yes Bank), `ibl` (ICICI Bank), `axl` (Axis Bank).
- **Paytm**, “Enhancing your UPI payment experience with new UPI IDs” (last updated 16 September 2025): `ptyes`, `ptaxis`, `pthdfc`, `ptsbi`.

**Could not be verified, so not listed** (users can still enter them under "Other"):

- **NPCI's third-party apps page** (`https://npci.org.in/what-we-do/upi/3rd-party-apps`) redirects to a page built in the browser and could not be read, so no entry relies on it.
- **Amazon Pay** (`apl`, `yapl`, `rapl`): named only by secondary sources; Amazon's own help pages did not load. Amazon Pay is therefore missing from the featured apps.
- Rows 26–42 of the SEBI list (the second page could not be retrieved). Secondary sources (Wikipedia's list of UPI apps) also name `axisbank`, `hdfcbank`, `kotak`, `cnrb`, `unionbank`, `boi` and `csbpay` for bank apps, and third-party handles such as `yescred` (CRED), `fifederal` (Fi), `yesfam`, `oneyes`, `superyes`, `yespop`, `seyes`, `yestp` and `hfaxis`; none of these was confirmed from a primary source.
- The legacy `paytm` handle: Paytm says users are moving from it to the four new handles.

Re-check the list against these sources (and NPCI's page if it can be read) before each release, and update the date.

## User-facing language

Use neutral descriptions such as “UPI ID format checked” only if that state is useful. Prefer not to show a validation badge. Never say “UPI verified,” “account verified,” or “payment verified” from a format check. A UPI handoff or return from a payment app is not proof that money transferred; settlement remains payer-reported until the creator confirms it under the MVP payment flow.

## Verification cases

Test trimming of surrounding whitespace; valid-shaped inputs; missing local part or handle; multiple `@`; unsupported whitespace/internal characters; empty optional input; and preservation of the accepted value. Add backend tests proving invalid values cannot be saved through direct API calls. Also verify RLS prevents unrelated users from reading private UPI details and that validation outcomes do not alter `upi_verified_at`.

VROAM-15 adds: listed and "Other" handles saved from setup and Profile; "Other" with a leading `@` and with a listed handle; search by handle, app or bank and with no match; pasting a full UPI ID with a listed and an unlisted handle; name only, handle only, empty "Other", invalid characters and a second `@`; skipping setup then adding from Profile; updating a saved ID and leaving without saving; save failure and retry (`src/features/upi/__tests__/upiId.test.ts`, the VROAM-15 block in `src/navigation/__tests__/RootNavigator.test.tsx`). Backend: a new UPI ID is used by the next handoff for an unpaid share while confirmed payments and their history are unchanged, and another user can't read or change someone's UPI ID by direct table writes or `set_my_upi_id` (`liquibase/tests/settlement.dbtest.mjs`).