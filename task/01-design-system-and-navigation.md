# Task 01 — Design System and Navigation

**Depends on:** Task 00  
**Figma:** [Splash](https://www.figma.com/design/OHLEqr1McsbTUaWoXcofv3/SaathRide-%C2%B7-MVP?node-id=2-2), [Home](https://www.figma.com/design/OHLEqr1McsbTUaWoXcofv3/SaathRide-%C2%B7-MVP?node-id=2-26), [Profile](https://www.figma.com/design/OHLEqr1McsbTUaWoXcofv3/SaathRide-%C2%B7-MVP?node-id=2-82)  
**Deliverable:** Navigation shell and reusable components/tokens; no live feature logic.

## Claude prompt

Inspect the foundation and the referenced Figma frames plus `docs/USER_FLOWS.md`. Implement the mobile visual foundation that other tasks will reuse. Match the design's VROAM identity, purple primary actions, white card surfaces, typography hierarchy, spacing, rounded controls, status colors, and bottom-tab layout. Do not infer small visual details that are not available; follow frame screenshots and use accessible system-safe defaults.

Define typed design tokens (color, spacing, radius, typography, elevation) and reusable components such as primary/secondary/destructive buttons, text input, screen container, loading indicator, empty/error state, community row, ride card, status pill, confirmation sheet/dialog, and safe-area-aware bottom tab bar. Avoid one-off duplicated styles. Ensure tap targets, labels, contrast, keyboard behavior, and dynamic text are usable.

Build typed route/navigation structure for unauthenticated onboarding and authenticated tabs (Home, Rides, Chats only if current navigation explicitly requires this tab, Profile). Do not implement chat functionality. Add placeholder screens for future tasks with clear navigation and no fake backend content. Keep Ratings explicitly out of MVP. Use VROAM as the UI brand even though the Figma filename retains the old title.

## Acceptance criteria

- Shared tokens/components are typed and reusable, not duplicated per screen.
- Navigation distinguishes onboarding from signed-in areas and supports deep links needed by Supabase OAuth callback without handling auth in this task.
- Safe areas, Android back behavior, keyboard and scroll behavior, accessibility labels, and loading/error patterns are established.
- No real data, fake successful sign-in, feature workflow, or credentials are present.
- At least a small component test verifies a shared control's accessibility/behavior and navigation renders the placeholder routes.

## Verification

Run format, lint, typecheck, tests, and Expo launch. Compare screenshots against the referenced Figma frames on a consistent device viewport; document notable deviations rather than silently ignoring them.
