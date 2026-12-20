# SaathRide

**Find people going your way. Share the ride, split the fare fairly.**

SaathRide is a community-based ride-sharing and cost-splitting platform. It helps people who are travelling in the same general direction find one another, coordinate a shared cab, and settle each person's share transparently.

The first community will be NMIMS students. The product is designed to expand later to other colleges, universities, companies, residential areas, railway routes, and activity-based groups.

> **Currency for this concept:** All examples use Indian rupees (INR, ₹).

## The idea

Imagine an NMIMS student travelling from Borivali to Andheri. They book an Uber, Rapido, or another cab alone and pay around **₹800**. At the same time, two or three other NMIMS students may be taking separate cabs in the same direction. They do not know about one another, so everyone pays separately.

SaathRide answers one simple question:

> **“I am going somewhere—who else is going my way?”**

A rider creates a ride and shares it with one or more communities they belong to. Other eligible members can discover it and request to join. The ride creator coordinates the group, pays the driver the full fare, enters the actual fare after the trip, and the app calculates transparent shares for everyone.

## Communities

Communities are official groups created and managed by the platform admin. Users choose which communities to join, and one user can belong to multiple communities at once.

Examples include:

- **Institutions:** NMIMS, SPJIMR, and other colleges or universities
- **Workplaces:** companies and offices
- **Neighbourhoods:** Borivali, Bandra, and other residential areas
- **Routes:** railway routes such as the Western Line
- **Activities:** people looking for a tennis partner, turf partner, bowling group, and more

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

When a user wants to travel, they tap **Create Ride** and enter:

- Starting point and destination
- Maximum group size, up to **4 people total, including the creator**
- Fare split preference: **Equal Split** or **Distance-Based Split**
- One or more communities that should be able to see the ride

For the MVP, ride discovery is community-based. Sophisticated route matching and maps are not required yet.

Other members of the selected communities can view the ride and submit a request to join. A requester enters their own starting point and destination—for example, Akanksha travelling from Malad to Andheri. The creator can **accept** or **reject** each request, and can later **remove** an accepted participant.

A participant can cancel after joining. Their seat then becomes available again to another eligible person.

```mermaid
flowchart TD
    Create[Creator creates ride] --> Share[Select communities]
    Share --> Discover[Members discover ride]
    Discover --> Request[Member requests to join with their route]
    Request --> Decision{Creator decides}
    Decision -->|Reject| Rejected[Request rejected]
    Decision -->|Accept| Joined[Participant joins]
    Joined -->|Participant cancels| SeatOpen[Seat becomes available]
    Joined -->|Creator removes participant| SeatOpen
    SeatOpen --> Discover
    Joined -->|Ride starts| Locked[Ride locks; no more joins]
```

## Ride size and starting early

A ride can have at most **4 people total**, counting its creator. For example, if the creator accepts Akanksha and Mihir, the ride has **3 of 4 seats filled**.

The creator should not have to wait indefinitely for the last seat. When the group is below capacity, the creator can choose to:

- **Start with the current group**, which locks the ride so nobody else can join; or
- **Wait** for more eligible participants, until the group reaches capacity or the creator chooses to start

If the creator starts with three people, the fare is shared between those actual three participants—not four.

## Ride lifecycle

The complete ride lifecycle is:

```mermaid
stateDiagram-v2
    [*] --> Open: Creator creates ride
    Open --> Open: Requests accepted / rejected
    Open --> Open: Participant cancels; seat reopens
    Open --> Locked: Group reaches 4, or creator starts early
    Locked --> InProgress: Ride begins
    InProgress --> FareEntered: Creator enters actual fare paid
    FareEntered --> Settling: App calculates each share
    Settling --> Settling: Participants pay by UPI or cash
    Settling --> Completed: Creator ends ride
    Completed --> [*]: Ride appears in participant histories
```

