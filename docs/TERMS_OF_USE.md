# VROAM ride chat rules: draft for review

**Status: draft, not published.** Version `ride-chat-2026-12` (VROAM-21). The app shows these
rules before a person's first ride chat message and records that they agreed to this version.
The six rules below must match `CHAT_RULES` in
[`src/features/chat/rideChat.ts`](../src/features/chat/rideChat.ts). Changing them needs a new
version: a new changeset changing `ride_chat_terms_version()`, the app's
`CHAT_TERMS_VERSION`, and this file. Everyone then agrees again before sending.

The owner should review this wording, and decide whether to publish it on the website (for
example at `site/terms/`) and link it from the privacy policy and the Play listing. Nothing
under `site/` has been changed.

## In the app

> **Ride chat rules**
>
> 1. Be respectful. No harassment, hate, threats or sexual content.
> 2. No spam, scams or requests for money outside the ride's fare.
> 3. Don't share other people's private information.
> 4. Never share your UPI PIN, OTP or passwords.
> 5. Messages can be reported. VROAM staff may read reported messages and hide them, and may
>    suspend accounts that break these rules.
> 6. Messages are deleted 10 days after the chat closes; reported messages are kept until the
>    report is reviewed.

## Full text (proposed for the website)

### Who can use ride chat

Each ride has one group chat. Only the ride's creator and the riders currently accepted into the
ride can read it or send messages. If you leave a ride or are removed, you can no longer read its
chat. A chat becomes read-only when the ride is completed or cancelled, or 30 days after
departure.

### What you agree to

By sending a message you agree to:

- treat other riders with respect: no harassment, bullying, hate speech, threats, or sexual
  content;
- not send spam, scams, advertising, or requests for money other than your share of the ride's
  fare (payments happen in your own UPI app; VROAM never asks for money in chat);
- not share anyone else's private information, such as their phone number, address or UPI ID,
  without their permission;
- never share your UPI PIN, OTP or passwords. VROAM and other riders never need them.

Links in chat are shown as plain text. Be careful before opening one.

### Reporting, blocking and muting

You can report a message or a person from the chat. VROAM staff review reports; to do that they
can read the reported message and the messages around it. Staff may hide messages and may
suspend or block accounts that break these rules.

You can block a person: you stop seeing their messages and get no chat notifications for them.
Blocking doesn't remove them from the ride; if you don't want to travel with them, leave the
ride. You can mute a chat to stop its notifications.

### How long messages are kept

Messages are deleted 10 days after the chat closes. A reported message is kept while the report
is reviewed and for 30 days after the report is closed, and only staff can see it after the
first 10 days. When you delete your account, the text of your messages is removed straight away,
except messages in a report that is still being reviewed. Deleted messages may remain in database
backups until those backups expire.

### Messages don't change rides or payments

A chat message never changes a seat, a ride, a fare or a payment. Use the ride and payment
screens for those.

### Contact

Questions about these rules: startupfordh@gmail.com.
