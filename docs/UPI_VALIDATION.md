# UPI ID Format Validation and Privacy

## MVP policy

VROAM may perform a basic, free format check on a user's optional UPI ID (also called a UPI Virtual Payment Address or VPA). This is input validation only. It does **not** establish that the ID exists, is active, belongs to the user, is supported by a particular bank/app, or can receive money. Do not display a “verified” badge or set `user_private_details.upi_verified_at` based on a regex result.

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
- At payment time, only provide the intended payee details to the payer's explicit UPI handoff flow. The external UPI app may display the payee identity; do not promise that it remains hidden there.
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