In plain terms: **create ride → choose communities → discover → request to join → accept or reject → cancel or fill seats → start and lock → enter final fare → calculate shares → settle payments → end ride → save to history**.

## Fare splitting

The creator pays the cab driver the full fare during the ride. Once the ride is finished, the creator enters the **exact amount actually paid**, since the estimated fare may differ from the final fare.

The ride supports two split options:

### Equal Split

The actual fare is divided equally between the people who took the ride. For example, if the final fare is **₹1,000** and four people travelled, each person's share is **₹250**.

### Distance-Based Split

People may travel different distances, so they may owe different amounts. For example:

- The creator travels from Borivali to Andheri.
- Akanksha joins from Malad and travels to Andheri.
- Mihir travels only from Malad to Goregaon.

The system uses each participant's travel distance to calculate a fair share of the final fare. The exact mathematical formula will be defined during technical design. It must be deterministic and transparent: participants should be able to see how their amount was calculated rather than blindly trusting a number.

## Payments: UPI or cash

SaathRide does **not** hold money in the MVP. Payments go directly from a participant to the ride creator.

- **UPI:** A participant sees the amount they owe and a **Pay via UPI** option. The app uses the creator's UPI details stored privately in their account to initiate the appropriate UPI payment flow. The participant should not need to ask the creator for their phone number or UPI ID.
- **Cash:** A participant can choose cash and give the creator the amount in person. The creator sees a prompt such as **“Did you receive Mihir's cash?”** and can mark **Cash Received**.

The creator gets a payment dashboard showing each participant, their calculated amount, payment method, and receipt status. For example:

| Participant | Amount | Method | Status |
| --- | ---: | --- | --- |
| Akanksha | ₹250 | UPI | Paid |
| Mihir | ₹300 | Cash | Received |
| Rahul | ₹200 | UPI | Pending |

Once payments are handled, the creator can tap **End Ride**. The ride is then completed and appears in everyone's ride history.

## Profiles, sign-in, and privacy

The MVP will use **Google authentication** as the only sign-in method. There will be no SMS OTP or email OTP service in the MVP, keeping authentication simple and avoiding OTP delivery costs.

After a user successfully signs in with Google, they complete a profile-details step. This can collect:

- Phone number
- Name, when it needs updating or is not available from Google
- Profile picture
- UPI ID
- Relevant community memberships

Google supplies the account email and basic identity details. The phone number is collected in the profile after authentication, not used as the sign-in mechanism.

Each user profile includes:

- Name
- Email address from Google
- Profile picture
- Phone number
- UPI ID, stored privately
- Communities they have joined
- Ride history

Privacy is important: riders should not have to reveal their phone numbers or UPI IDs to one another just to complete a ride. The platform must **never store UPI PINs, banking passwords, or card credentials**.

## Notifications

Users receive notifications for important ride and payment events, including:

- A request to join a ride
- A join request being accepted or rejected
- A participant cancelling
- A ride starting
- The final fare being entered
- An amount becoming due
- Payment status changing
- Cash being marked as received

## Admin panel and safety roadmap

The platform admin needs an admin panel to:

- Create and manage official communities
- Manage users
- Investigate reports
- Suspend or ban users
- Monitor the platform

Ratings, reporting, blocking, and stronger verification are important future needs because people are travelling with others. They are part of the longer-term safety direction, but should not make the MVP unnecessarily large.

## MVP scope and later expansion

The MVP uses Google authentication, community-based ride discovery, joining coordination, rides of up to four people, fare splitting, and direct settlement between participants. It does **not** require SMS or email OTP services, sophisticated route matching, or maps at the start; these can be added later.

The same community model can grow beyond NMIMS to other colleges such as SPJIMR, universities, companies, residential areas such as Borivali and Bandra, railway routes such as the Western Line, and activity-based groups such as tennis, turf, or bowling partners.

## Guiding principle

**Help people who already share a community find others going their way, travel together, and split the actual cost fairly—with clear calculations and privacy-conscious payments.**
