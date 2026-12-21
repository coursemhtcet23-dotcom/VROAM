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

`AppText`, `Button` (primary / secondary / destructive / success / tertiary, loading and disabled states), `TextField` (label, helper, error), `Screen` (safe area, gutter, scroll, keyboard avoidance, pinned footer), `AppBar`, `StatusPill` (brand / success / danger), `StateMessage` + `EmptyState` + `ErrorState`, `LoadingState`, `CommunityRow`, `RideCard`, `ListRow`, `Avatar`, `Divider`, `ConfirmationSheet`, and the custom `BottomTabBar` in `src/navigation`.

Components are presentational: they take pre-formatted strings (dates, capacity copy) and contain no data fetching or business rules.

## Navigation (`src/navigation`)

- **Signed out:** `Onboarding` stack (`Splash` → `SignIn`) and `AuthCallback`.
- **Signed in:** `Main` tabs **Home / Rides / Profile** (the Figma bottom navigation has no Chats tab, so none is added) and an internal `ComingSoon` placeholder route.
- The two areas are separate screen groups, so signed-in routes don't exist while signed out, and Android back can't return to onboarding after sign-in. Tab back behaviour returns to Home first.
- Deep links: scheme `vroam` (plus Expo Go's `exp://…/--/` prefix). Paths: `welcome`, `sign-in`, `auth/callback`, `home`, `rides`, `profile`. `vroam://auth/callback` is reserved for the Supabase OAuth redirect; **Task 02** implements the session exchange. In this task the route only explains that sign-in isn't available.
- The app always starts signed out. For layout review only, a development build with `EXPO_PUBLIC_NAV_PREVIEW=signedIn` opens the empty signed-in tabs. It creates no user, token, or data and is ignored in production builds.

## Deviations from Figma (intentional)

| Area                     | Figma                                           | Implementation and reason                                                                                                       |
| ------------------------ | ----------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------- |
| Status bar               | Drawn inside each frame                         | Real OS status bar and safe-area insets                                                                                         |
| Splash                   | Static frame                                    | Auto-advances to sign-in after 1.5 s; native splash uses the same pin on `#352C94`                                              |
| Sign-in                  | Active "Continue with Google", back arrow       | Button disabled with an explanatory note until Task 02; no back arrow because the splash is replaced                            |
| Home greeting / list     | "Good Morning 👋 Dhruvesh", sample communities, bell | "Welcome to VROAM" and an empty state; no sample data. Bell (notifications, Task 10) and "See All" are omitted until they have destinations |
| Profile                  | Avatar photo, name, stats, "•••" menu           | Placeholder avatar and "Your profile"; stats need real data. Menu rows open the Coming Soon placeholder                         |
| Rides tab                | No dedicated frame                              | Title + empty state using the shared state pattern                                                                              |
| Icons                    | Custom vectors                                  | Ionicons outline set (closest available match, tintable, scalable)                                                              |
| Text inputs              | 39 pt tall                                      | Minimum 44 pt for touch-target accessibility                                                                                    |
| Confirmations            | Full-screen confirmation frames                 | `ConfirmationSheet` reuses the same pill/title/copy/actions pattern in a bottom sheet; full-screen confirmations can compose `StateMessage` + `Screen` |
| Ratings (`2:78`)         | Future-scope frame                              | Not implemented (out of MVP)                                                                                                    |

## Visual comparison status

Screens were checked against the Figma node values (sizes, colours, typography, spacing) extracted through the API. No on-device screenshot comparison was done during implementation: the local Android emulator images aren't installed. Compare on a device at a 390-pt-wide viewport plus one smaller and one larger phone.
