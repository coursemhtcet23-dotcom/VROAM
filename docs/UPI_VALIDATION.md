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

## User-facing language

Use neutral descriptions such as “UPI ID format checked” only if that state is useful. Prefer not to show a validation badge. Never say “UPI verified,” “account verified,” or “payment verified” from a format check. A UPI handoff or return from a payment app is not proof that money transferred; settlement remains payer-reported until the creator confirms it under the MVP payment flow.

## Verification cases

Test trimming of surrounding whitespace; valid-shaped inputs; missing local part or handle; multiple `@`; unsupported whitespace/internal characters; empty optional input; and preservation of the accepted value. Add backend tests proving invalid values cannot be saved through direct API calls. Also verify RLS prevents unrelated users from reading private UPI details and that validation outcomes do not alter `upi_verified_at`.