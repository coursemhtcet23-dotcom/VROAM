# Map locations (VROAM-17, VROAM-18)

Riders can pin ride places on a map instead of only typing them. This page covers what is stored, who can see it, the address search and its limits, owner and operator steps, privacy drafts and real-device testing.

Jira: [VROAM-17](https://coursemhtcet23.atlassian.net/browse/VROAM-17), [VROAM-18](https://coursemhtcet23.atlassian.net/browse/VROAM-18) · Decision log [#21](DECISION_LOG.md), [#22](DECISION_LOG.md) · Changelogs [`016-map-locations.sql`](../liquibase/changelog/016-map-locations.sql), [`017-rider-pins.sql`](../liquibase/changelog/017-rider-pins.sql)

## What it does

| Where                               | What the user can do                                                                                            |
| ----------------------------------- | --------------------------------------------------------------------------------------------------------------- |
| Create ride → Ride details: From/To | Type a name as before, or tap **Choose on map**. Typing a different name afterwards drops that pin.             |
| Ride details: request a seat        | Same for **Your pickup area** and **Your drop-off**. The pre-filled ride route stays text-only unless pinned. |
| Create ride → Review                | A small map shows the pinned start and end.                                                                     |
| Ride details                        | A small map shows the pins the database lets this person see (below), with the riders listed under it (VROAM-18). Nothing is drawn without pins. |
| Ride → Manage join requests         | The creator can open a requester's shared pickup or drop-off on a small map (VROAM-18).                          |

The meeting point stays text. Rides and requests with typed places only (including every ride made before VROAM-17) keep working unchanged.

There is **no** route line, travel time, live tracking, route matching or nearby-ride search, and pins **never** feed fares: distance-based split stays disabled ([decision log #5](DECISION_LOG.md)).

## The picker

One full-screen picker is used for all four fields (no Figma frame; it reuses the Ride details tokens and components).

- **Search box.** VROAM's own **popular places** are listed first and need no address search. Typing at least **3 characters** and pausing **450 ms** asks the address provider for up to 5 matches in India, biased to the map's area. Results for an older query are ignored. A query that names a popular place exactly never calls the provider.
- **Map with a fixed centre pin.** The address is looked up only when the user's own pan or zoom stops (camera moves the app makes itself are ignored).
- **Use my current location.** The foreground location permission is asked **only when this is tapped**. If permission is denied, location is off, or no fix is found, a message explains how to carry on with search or the map.
- **Place name.** It is filled from the chosen popular place, search result or pin address, and can always be edited. A name the user typed is kept when they nudge the pin.
- **Use this place** is enabled only after an explicit choice (or when the picker opened with an earlier choice).
- **Failure fallback.** If search or the address lookup fails, is offline, or a limit is reached, the user moves the pin and types a name. The app never invents an address or coordinates. If the map itself can't load, search and current location still work.
- **Credits** under the map: "Powered by Geoapify" (link to geoapify.com) and "OpenFreeMap © OpenMapTiles · © OpenStreetMap contributors" (link to the OSM copyright page). The map's own logo and attribution button are turned off in favour of these text credits.
- **Screen readers.** The map is hidden from accessibility services. Search, current location, the name field and **Use this place** are a complete path without it.

## Stack

| Part              | Choice                                                                                       | Notes                                                                                                        |
| ----------------- | -------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------ |
| Map               | `@maplibre/maplibre-react-native` 11.5.x                                                     | New Architecture only; needs a development or EAS build (not Expo Go). Config plugin in `app.json`.          |
| Tiles             | OpenFreeMap style `https://tiles.openfreemap.org/styles/liberty`                             | No key. `EXPO_PUBLIC_MAP_STYLE_URL` can point to another MapLibre style (public value, not a secret).       |
| Address search    | Geoapify free plan, through the Supabase Edge Function `geo-search`                          | 3,000 credits a day, 5 requests a second; autocomplete and reverse geocoding cost 1 credit each.             |
| Current location  | `expo-location`, foreground only                                                             | `ACCESS_COARSE_LOCATION` and `ACCESS_FINE_LOCATION`; `ACCESS_BACKGROUND_LOCATION` is removed from the manifest. |

The provider sits behind a small `GeoProvider` interface in [`supabase/functions/geo-search/geo.ts`](../supabase/functions/geo-search/geo.ts). Only Geoapify is implemented.

## What is stored

| Table                                       | New columns / rows                                                                           |
| ------------------------------------------- | -------------------------------------------------------------------------------------------- |
| `rides`, `ride_requests`, `ride_members`    | `origin_lat`, `origin_lng`, `destination_lat`, `destination_lng` (`numeric(9,6)`, nullable)   |
| `popular_places`                            | name, optional address, lat/lng, optional community, sort order, active flag                  |
| `geo_usage_user`, `geo_usage_global`        | request counters per window only. **No search text, coordinates or results.**                 |

- Text labels stay required. A coordinate pair must be **complete** (both or neither) and **in range** (latitude −90…90, longitude −180…180). Table checks enforce this, and the new functions reject anything else with error `VRG01`.
- `create_ride_with_locations` and `request_to_join_with_locations` wrap the existing `create_ride` / `request_to_join` (which are unchanged, so older app versions keep working). Pins are saved only on a ride or request the call itself creates; a retry with the same request key returns the first result unchanged.
- An accepted rider's seat takes the coordinates of their accepted request (trigger on `ride_members`). The creator's seat takes the ride's route.
- Search text and coordinates are **never logged** by the app or the Edge Function, and are not stored except as the pins the user confirms.

## Who can see exact coordinates

Enforced in the database, not only in the app (VROAM-18 changed the rule for riders' pins; decision log #22). Everyone always sees their own pins.

| Pin                                          | Creator                                    | Accepted rider (active seat)                    | Pending requester | Anyone else |
| -------------------------------------------- | ------------------------------------------ | ----------------------------------------------- | ----------------- | ----------- |
| The ride's start and end                     | Yes                                        | Yes                                             | No                | No          |
| A pending requester's pickup and drop-off    | Yes\*                                      | No (nor their name)                             | Only their own    | No          |
| An accepted rider's pickup                   | Yes\*                                      | Yes\* (place name always)                        | No                | No          |
| An accepted rider's drop-off                 | Yes\*                                      | **Place name only**, never coordinates          | No                | No          |

\* Only while the ride is `open`, `locked` or `in_progress`, and only for pins set with the sharing notice (`share_notice_shown`). Once the ride is `awaiting_settlement`, `completed` or `cancelled`, other people's coordinates come back empty and only place names remain. A person who **leaves, is removed, withdraws or is declined** disappears from everyone's list at once and stops seeing anyone else's pins.

How it is read:

- `get_ride_locations` (VROAM-17, unchanged): the ride's start and end for the creator and active riders, plus the caller's own pickup and drop-off.
- `list_ride_rider_locations` (VROAM-18): the people the caller may see, with names, place names and only the coordinates in the table above. The creator is never listed (their seat uses the ride's route).
- **Direct table reads:** `ride_requests` is readable only by column, without the four coordinates and the flag (changeset 056; row policies unchanged), so a creator can no longer read old, withdrawn or declined requesters' pins from the table. `ride_members` (own row) and `rides` (creator only) expose nothing beyond the reader's own data. Feeds, `get_ride`, `list_ride_members` and `list_ride_requests` return labels only.

## Riders' pins (VROAM-18)

- **Sharing notice.** In a seat request, each pin row and the picker show who will see it:
  - pickup: “The ride creator can see this. Other riders can see your pickup once you’re accepted.”
  - drop-off: “The ride creator can see this exact spot. Other accepted riders see only the place name.”

  Not shown for a ride's From and To. The app then calls `request_to_join_with_shared_locations` with `p_share_notice_shown = true`; the flag is stored only on the pending request that call creates and copied to the seat on acceptance (a trigger; never taken from an insert).
- **Older app versions** keep calling `request_to_join_with_locations` / `request_to_join`, which still work; their pins have the flag false, so nobody else sees them. Pins saved before changelog 017 are treated the same way.
- **Ride details map.** Start and End are labelled tags; each other person has a number (1, 2…) and the viewer is “You”. A pickup is a round marker with a person icon, a drop-off a square marker with a flag icon, so they differ without colour. Riders at the same pickup share one marker showing both numbers (“1, 2”). The list under the map gives each person's number, name, pickup and drop-off, and “place name only” when there is no shareable pin; each row reads as one sentence to screen readers (the map itself stays hidden from them). Loading, error (with **Try again**) and empty states are shown; nothing is placed from a name.
- **Requests screen.** A pending card has **View pickup on map** / **View drop-off on map** when that pin is shared; each opens a bottom sheet with one pin. The sheet closes if the pin is no longer shared.
- **Owner steps.** Take a backup, apply changelog 017 with the Liquibase workflow (`update`; 4 changesets, 055–058, total 58), then build a new preview APK. Nothing was applied or deployed by Claude.
- **Refreshing.** The list is re-read when the screen gains focus, the app returns to the foreground, the ride's status, seats or the viewer's seat change, and every 60 seconds while the ride is open, locked or in progress. A failed or changed read drops the previous riders; other people's coordinates are kept in memory only, never stored on the phone.
- Pins never appear in push notifications, and there are still no route lines, distances, travel times, pickup order, live location or fare use of pins.

## Address search limits

Every `geo-search` call reserves one request with `reserve_geo_request` (callable by `service_role` only) **before** asking Geoapify:

| Limit                        | Value                     | Response to the app                         |
| ---------------------------- | ------------------------- | ------------------------------------------- |
| Per user, per minute         | 20                        | 429 `user_limit`                            |
| Per user, per UTC day        | 200                       | 429 `user_limit`                            |
| Overall, per second          | 4 (Geoapify allows 5)     | waits 300 ms and retries once, then 503 `busy` |
| Overall, rolling 24 hours    | 2,700 (Geoapify: 3,000)   | 429 `daily_limit`                           |

A reservation counts as one credit even if Geoapify then fails, so the count never undercounts. The rolling 24-hour window keeps any calendar day under 2,700 whatever time zone Geoapify uses for its day. An advisory lock serialises reservations so concurrent calls can't pass a limit (tested on real PostgreSQL). Counter rows older than about two days are deleted as new requests come in.

The function accepts only signed-in users (`withSupabase` in `user` mode; `verify_jwt = true` in `supabase/config.toml`). Signed-out or invalid calls get 401 before any work.

## Account deletion

When an account is deleted ([ACCOUNT_DELETION.md](ACCOUNT_DELETION.md)), a trigger clears:

- the user's pickup and drop-off coordinates on every request and seat;
- the start and end coordinates of the rides they created (deletion is refused while they have an unfinished ride, so these rides are finished; the text labels stay so other riders' history still reads correctly);
- their search counters.

## Owner steps (not done by Claude)

Run these yourself; nothing here was deployed or applied.

1. **Geoapify key.** Create a free account at geoapify.com, create a project and copy its API key. In a terminal, type (don't paste the key anywhere else):
   ```sh
   npx supabase secrets set GEOAPIFY_API_KEY=<your key> --project-ref <project-ref>
   ```
   Optional: in the Geoapify project, restrict the key to the Geocoding API.
2. **Migrations.** Take a backup (see [RELEASE.md](RELEASE.md#8-monitoring-and-backups)), then apply changelog 016 with Liquibase as usual (`update`). It adds 6 changesets (049–054); the total becomes 54.
3. **Deploy the function** (keeps JWT verification on):
   ```sh
   npx supabase functions deploy geo-search --use-api --project-ref <project-ref>
   ```
4. **Build** a new preview APK: `eas build --platform android --profile preview`. MapLibre and expo-location are native modules, so an older build or Expo Go won't have them.
5. Optional: set `EXPO_PUBLIC_MAP_STYLE_URL` (EAS environment variable, plain text) only if you move away from OpenFreeMap.

### Adding or removing a popular place (operator SQL)

Popular places are changed only with SQL by the operator (SQL editor, as the database owner). Read coordinates from openstreetmap.org (`#map=zoom/lat/lng` in the address bar).

```sql
-- Add (shown to every signed-in user; set community_id to limit it to one community's members).
INSERT INTO public.popular_places (name, address, lat, lng, sort_order)
VALUES ('Dadar Station (West)', 'Dadar West, Mumbai', 19.018700, 72.842900, 60);

-- Hide (keeps the row; pins already saved on rides are unaffected).
UPDATE public.popular_places SET active = false WHERE name = 'Dadar Station (West)';
```

The first five places (VJTI Campus, Matunga East, Bandra West (Turner Road), Andheri West, Borivali East) come from changeset 051 with coordinates supplied by the product owner.

## Privacy policy and Data safety (for review)

VROAM-18 applied this wording (updated for riders' pins) to `site/privacy/index.html` and the superseded [PRIVACY_POLICY.md](PRIVACY_POLICY.md). **Merging to `main` publishes `site/` automatically** (Public pages workflow), so review the page in the pull request first and merge it together with the release that ships maps, along with the Play Console answers. The published page is the source of truth; the summary below matches it.

> **Locations you choose.** When you create a ride or request a seat, you can pin places on a map. VROAM saves the place name and the pin's coordinates you confirm. The ride list shows place names only. A ride's exact start and end are shown to its creator and accepted riders. When you ask for a seat, the creator sees your exact pickup and drop-off; once you're accepted, the other accepted riders also see your exact pickup but only the place name of your drop-off. Other people's pins are shown only while the ride is open or under way, and pins set before this was explained in the app aren't shown to anyone else.
>
> **Your current location.** If you tap "Use my current location", the app asks for location permission and reads your position once to move the map. It is not stored unless you confirm that place, and VROAM never tracks your location in the background.
>
> **Address search.** Search text and map positions you look up are sent to Geoapify (a service provider) to find addresses. VROAM does not store your searches. Maps are shown with OpenFreeMap tiles and OpenStreetMap data; the map service receives your device's network requests for map images.
>
> **Deletion.** Deleting your account removes the coordinates of your pickups and drop-offs and of the rides you created; place names stay in other riders' ride history.

**Data safety additions** (Play Console):

| Data type                  | Collected | Shared | Purpose           | Optional | Notes                                                                                   |
| -------------------------- | --------- | ------ | ----------------- | -------- | --------------------------------------------------------------------------------------- |
| Approximate location       | Yes       | No     | App functionality | Yes      | Only when the user taps "Use my current location"; stored only as a place they confirm |
| Precise location           | Yes       | No     | App functionality | Yes      | Same; pins are saved at about 0.1 m precision                                           |

Geoapify, OpenFreeMap, Supabase and Google act as service providers; data is encrypted in transit. Since VROAM-18, pins are also shown to other users on the same ride; confirm against Google's current Data safety guidance whether that changes the "Shared" answer. Also remove "No location … are collected" from the RELEASE.md footnote when these answers are submitted.

## Real-device test steps

Not run yet. Use a preview build made after the owner steps above, on one small phone (≈ 5.5″) and one large phone (≈ 6.7″).

1. **Popular place.** Create ride → Ride details → From → **Choose on map** → tap the search box: popular places appear before typing. Pick VJTI Campus → **Use this place** → From shows "VJTI Campus" and "Pinned on map". In Supabase → Edge Functions → geo-search → Invocations, confirm **no** call was made.
2. **Search.** To → Choose on map → type "Andheri station" slowly and quickly; results appear once after you stop typing; pick one; check that the name and pin are saved. Check search quality for 5–10 local places (the owner skipped the pre-build Geoapify test).
3. **Map move.** Open the picker, drag the map: the address appears when the map stops; the name updates; type your own name, nudge the map: your name stays.
4. **Current location.** Tap **Use my current location**: the permission prompt appears only now. Allow once: the map jumps to you. Repeat after denying in Settings: a message appears and search still works. Turn location off: the "turned off" message appears.
5. **Review and post.** Review shows a small map with Start/End; post; in the SQL editor check `rides.origin_lat/lng` equal the confirmed pin.
6. **Seat request.** As another member, open the ride: no map (not a rider). Pin your pickup, request. As the creator: the request row has your pickup coordinates; as a third member: `select * from ride_requests` shows nothing of it.
7. **Accepted rider.** Accept the request: the rider's Ride details shows Start/End and their pickup. Leave the ride: the ride's pins disappear for them.
8. **Offline and failures.** Airplane mode: the picker says search is offline; move the pin and type a name; post works once back online. Temporarily unset `GEOAPIFY_API_KEY` (or exceed limits in a test project): "Address search isn't working right now" with the same fallback.
9. **Keyboard and small screens.** With the keyboard open on the name field, **Use this place** stays reachable; nothing overlaps on the small phone.
10. **TalkBack.** With TalkBack on, the map is skipped; search → pick a result → **Use this place** works end to end.
11. **Legacy.** Open a ride created before VROAM-17: it shows as before with no map.

## Riders' pins: real-device test steps

Not run yet. Four Android phones (or accounts on separate phones) in one community, on a build with changelog 017 applied: **Creator C**, **Rider A**, **Rider B**, **Requester R**. Use one small and one large phone among them.

1. **Notice.** As A, open C's open ride, tap **Choose pickup on the map**: the pickup notice shows in the picker and under the pin row; the drop-off notice shows for drop-off. Create a ride as C: From/To show **no** notice.
2. **Requests map.** A pins pickup and drop-off and requests. As C: **Manage join requests** shows **View pickup on map** and **View drop-off on map** for A; each opens the sheet with the right spot; Close works.
3. **Creator view.** C accepts A. B requests with **the same pickup as A** and a different drop-off; C accepts B. R requests with pins and stays pending. As C, Ride details: markers numbered 1 (A), 2 (B), 3 (R); A and B share one pickup marker “1, 2”; drop-offs are square flag markers; the list shows R as “Requested”.
4. **Fellow rider view.** As A: own pins marked “You”; B's pickup is shown, B's drop-off says “place name only” and has no marker; R is not listed.
5. **Pending view.** As R: only R's own pins; no list of others; no ride start/end pins.
6. **Full and started.** Make the ride full (seats = 3: C, A, B) and start it: the same pins stay for C and A.
7. **Leave and remove.** On another ride, A leaves: within a minute (or on reopening) A disappears from C's and B's lists, and A no longer sees B. Repeat with C removing B, R withdrawing, and C declining R.
8. **Ride ends.** Finalise the fare (awaiting settlement), then also check a cancelled ride: C and A see place names only for others; their own pins stay.
9. **No pins / one pin.** A rider who typed places only shows text only; a rider with only a pickup pin shows one marker.
10. **Older app.** On a phone with the earlier VROAM-17 build, request with a pin: C sees the request with place names only, and after acceptance other riders see place names only.
11. **Small screen and TalkBack.** Four riders on the small phone: nothing overlaps or is clipped. With TalkBack, each list row reads the number, name and both places, with “shown on the map” or “place name only”.
12. **Offline.** Turn on airplane mode on Ride details: “Riders’ pins didn’t load” appears and the list clears; **Try again** restores it once back online.
13. **Deletion.** After a ride ends, delete A's account: A's pins are gone everywhere (`SELECT origin_lat FROM ride_requests WHERE user_id = …` in the SQL editor returns NULL).

## Known limitations

- Untested on real devices so far; MapLibre's compatibility with Expo SDK 58 / React Native 0.88 meets the documented requirements (RN ≥ 0.80, New Architecture), but the EAS build is the real proof.
- VROAM-18 riders' pins are untested on real devices so far (steps below).
- The riders list refreshes on focus, foreground and every 60 seconds; it isn't pushed live, so a change can take up to a minute to appear (the database hides it at once).
- Search is limited to India and English names; quality depends on Geoapify's OpenStreetMap data.
- Tiles come from OpenFreeMap's public instance, which has no SLA; `EXPO_PUBLIC_MAP_STYLE_URL` allows switching.
- Popular places can be changed only with operator SQL.
