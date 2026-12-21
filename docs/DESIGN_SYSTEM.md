# VROAM Design System and Navigation Shell

Task 01 (Jira VROAM-3). Values come from the Figma file via the Figma REST API (frames Splash `2:2`, Sign in `2:6`, Home `2:26`, Rides feed `2:30`, Profile `2:82`, and the shared state frames such as `14:13`, `14:17`, `14:53`, `2:38`, `2:50`).

## Reference viewport and responsiveness

Figma frames are **390 × 710** (Profile is 390 × 650). That size is the visual reference, not a fixed layout: components use absolute token sizes and flex layout, scroll when content is taller than the screen, and respect safe areas and the keyboard. Nothing scales the whole UI by a screen ratio.

## Tokens (`src/theme/tokens.ts`)

| Group      | Key values                                                                                                                                                                                                      |
| ---------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Colour     | primary `#3213AE`, primarySoft `#F2EEFC`, text `#161429` / `#655F77`, border `#E8E3EE`, surfaceMuted `#F8F7FB`, inputFill `#F5F3F8`, success `#197848` / `#EDF8F0`, danger `#8F3426` / `#FCEFEA`, attention `#CF651D` |
| Splash     | vertical gradient `#32268F → #3B3397 (53%) → #352C94`                                                                                                                                                             |
| Type       | Inter 400/500/600/700; roles such as `title` 24/31 bold, `greeting` 22/28 bold, `section` 16/20 bold, `label` 14/18 semibold, `body` 14/18, `subtitle` 13/16 medium, `caption` 12/15, `micro` 11/14             |
| Spacing    | screen gutter 22; common gaps 3, 4, 6, 8, 10, 12, 15, 19, 24                                                                                                                                                    |
| Radius     | 8 (inputs, chips, pills), 10 (search, callouts), 12 (buttons, cards), 22 (sheet)                                                                                                                                |
| Elevation  | flat surfaces; a shadow is used only for the bottom sheet                                                                                                                                                       |
| Sizes      | button height 50, min touch target 44, tab icon 22, community avatar 48, profile avatar 76                                                                                                                      |

Colour pairs used for text are checked against WCAG AA (4.5:1) in `src/theme/__tests__/contrast.test.ts`.

## Components (`src/components`)

`AppText`, `Button` (primary / secondary / destructive / success / tertiary, loading and disabled states), `TextField` (label, helper, error), `Screen` (safe area, gutter, scroll, keyboard avoidance, pinned footer), `AppBar`, `StatusPill` (brand / success / danger), `StateMessage` + `EmptyState` + `ErrorState`, `LoadingState`, `CommunityRow`, `CommunitySelectRow` (34 pt crest, access copy, checkbox or membership pill), `Checkbox`, `ChoiceChip`/`ChoiceChipGroup` (single-choice chips, 36 pt with 44 pt hit area), `SummaryCard` (label/value rows), `PickerField` (input-styled picker button), `SearchField` (filled search box with clear button, 2:30), `RideCard` (optional detail line for split/type/audience), `RequestCard` (requester, route, outlined Accept/Reject), `ListRow`, `Avatar`, `Divider`, `ConfirmationSheet`, and the custom `BottomTabBar` in `src/navigation`.

Components are presentational: they take pre-formatted strings (dates, capacity copy) and contain no data fetching or business rules.

## Navigation (`src/navigation`)

