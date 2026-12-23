# Account deletion: how it works

> **Status: built in VROAM-14** (changelog `014`, Profile → Delete account, `liquibase/operator/delete-account-by-email.sql`). It replaces an earlier "request + admin processes" design that was never deployed. The step that removes Supabase sign-in data is **untested on a real Supabase project**; see [Before production](#before-production).

A user deletes their own account in the app with one tap, once nothing is left unfinished. No admin is involved. The database checks the blockers, anonymises the account and removes the sign-in data in one step. The only manual path is for people who can't open the app and email instead.

Background: [DECISION_LOG.md](DECISION_LOG.md) #18 (decisions), [liquibase/README.md](../liquibase/README.md#account-deletion-operations) (database details), public page [Delete your VROAM account](../site/delete-account/index.html).

## Who does what

| Colour in the charts | Who | Where |
| --- | --- | --- |
| 🟦 Blue | The user | VROAM app (Profile → Delete account) |
| 🟨 Yellow | The database, automatically | Supabase PostgreSQL, runs when the app calls it |
| 🟥 Red | The operator, **manually** | Email inbox and Supabase dashboard → SQL Editor (email requests only) |

Admins and moderators have no part in deletion.

**Admin accounts can't be deleted.** Any account with an admin role (admin or moderator, a row in `admin_roles`) belongs to the app owners and is protected. The database refuses to delete it (`VRD03`), whether from the app or by email, and the app shows no Delete button for it. To delete such an account later, the operator first removes the role with SQL ([Admin bootstrap](../liquibase/README.md#admin-bootstrap-and-manual-operations)); after that it deletes like any other account.

## The whole process

```mermaid
flowchart TD
    start(["User wants to delete their account"]) --> how{"Can they use the app?"}

    how -->|Yes| open["Profile → Delete account"]
    how -->|No| email["User emails startupfordh@gmail.com<br/>from their sign-in address"]

    open --> check{"Database checks:<br/>admin account? unfinished rides or payments?"}
    check -->|"Admin account"| admin["Screen says admin accounts<br/>can't be deleted. No button"]
    check -->|"Something unfinished"| blocked["Screen lists what to finish first<br/>Delete button disabled"]
    blocked --> fix["User finishes those rides and payments"]
    fix --> open
    check -->|"Nothing blocking"| tap["User taps Delete my account<br/>and confirms"]

    tap --> deleteTx["One transaction (all or nothing):<br/>re-check, anonymise the account,<br/>remove sign-in data, end sessions"]
    deleteTx -->|"Something became unfinished"| blocked
    deleteTx -->|"Done"| out(["User is signed out. Account deleted.<br/>Ride and payment history kept<br/>under 'Deleted user'"])

    email --> opRun["Operator runs<br/>delete-account-by-email.sql"]
    opRun --> deleteTx
    opRun -->|"Refused: something unfinished<br/>or admin account"| reply["Operator replies with<br/>the reason"]

    classDef user fill:#dbeafe,stroke:#1d4ed8,color:#0f172a
    classDef db fill:#fef9c3,stroke:#a16207,color:#0f172a
    classDef manual fill:#fee2e2,stroke:#b91c1c,color:#0f172a
    class how,open,blocked,fix,tap,email,admin user
    class check,deleteTx,out db
    class opRun,reply manual
```

Deletion from the app is immediate. Email requests are handled within **30 days** (the time the public page promises).

## Step 1 — The user deletes in the app

```mermaid
flowchart TD
    open["User opens Profile → Delete account"] --> load["App asks the database for<br/>the account's deletion status"]
    load -->|"Network or server error"| err["Error message with Try again"]
    err --> load
    load --> state{"What does the database say?"}

    state -->|"Admin account"| admin["'Admin accounts can't be deleted'<br/>No button"]

    state -->|"Unfinished rides or payments"| blocked["'Finish these first' with the list<br/>Delete button disabled"]
    blocked -->|"User finishes them and comes back"| load

    state -->|"Nothing blocking"| ready["Shows what is deleted and what is kept<br/>Delete my account enabled"]
    ready --> confirm["Taps Delete my account<br/>→ 'Delete your VROAM account? This can't be undone.'<br/>→ Delete"]
    confirm --> rpcCall["App calls delete_my_account"]
    rpcCall -->|"Refused: something became unfinished"| blocked
    rpcCall -->|"Refused: admin role was just added"| admin
    rpcCall -->|"Other error"| stay["'That didn't work' shown,<br/>nothing deleted, user stays signed in"]
    rpcCall -->|"Deleted"| signout(["App clears the session on the phone<br/>and shows the sign-in screen"])

    classDef user fill:#dbeafe,stroke:#1d4ed8,color:#0f172a
    classDef db fill:#fef9c3,stroke:#a16207,color:#0f172a
    class open,admin,blocked,ready,confirm,err,stay,signout user
    class load,rpcCall,state db
```

### What blocks deletion

The database checks these, not the app. The screen shows each one in plain words.

| Blocker | Meaning | How the user clears it |
| --- | --- | --- |
| Ride you created | Your ride is open, full, started, or waiting for payments | Cancel it before it starts, or end it once every payment is confirmed |
| Ride you joined | You have a seat on someone else's ride that is open, full or started | Leave before it starts, or wait until the ride reaches the payment step |
| Payment you owe | Your share isn't confirmed by the creator (unpaid, reported or disputed) | Pay and ask the creator to confirm |
| Payment owed to you | A rider's share on your ride isn't confirmed by you | Confirm the payments riders made |
| Admin account | The account has an admin or moderator role | Can't be cleared in the app; the operator removes the role with SQL first |

These protect other riders: nobody is left with a ride that has no creator, a seat that can't be cleared, or a payment nobody can confirm.

There is no "pending" state any more. A user who isn't ready simply can't press Delete yet, and keeps using the app normally until they are.

## Step 2 — What the database does in one transaction (automatic)

`delete_my_account` runs as a single transaction. If any part fails, nothing changes.

```mermaid
flowchart TD
    rpcCall["delete_my_account called<br/>(signed-in user only)"] --> lock["Locks the user's pending seat requests,<br/>memberships and profile"]
    lock --> recheck{"Re-checks admin role<br/>and every blocker"}
    recheck -->|"Already deleted"| gone["Refused: account already deleted"]
    recheck -->|"Blocker or admin account"| refused["Refused with the list,<br/>nothing changed"]
    recheck -->|"All clear"| anon["Anonymise the account"]
    anon --> auth["Remove sign-in data"]
    auth --> log["Write one deletion record<br/>(user id, time, 'app' or 'email', counts)"]
    log --> done(["Commit. The phone's session<br/>no longer works"])

    classDef db fill:#fef9c3,stroke:#a16207,color:#0f172a
    class rpcCall,lock,recheck,gone,refused,anon,auth,log,done db
```

Because the re-check happens inside the transaction with the rows locked, a seat being accepted or a payment being reported at the same moment either finishes first (and deletion is refused) or waits until deletion is done.

| Changed | Kept unchanged |
| --- | --- |
| Name becomes "Deleted user", photo removed, account `blocked` | Every ride the user created or joined |
| Phone number and UPI ID erased | Ride seats, fares and fare shares |
| Pending seat requests withdrawn (creators are not notified) | Payments and payment history |
| Community memberships ended (history kept) | The audit trail |
| The user's own notifications deleted | |
| **Sign-in data:** sessions and refresh tokens ended, Google identity unlinked, sign-in email, phone and Google profile cleared, old sign-in record banned | |
| Ride chat (VROAM-21): message text cleared, shown as "This message was removed." under "Deleted user", except messages in an open report; chat read markers, mutes, blocks (both ways) and chat terms acceptances deleted | |
| One deletion record written | |

After this, nobody, not even an admin or the database owner, can reinstate or edit the account. Signing in later with the same Google account creates a new, empty VROAM account.

The sign-in record itself (`auth.users` row) is kept but emptied, because the anonymised profile depends on it (`profiles` references it with `ON DELETE RESTRICT`). That is also why the Supabase dashboard's **Delete user** button fails for VROAM accounts.

## Email requests — manual (rare)

For people who can't open the app. The public deletion page gives the email address.

```mermaid
flowchart TD
    mail["Email arrives at startupfordh@gmail.com"] --> from{"Sent from the address<br/>the person signs in with?"}
    from -->|No| reply["Reply: send it from your sign-in address,<br/>or delete in the app (Profile → Delete account)"]
    from -->|Yes| run["Operator opens SQL Editor, pastes<br/>delete-account-by-email.sql,<br/>fills REQUESTER_EMAIL, runs it"]
    run --> res{"Result"}
    res -->|"No VROAM account signs in with …<br/>(it may already be deleted)"| reply2["Reply: no account found for that address,<br/>or it was already deleted"]
    res -->|"Admin account"| adminacc["Not deleted: admin accounts are protected<br/>(remove the role first if it really should go)"]
    res -->|"Must finish …"| tell["Reply telling the person what to finish<br/>(see the blocker table)"]
    res -->|"Deleted the account …"| ok(["Reply confirming deletion"])

    classDef manual fill:#fee2e2,stroke:#b91c1c,color:#0f172a
    classDef db fill:#fef9c3,stroke:#a16207,color:#0f172a
    class mail,from,reply,run,reply2,adminacc,tell,ok manual
    class res db
```

The script runs exactly the same database step as the app, with `email` recorded as the source. Deletion clears the sign-in email, so running it again for the same address reports that no account signs in with it.

## Summary: app vs manual

| Step | Who | App or manual | What runs |
| --- | --- | --- | --- |
| See blockers | User | App | `get_my_account_deletion` |
| Delete account | User | App | `delete_my_account` |
| Delete by email | Operator | **Manual SQL** | `liquibase/operator/delete-account-by-email.sql` |
| Remove an admin role (only if an admin account must be deleted) | Operator | **Manual SQL** | [Admin bootstrap](../liquibase/README.md#admin-bootstrap-and-manual-operations) |

## Not removed by deletion

The public deletion page will tell users about these:

- The user's name inside notifications other users already received (for example "Priya asked to join…").
- Text that belongs to a ride: place names, meeting point, notes, pickup and drop-off points.
- Admin reasons that mention the person (from earlier moderation, not from deletion).
- Supabase's own sign-in log, which expires under Supabase's retention.
- Ride chat messages in a report that is still open or being reviewed. The daily chat job clears their text once the report is closed ([RIDE_CHAT.md](RIDE_CHAT.md#account-deletion)). Database backups can hold deleted messages until they expire.

The public deletion page (`site/delete-account/`) doesn't mention ride chat yet; the proposed wording is the two points above, to publish with the VROAM-21 release.

## Google Play fit

- **In-app deletion:** Profile → Delete account.
- **Web link:** the public deletion page explains the in-app steps and gives the email route.
- **Data actually deleted:** personal data and sign-in data are removed, not just deactivated.
- **Data kept:** anonymised ride and payment records that other users depend on, declared in the Data safety form.

## Error codes (for developers)

| Code | Meaning |
| --- | --- |
| `VRD01` | The account has no VROAM profile (onboarding never finished) |
| `VRD02` | Unfinished rides or payments (the hint lists `ride_creator`, `ride_rider`, `payment_payer`, `payment_receiver`) |
| `VRD03` | Admin account (admin or moderator role) can't be deleted |
| `VRD04` | Account already deleted |
| `VRD05` | A deleted account can't be changed or reinstated |

## Before production

- **Test on a non-production Supabase project first.** The deletion function changes Supabase's `auth` tables (`auth.sessions`, `auth.refresh_tokens`, `auth.identities`, `auth.users`). It is tested against a stub of those tables only. Supabase has tightened what projects may change there; if it refuses, the whole deletion rolls back and the user sees "That didn't work. … Nothing was deleted." The fallback would be a Supabase Edge Function holding the service-role key, which is a new server component that needs the product owner's approval.
- After applying changelog `014`, run `NOTIFY pgrst, 'reload schema';` so the API sees the new functions.
