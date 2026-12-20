# SaathRide

**Find people going your way. Share the ride, split the fare fairly.**

SaathRide is a community-based ride-sharing and cost-splitting platform. It helps people who are travelling in the same general direction find one another, coordinate a shared cab, and settle each person's share transparently.

The first community will be NMIMS students. The product is designed to expand later to other colleges, universities, companies, residential areas, railway routes, and activity-based groups.

> **Currency for this concept:** All examples use Indian rupees (INR, ₹).

## Product concept

Imagine an NMIMS student travelling from Borivali to Andheri. They book an Uber, Rapido, or another cab alone and pay around **₹800**. At the same time, two or three other NMIMS students may be taking separate cabs in the same direction. They do not know about one another, so everyone pays separately.

SaathRide answers one simple question:

> **“I am going somewhere—who else is going my way?”**

A rider creates a ride and shares it with one or more communities they belong to. Other eligible members can discover it and request to join. The ride creator coordinates the group, pays the driver the full fare, enters the actual fare after the trip, and the app calculates transparent shares for everyone.

## Communities

Communities are official groups created and managed by the platform admin. Users choose which communities to join, and one user can belong to multiple communities at once.

Examples include institutions such as NMIMS and SPJIMR, workplaces, neighbourhoods such as Borivali and Bandra, railway routes such as the Western Line, and activity groups such as tennis, turf, or bowling partners.

For example, one user could belong to **NMIMS + Borivali + Western Line**. When creating a ride, they select which of their communities can see it. A ride shared with NMIMS and Borivali is discoverable by members of either selected community.

```mermaid
flowchart LR
    User[User] --> NMIMS[NMIMS]
    User --> Borivali[Borivali]
    User --> Western[Western Line]
    Creator[Ride creator] -->|Shares ride with selected groups| NMIMS
    Creator -->|Shares ride with selected groups| Borivali
    NMIMS --> Eligible[Eligible community members discover ride]
    Borivali --> Eligible
```

## Creating and joining a ride

When a user taps **Create Ride**, they enter a starting point and destination, choose a group limit of up to **4 people including themselves**, select equal or distance-based fare splitting, and choose one or more communities that can see the ride.

MVP discovery is community-based; sophisticated route matching and maps can come later. Eligible members submit a join request with their own pickup and drop-off. The creator can accept or reject a request, remove an accepted participant, and participants can cancel and free their seat.

```mermaid
flowchart TD
    Create[Creator creates ride] --> Share[Select communities]
    Share --> Discover[Members discover ride]
    Discover --> Request[Member requests to join with their route]
    Request --> Decision{Creator decides}
    Decision -->|Reject| Rejected[Request rejected]
    Decision -->|Accept| Joined[Participant joins]
    Joined -->|Participant cancels or creator removes| SeatOpen[Seat becomes available]
    SeatOpen --> Discover
    Joined -->|Ride starts| Locked[Ride locks; no more joins]
```

A creator with fewer than four riders can choose **Start with current group** or **Wait**. Starting locks the ride so no one else can join; fares are split among the people who actually travelled.

## Ride lifecycle

```mermaid
stateDiagram-v2
    [*] --> Open: Create ride
    Open --> Open: Accept or reject requests
    Open --> Locked: Full or creator starts early
    Open --> Cancelled: Cancel ride
    Locked --> InProgress: Ride begins
    InProgress --> AwaitingSettlement: Creator enters actual fare
    AwaitingSettlement --> AwaitingSettlement: Payments are settled
    AwaitingSettlement --> Completed: Creator ends ride
    Completed --> [*]: Add to ride history
```

The creator enters the exact fare paid after the trip. The system calculates everyone's share using the selected equal or distance-based method. The calculation must be deterministic and understandable to participants.

## Fare splitting and payments

For an equal split, a final fare of **₹1,000** shared by four people means **₹250 per person**. Distance-based splitting accounts for each participant's travel distance; its exact formula will be defined during technical design and shown transparently.

SaathRide does **not** hold money in the MVP. Participants pay the creator directly:

- **UPI:** The app opens an appropriate UPI payment flow using the creator's privately stored UPI details.
- **Cash:** The creator can confirm when cash has been received.

The creator's dashboard shows each participant, their share, selected method, and settlement status. UPI app handoff alone does not prove a payment succeeded; the MVP must communicate whether payment is self-reported or confirmed. SaathRide never stores UPI PINs, banking passwords, or card credentials.

## Profiles, sign-in, and privacy

The MVP uses **Google authentication** as its only sign-in method; SMS and email OTP are not used. After Google sign-in, users complete their profile details, which may include a phone number, name, profile photo, UPI ID, and community memberships. A phone number is not considered verified unless a verification step is added.

The product should limit exposure of phone numbers and UPI details. Authentication identity belongs to Google/Supabase Auth; private contact and payment details are protected separately from public profile information.

## Notifications and administration

Notifications cover join requests, decisions, cancellations, ride start, final fare, amounts due, payment updates, and cash confirmation.

The admin panel supports official community management, user management, report investigation, suspension or banning, and platform monitoring. Ratings, reporting, blocking, and stronger verification are important future safety features and should not over-expand the MVP.

## MVP and expansion

The MVP focuses on Google sign-in, community-based ride discovery, ride coordination for up to four people, fare splitting, notifications, and direct settlement. Maps and advanced route matching can come later. The same community model can expand to other educational institutions, workplaces, neighbourhoods, transit routes, and activity groups.

## Technical design

The product overview above describes the idea and intended user experience. The proposed relational model, security boundaries, transactional rules, and scale-up path are documented in **[Database and Architecture Design](docs/DATABASE_DESIGN.md)**.

## Guiding principle

**Help people who already share a community find others going their way, travel together, and split the actual cost fairly—with clear calculations and privacy-conscious payments.**
