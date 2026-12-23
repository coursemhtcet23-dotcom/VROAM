# Map locations (VROAM-17)

Riders can pin ride places on a map instead of only typing them. This page covers what is stored, who can see it, the address search and its limits, owner and operator steps, privacy drafts and real-device testing.

Jira: [VROAM-17](https://coursemhtcet23.atlassian.net/browse/VROAM-17) · Decision log [#21](DECISION_LOG.md) · Changelog [`016-map-locations.sql`](../liquibase/changelog/016-map-locations.sql)

## What it does

| Where                               | What the user can do                                                                                            |
| ----------------------------------- | --------------------------------------------------------------------------------------------------------------- |
| Create ride → Ride details: From/To | Type a name as before, or tap **Choose on map**. Typing a different name afterwards drops that pin.             |
| Ride details: request a seat        | Same for **Your pickup area** and **Your drop-off**. The pre-filled ride route stays text-only unless pinned. |
| Create ride → Review                | A small map shows the pinned start and end.                                                                     |
| Ride details                        | A small map shows the pins the database lets this person see (below). Nothing is shown when there are no pins. |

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

Enforced in the database, not only in the app:

| Data                                   | Who can read it                                                                   | How                                                                                     |
| -------------------------------------- | --------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------- |
| A ride's start and end pins            | The creator, and riders with an **active** seat                                   | `get_ride_locations`; the `rides` table itself is readable only by its creator           |
| A requester's pickup and drop-off pins | That requester and the ride creator                                               | `ride_requests` row policies (own row; creator's rides); `get_ride_locations` (own only) |
| A rider's seat pins                    | That rider (their own `ride_members` row), and the creator through the request    | `ride_members` own-row policy                                                            |
| Everyone else                          | Nothing: other members, pending requesters (for the ride's pins), unrelated users, signed-out callers | Feeds, `get_ride`, `list_ride_members`, `list_ride_requests` return labels only |

A rider who **leaves or is removed** loses access to the ride's pins at once (their own pickup stays visible to them).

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

## Privacy policy and Data safety (draft changes for review)

Not published. The live policy is `site/privacy/index.html`; [PRIVACY_POLICY.md](PRIVACY_POLICY.md) is superseded. Review the wording, then publish both the policy and the Play Console answers together with the release that ships maps.

**Replace** "We do not collect your device location… VROAM has no maps." with:

> **Locations you choose.** When you create a ride or request a seat, you can pin places on a map. VROAM saves the place name and the pin's coordinates you confirm. The ride list shows place names only. A ride's exact pins are shown only to its creator and accepted riders; your exact pickup and drop-off are shown only to you and the ride's creator.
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

Geoapify, OpenFreeMap, Supabase and Google act as service providers, so this is not "sharing" under Play's definitions; data is encrypted in transit. Also remove "No location … are collected" from the RELEASE.md footnote when these answers are submitted.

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

## Known limitations

- Untested on real devices so far; MapLibre's compatibility with Expo SDK 58 / React Native 0.88 meets the documented requirements (RN ≥ 0.80, New Architecture), but the EAS build is the real proof.
- The creator sees requesters' pickup pins only as data (request rows), not on a map yet.
- Search is limited to India and English names; quality depends on Geoapify's OpenStreetMap data.
- Tiles come from OpenFreeMap's public instance, which has no SLA; `EXPO_PUBLIC_MAP_STYLE_URL` allows switching.
- Popular places can be changed only with operator SQL.
