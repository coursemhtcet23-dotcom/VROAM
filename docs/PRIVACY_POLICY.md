# VROAM Privacy Policy (draft)

> **Superseded.** The published policy is [`site/privacy/index.html`](../site/privacy/index.html) (VROAM-14, decision log #18). This draft is kept for history only; change the published page, not this file.

**Last updated:** [date]
**Contact:** [support email address]

VROAM is a community ride-sharing app. It helps members of a community (such as a college) share a ride and split the fare. VROAM does not hold or move money: payments happen directly between riders, by UPI in their own UPI app or in cash.

## What we collect

| Data                          | Where it comes from                                                                                                  | Why we use it                                                                                                                                                           |
| ----------------------------- | -------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Name and profile photo        | Your Google account when you sign in (you can edit the name)                                                         | To show who is offering or joining a ride                                                                                                                               |
| Email address                 | Your Google account                                                                                                  | To sign you in. It is not shown to other users                                                                                                                          |
| Phone number (optional)       | You type it during setup                                                                                             | Kept for ride coordination and account purposes. In the current version it is not shown to other users, and it is not verified                                                                        |
| UPI ID (optional)             | You type it                                                                                                          | So riders who owe you a share can pay you in their UPI app. We only check that it looks like a UPI ID; we do not verify that it exists or belongs to you                |
| Communities                   | Communities you join or ask to join                                                                                  | To decide which rides you can see and post to                                                                                                                           |
| Rides                         | What you enter: origin and destination labels, departure time, seats, ride type, meeting point, note, pickup/drop-off labels | To run the ride: show it to your community, handle requests and the ride lobby                                                                                          |
| Fares and payment status      | The fare the ride creator enters, or the meter amounts people enter when someone gets on or off, who was in the auto, and the payment steps people report                                     | To split the fare and track who has paid. We never receive bank, card or UPI PIN details                                                                                |
| Notifications and history     | Created by your activity in the app                                                                                  | To show your inbox, ride history and payment history                                                                                                                    |
| Moderation records            | Actions by VROAM staff (approving community requests, account restrictions)                                          | To run communities safely and keep an audit trail                                                                                                                       |

**Locations you choose (VROAM-17/18).** When you create a ride or request a seat, you can pin places on a map; VROAM saves the place name and the exact pin you confirm. "Use my current location" reads your position once, only when tapped, and it is not stored unless you confirm that place. Map searches go to Geoapify; VROAM does not store them. If you open Uber from VROAM for your ride, we save the time you did, not the places or whether you booked. We do not collect contacts, photos or files, use advertising or third-party analytics, or sell personal data.

## Who can see your information

- **Other members of your communities** can see your name, profile photo and the rides you post to that community.
- **Riders on the same ride** can see each other's names, pickup and drop-off place names and the ride details. The meeting point and the ride's exact start and end pins are shown to the creator and accepted riders.
- **On a ride paid for as people get off**, everyone on the ride sees each other's names, who is in the auto or has got off, who is paying the driver, the meter amounts entered and, after the ride ends, everyone's share. Amounts still owed are shown only to the two people involved.
- **The ride creator** sees join requests, including the requester's pickup and drop-off and their exact pins.
- **Other accepted riders** see an accepted rider's exact pickup pin, but only the place name of their drop-off (VROAM-18).
- Other people's exact pins are shown only while the ride is open, full or under way, and are hidden once it ends or the person leaves, is removed, withdraws or is declined. Pins set before the in-app sharing notice existed are not shown to anyone else.
- **A rider who owes you an unpaid share** on a ride waiting for payments sees your UPI ID only when they choose to pay by UPI: it is sent to their UPI app, and they can show it in VROAM and copy it to pay you from inside their own UPI app (VROAM-20). Your UPI ID is never shown in ride feeds, profiles, lists or notifications, and VROAM doesn't keep it on their phone. On a ride paid for as people get off, the same applies to the person paying the driver, from the moment someone owes them.
- **Your phone number and email** are not shown to other users.
- **VROAM staff** (moderators and admins) can see names, photos, community requests and account status to run the service. Staff screens do not show phone numbers, UPI IDs or email addresses.

## Service providers

- **Supabase** stores the app's data and handles sign-in. Region: [Supabase project region].
- **Google** provides sign-in with your Google account.
- **Your UPI app** (chosen by you) receives the payee UPI ID, name and amount when you choose to pay by UPI, either from VROAM or because you paste the copied UPI ID into it. What happens in that app is covered by its own privacy policy. VROAM does not learn whether a payment succeeded; riders and creators report it.

Data is sent over encrypted connections (HTTPS). Access in the database is limited per user by row-level security.

## How long we keep data

Ride, fare and payment records are kept so that riders and creators have an accurate history of who paid what. Moderation records are kept as an audit trail. **[decision]** Retention periods and what is removed when an account is deleted are still to be decided.

## Your choices and rights

- You can change your name, phone number and UPI ID in the app, or remove your UPI ID and use cash.
- **Account deletion [decision]:** [describe how to request deletion in the app and at a web address, what is deleted, and what is kept, for example anonymised payment records].
- To ask for a copy of your data, correct it or ask a question, contact [support email address].

## Children

VROAM is intended for [decision: minimum age, for example 18+] members of supported communities.

## Changes

We will update this page and the "Last updated" date when this policy changes, and tell users in the app about significant changes.
