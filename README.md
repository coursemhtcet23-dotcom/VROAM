# VROAM

**Find people going your way. Share the ride, split the fare fairly.**

VROAM is a community-based ride-sharing and cost-splitting platform. It helps people travelling in the same general direction find one another, coordinate a shared cab, and settle each person's share transparently.

The first community will be NMIMS students. The product is designed to expand later to other colleges, universities, companies, residential areas, railway routes, and activity-based groups.

> **Currency for this concept:** All examples use Indian rupees (INR, ₹).

## Product concept

Imagine an NMIMS student travelling from Borivali to Andheri. They book an Uber, Rapido, or another cab alone and pay around **₹800**. At the same time, two or three other NMIMS students may be taking separate cabs in the same direction. They do not know about one another, so everyone pays separately.

VROAM answers one simple question:

> **“I am going somewhere—who else is going my way?”**

A rider creates a ride and shares it with one or more communities they belong to. Other eligible members can discover it and request to join. The ride creator coordinates the group, pays the driver the full fare, enters the actual fare after the trip, and the app calculates transparent shares for everyone.

## Communities

Communities are official groups created and managed by the platform admin. Users choose which communities to join, and one user can belong to multiple communities at once. Examples include institutions such as NMIMS and SPJIMR, workplaces, neighbourhoods such as Borivali and Bandra, railway routes such as the Western Line, and activity groups such as tennis, turf, or bowling partners.

When creating a ride, users choose which of their communities can see it. Only members of the selected communities should be able to discover it.

## Creating and joining a ride

A ride creator enters a route and departure time, chooses a maximum group size of up to **4 people including themselves**, selects ride type and fare-split method, and chooses the audience communities. Places can be typed or pinned on a map (exact pins are shown only to the people on the ride). Eligible community members can request to join with their own pickup and drop-off. The creator can accept or reject a request; participants can withdraw a pending request, leave before the ride starts, or be removed by the creator.

A creator with fewer than four riders can start with the current group or wait. Starting closes the remaining seat(s), and the fare is split among the people who actually travelled.

## Ride lifecycle

```mermaid
stateDiagram-v2
    [*] --> Open: Create ride and choose communities
    Open --> Open: Join requests accepted or rejected
    Open --> Open: Participant leaves; seat reopens
    Open --> Locked: Capacity reached or creator starts early
    Open --> Cancelled: Creator cancels before departure
    Locked --> InProgress: Ride begins
    InProgress --> FareEntered: Creator enters actual fare paid
    FareEntered --> Settling: App creates transparent fare shares
    Settling --> Settling: Participants report payment; creator confirms or disputes
    Settling --> Completed: Creator ends ride
    Completed --> [*]: Ride enters participants' history
```

The creator enters the exact fare paid after the trip. The system calculates everyone's share using the selected equal or distance-based method. The calculation must be deterministic and understandable to participants.

## Fare splitting and payments

For an equal split, a final fare of **₹1,000** shared by four people means **₹250 per person**. Distance-based splitting accounts for each participant's travel distance; its exact formula and rounding policy must be defined and shown transparently.

VROAM does **not** hold money in the MVP. Participants pay the creator directly by UPI or cash. Opening a UPI app or uploading a receipt does not prove a transfer cleared, so payment status must distinguish payer-reported from creator-confirmed or disputed. VROAM never stores UPI PINs, banking passwords, or card credentials.

A user's UPI ID (required since VROAM-25, with the phone number) receives a basic, free, backend-authoritative format check. This only checks the text's shape; it does not verify the account, ownership, ability to receive funds, or payment. UPI IDs remain private, and format validation must not be presented as account verification. See [UPI ID format validation and privacy](docs/UPI_VALIDATION.md).

## Profiles, sign-in, and privacy

The MVP uses **Google authentication** as its only sign-in method; SMS and email OTP are not used. After Google sign-in, users complete their profile details, which may include a phone number, name, profile photo, UPI ID, and community memberships. A phone number is not considered verified unless a verification step is added.

The product should limit exposure of phone numbers and UPI details. Authentication identity belongs to Google/Supabase Auth; private contact and payment details are protected separately from public profile information.

## Design and technical documentation

- **[Claude-ready MVP implementation tasks](task/README.md)** — sequenced, detailed prompts for building the MVP with Expo, React Native, TypeScript, and Supabase.
- **[Architecture and decision log](docs/DECISION_LOG.md)** — approved baselines (Expo + React Native + TypeScript client), environment rules, and unresolved product decisions.
- **[Design system and navigation shell](docs/DESIGN_SYSTEM.md)** — Figma-derived tokens, shared components, navigation and deep-link structure, and documented design deviations.
- **[Google sign-in setup](docs/AUTH_SETUP.md)** — Google OAuth provider, Supabase redirect URLs, env vars, and how the auth/onboarding flow works.
- **[VROAM app flows and Figma screens](docs/USER_FLOWS.md)** — onboarding, ride discovery and creation, joining, lifecycle, settlement, edge cases, and direct links to each design frame.
- **[Database and Architecture Design](docs/DATABASE_DESIGN.md)** — proposed PostgreSQL/Supabase data model, ER diagram, authorization, transactions, fare allocation, and growth path.
- **[Map locations](docs/MAP_LOCATIONS.md)** — the location picker, who can see exact pins, address-search limits, owner steps, privacy drafts and device tests (VROAM-17).
- **[UPI ID format validation and privacy](docs/UPI_VALIDATION.md)** — MVP input-check policy, limitations, privacy rules, and tests.
- **[Release runbook and Play Store checklist](docs/RELEASE.md)** — environment and OAuth configuration, migrations, privilege verification, Android builds, Play Console steps, known limitations and the readiness checklist.
- **[Moving from Supabase to AWS](docs/AWS_MIGRATION.md)** — when a move would make sense, what replaces what, costs, steps, tested scripts and how to go back (VROAM-26). Nothing is built on AWS.
- **[Public pages](site/)** — the privacy policy and “Delete your VROAM account” pages published to GitHub Pages (only `site/` is published). [docs/PRIVACY_POLICY.md](docs/PRIVACY_POLICY.md) is the superseded internal draft.
- **[Liquibase migrations and pipeline](liquibase/README.md)** — schema changelog, explicit rollback, local commands, credential setup, and GitHub Actions validation/deployment.

## Guiding principle

**Help people who already share a community find others going their way, travel together, and split the actual cost fairly—with clear calculations and privacy-conscious payments.**

## Local development

The client is an Expo + React Native + TypeScript app (npm). Copy `.env.example` to `.env.local` and fill in the Supabase URL and publishable key, then:

```sh
npm install
npm start            # Expo dev server (Expo Go / simulator)
npm run format:check && npm run lint && npm run typecheck && npm test
```

If Expo Go shows `java.io.IOException: Failed to download remote update`, the phone cannot reach the dev server over the local network (for example, router client isolation). Use `npx expo start --tunnel ngrok` (no Expo account needed) or `npx expo login` followed by `npx expo start --tunnel`.