- **Loading:** brand splash while the session restores. **Signed out:** `Onboarding` stack (`SignIn` → `SignInFailed`) and `AuthCallback`. **Setup:** `ProfileSetup` → `PaymentSetup` → `CommunitySelection` → `SetupComplete`.
- **Signed in:** `Main` tabs **Home / Rides / Profile** (the Figma bottom navigation has no Chats tab, so none is added), a `Communities` route (join/request/leave, opened from Home “See All” and Profile “My Communities”), the `CreateRide` stack (`Audience` → `Details` → `Review`, from Home “Create Ride”), `RidePosted` (replaces the create stack after a confirmed post, so back can’t return to review), `CommunityRides` (a community’s ride feed, from an active community on Home), `RideDetail` (one ride, from the feed or a deep link), `JoinRequest` (the user’s request outcome), `WithdrawRequest` (confirmation), `RideRequests` (creator inbox, from ride details or “Manage join requests” after posting) and an internal `ComingSoon` placeholder route.
- The two areas are separate screen groups, so signed-in routes don't exist while signed out, and Android back can't return to onboarding after sign-in. Tab back behaviour returns to Home first.
- Deep links: scheme `vroam` (plus Expo Go's `exp://…/--/` prefix). Paths: `sign-in`, `auth/callback`, `home`, `rides`, `profile`, `ride/:rideId`. `vroam://auth/callback?code=…` is the Supabase OAuth redirect; the `AuthCallback` route exchanges the code (Task 02).
- Since Task 02 the area is chosen from the real Supabase session and onboarding state: loading (splash) → signed out (sign-in) → profile setup → main tabs. See [AUTH_SETUP.md](AUTH_SETUP.md).

## Deviations from Figma (intentional)

| Area                     | Figma                                           | Implementation and reason                                                                                                       |
| ------------------------ | ----------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------- |
| Status bar               | Drawn inside each frame                         | Real OS status bar and safe-area insets                                                                                         |
| Sign-in                  | Back arrow                                      | No back arrow: sign-in is the first signed-out screen                                                                           |
| Splash                   | Static frame                                    | Shown while the stored session restores (with a spinner), not on a timer                                                        |
| UPI setup (2:14)         | "Verify" button and "UPI ID Verified" banner    | Omitted: only a format check exists, so nothing may claim verification. Adds "Skip for now" because UPI is optional             |
| Profile setup (2:10)     | Camera icon on photo                            | Photo comes from Google; changing it isn’t in scope. Adds "Use a different Google account" (sign out)                           |
| Communities (2:18)       | Community list with checkboxes                  | Rows come from the database. Joined/pending/not approved/removed rows show a status pill instead of a checkbox; a joined row opens a leave confirmation. Adds a type/description line, loading/empty/error states, “Show more communities” paging, and a result panel. Crests use the community logo or initials (no bundled sample crests) |
| Profile (2:82)           | Stats, "•••" menu                               | Email shown under name; Sign out button with confirmation sheet. Stats need ride history (later tasks)                          |
| Home greeting / list     | "Good Morning 👋 Dhruvesh", sample communities, bell | Real greeting; "My Communities" lists the user’s active communities (exact member counts) and pending requests, with loading/empty/error states. An active community row opens its ride feed; pending rows aren’t tappable. Bell (notifications, Task 10) omitted |
| Profile                  | Avatar photo, name, stats, "•••" menu           | Placeholder avatar and "Your profile"; stats need real data. Menu rows open the Coming Soon placeholder                         |
| Create ride steps (2:34, 2:38) | Left-aligned step label and title, no back arrow | Compact app bar with back ("Step 1 of 3 · Audience", "Step 2 of 3 · Ride details") so every step can be left; step 1 keeps the "Who should see this ride?" heading. Only active memberships are listed; a note explains pending ones |
| Ride details (2:38)      | Route shown as filled rows, departure prefilled, Distance Based selected | Text fields for From/To (no maps), departure picked with the native picker (empty until chosen), Equal split selected and Distance Based disabled with an explanation, added optional "Note for riders" field. Chips are 36 pt (Figma 31 pt) for touch targets |
| Review & post (14:21)    | Summary rows without meeting point              | Adds a Meeting point row (and Note when present); shows a danger panel if posting fails |
| Posted (14:25)           | "Ride #R3482"                                    | Reference is derived from the ride id; summary is read back from the database and adds the meeting point. "Manage join requests" opens the creator inbox |
| Rides feed (2:30)        | Community header with bell and Rides/Members/Announcements tabs, host rating, search + filter icon | Header keeps back, crest, name and exact member count; bell and Members/Announcements tabs omitted (no data or task yet; decision log #10). Rides are grouped under day headings; each card adds a "Equal split · Cab · audience" line, "· Your ride" on the viewer’s own rides, and orange accent when ≤1 seat is left. The filter icon opens inline chips (departure day, ride type, seats needed). Pull to refresh; a failed refresh keeps the rides and shows a "Couldn’t refresh" panel; more rides load on scroll |
| No results (14:17)       | "Rides · NMIMS" app bar, "Your search" route + departure "Today, after 9:30 AM" | Shown inside the feed under the search box. "Your search" lists the route search and departure day (plus type/seats when set); there is no time-of-day filter. "Clear filters" resets everything; "Change search" opens the filters and focuses search |
| Ride details (14:29)     | “Your pickup area: Kandivali West · Edit” row | Pickup and drop-off are text fields (prefilled with the ride’s route) under the summary card instead of an inline Edit link. Rows: community, fare split, note/meeting point when visible, your seat. Creator sees “Manage join requests”; non-joinable rides show the reason |
| Request states (14:33, 14:37, 14:41, 14:45, 14:49, 14:73) | As designed | Copy and layout follow the frames; the accepted screen (14:41) omits “Leave ride” (Task 07) and says only that phone and email aren’t shown; outcomes are always re-read from the database |
| Creator requests inbox   | Requests/Members tabs, “View All Requests”, “•••” menu | One list: “Requests (n)” with outlined Accept/Reject cards and an “Earlier requests” section with status pills; Members tab and menu belong to Task 07. A refused acceptance (full, withdrawn, ineligible) shows a danger panel and the list is re-read |
| Rides tab                | No dedicated frame                              | Title + empty state using the shared state pattern                                                                              |
| Icons                    | Custom vectors                                  | Ionicons outline set (closest available match, tintable, scalable)                                                              |
| Text inputs              | 39 pt tall                                      | Minimum 44 pt for touch-target accessibility                                                                                    |
| Confirmations            | Full-screen confirmation frames                 | `ConfirmationSheet` reuses the same pill/title/copy/actions pattern in a bottom sheet; full-screen confirmations can compose `StateMessage` + `Screen` |
| Ratings (`2:78`)         | Future-scope frame                              | Not implemented (out of MVP)                                                                                                    |

## Visual comparison status

Screens were checked against the Figma node values (sizes, colours, typography, spacing) extracted through the API. No on-device screenshot comparison was done during implementation: the local Android emulator images aren't installed. Compare on a device at a 390-pt-wide viewport plus one smaller and one larger phone.
