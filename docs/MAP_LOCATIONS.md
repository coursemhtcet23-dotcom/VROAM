# Map locations (VROAM-17, VROAM-18, VROAM-22, VROAM-23)

Ride places are chosen on a map. Since VROAM-23 every new ride and seat request must have its start and end (or pickup and drop-off) confirmed on the map; a typed name alone is not a place. This page covers what is stored, who can see it, the address search and its limits, owner and operator steps, privacy drafts and real-device testing.

Jira: [VROAM-17](https://coursemhtcet23.atlassian.net/browse/VROAM-17), [VROAM-18](https://coursemhtcet23.atlassian.net/browse/VROAM-18), [VROAM-23](https://coursemhtcet23.atlassian.net/browse/VROAM-23) · Decision log [#21](DECISION_LOG.md), [#22](DECISION_LOG.md), [#26](DECISION_LOG.md) · Changelogs [`016-map-locations.sql`](../liquibase/changelog/016-map-locations.sql), [`017-rider-pins.sql`](../liquibase/changelog/017-rider-pins.sql), [`020-require-pins.sql`](../liquibase/changelog/020-require-pins.sql)

## What it does

| Where                               | What the user can do                                                                                            |
| ----------------------------------- | --------------------------------------------------------------------------------------------------------------- |
| Create ride → Ride details: From/To | Tap the field to open the picker and confirm the place. The field then shows the name, **Exact location set** and **Change** (VROAM-23). There is no text box. |
| Ride details: request a seat        | The same for **Your pickup** and **Your drop-off**. Both start empty; the ride's route is shown above them only as a hint ("This ride goes from … to …"). |
| Create ride → Review                | A small map shows the pinned start and end.                                                                     |
| Ride details                        | A small map shows the pins the database lets this person see (below), with the riders listed under it (VROAM-18). Nothing is drawn without pins. |
| Ride → Manage join requests         | The creator can open a requester's shared pickup or drop-off on a small map (VROAM-18).                          |

The meeting point stays an optional text field. Rides and requests saved before VROAM-23 without pins keep working (see [Exact places required](#exact-places-required-vroam-23)).

There is **no** route line, travel time, live tracking, route matching or nearby-ride search, and pins **never** feed fares: distance-based split stays disabled ([decision log #5](DECISION_LOG.md)).

## The picker

One full-screen picker is used for all four fields (no Figma frame; it reuses the Ride details tokens and components).

- **Search box.** VROAM's own **popular places** are listed first and need no address search. Typing at least **3 characters** and pausing **450 ms** asks the address provider for up to 5 matches in India, biased to the map's area. Results for an older query are ignored. A query that names a popular place exactly never calls the provider.
- **Map with a fixed centre pin.** The address is looked up only when the user's own pan or zoom stops (camera moves the app makes itself are ignored).
- **Use my current location.** The foreground location permission is asked **only when this is tapped**. If permission is denied, location is off, or no fix is found, a message explains how to carry on with search or the map.
- **Place name.** It is filled from the chosen popular place, search result or pin address, and can always be edited. A name the user typed is kept when they nudge the pin.
- **Use this place** is enabled only after an explicit choice that put the pin somewhere (or when the picker opened with an earlier choice). Text typed in the search box or the name field never enables it, and the map's starting view is never saved as a choice.
- **Check the pin** (VROAM-23). After an address search result, or after **Use my current location** (with the phone's accuracy, e.g. "off by about 25 m"), the picker asks the user to check the pin is on the exact spot and move the map to adjust it. VROAM's popular places don't show this. Moving the map clears it; the name stays.
- **Almost the same spot** (VROAM-23). When the other place of the pair is set (From while choosing To, the pickup while choosing the drop-off), the picker and the form warn if the two pins are less than 50 m apart in a straight line. It is only a warning: the user can carry on. This straight-line check is never used for routes, distances or fares.
- **Failure fallback.** If search or the address lookup fails, is offline, or a limit is reached, the user moves the pin and types a name. The app never invents an address or coordinates. If the map itself can't load, search and current location still work, and **Try again** reloads the map. If the map, search and current location all fail, one message explains it (check the internet connection) with **Try again** for all three.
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

- Text labels stay required. A coordinate pair must be **complete** (both or neither) and **in range** (latitude −90…90, longitude −180…180). Table checks enforce this, and the functions reject anything else with error `VRG01`.
- Since changelog 020 (VROAM-23) every **new** ride and seat request needs **both** pairs. The columns stay nullable: rows saved earlier may have none, and account deletion clears them.
- `create_ride_with_locations` and `request_to_join_with_locations` wrap the existing `create_ride` / `request_to_join`. Since changelog 020 the plain functions refuse new rows (no pins); see below. Pins are saved only on a ride or request the call itself creates; a retry with the same request key returns the first result unchanged.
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
- `get_ride_cab_locations` (VROAM-22): for the creator only, for booking a cab. It returns nothing the creator can't already see through the two functions above, and fewer coordinates: only accepted riders (no pending requesters), and only pins set with the newer notice (`cab_notice_shown`). See [Booking a cab](#booking-a-cab-vroam-22).
- **Direct table reads:** `ride_requests` is readable only by column, without the four coordinates and the flag (changeset 056; row policies unchanged), so a creator can no longer read old, withdrawn or declined requesters' pins from the table. `ride_members` (own row) and `rides` (creator only) expose nothing beyond the reader's own data. Feeds, `get_ride`, `list_ride_members` and `list_ride_requests` return labels only.

## Riders' pins (VROAM-18)

- **Sharing notice.** In a seat request, each pin row and the picker show who will see it. Since VROAM-22 the wording also says the creator may copy the pin or open it in a cab app:
  - pickup: “The ride creator can see this, and may copy it or open it in a cab app to book the ride. Other riders can see your pickup once you’re accepted.”
  - drop-off: “The ride creator can see this exact spot, and may copy it or open it in a cab app to book the ride. Other accepted riders see only the place name.”

  Not shown for a ride's From and To. The app then calls `request_to_join_with_cab_notice` with `p_share_notice_shown = true` and `p_cab_notice_shown = true` (the VROAM-18 app called `request_to_join_with_shared_locations`, which still works); each flag is stored only on the pending request that call creates and copied to the seat on acceptance (a trigger; never taken from an insert).
- **Older app versions** call `request_to_join_with_locations` / `request_to_join`. Since changelog 020 these work only with both pins (`request_to_join` never has them, so it is refused); pins they send have the flag false, so nobody else sees them. Pins saved before changelog 017 are treated the same way.
- **Ride details map.** Start and End are labelled tags; each other person has a number (1, 2…) and the viewer is “You”. A pickup is a round marker with a person icon, a drop-off a square marker with a flag icon, so they differ without colour. Riders at the same pickup share one marker showing both numbers (“1, 2”). The list under the map gives each person's number, name, pickup and drop-off, and “place name only” when there is no shareable pin; each row reads as one sentence to screen readers (the map itself stays hidden from them). Loading, error (with **Try again**) and empty states are shown; nothing is placed from a name.
- **Requests screen.** A pending card has **View pickup on map** / **View drop-off on map** when that pin is shared; each opens a bottom sheet with one pin. The sheet closes if the pin is no longer shared.
- **Owner steps.** Take a backup, apply changelog 017 with the Liquibase workflow (`update`; 4 changesets, 055–058, total 58), then build a new preview APK. Nothing was applied or deployed by Claude.
- **Refreshing.** The list is re-read when the screen gains focus, the app returns to the foreground, the ride's status, seats or the viewer's seat change, and every 60 seconds while the ride is open, locked or in progress. A failed or changed read drops the previous riders; other people's coordinates are kept in memory only, never stored on the phone.
- Pins never appear in push notifications, and there are still no route lines, distances, travel times, pickup order, live location or fare use of pins.

## Booking a cab (VROAM-22)

Helps the ride's creator book the cab in Uber and copy exact places into any cab app (decision log #25). VROAM doesn't book or pay for the cab, shows no fares or drivers, and never learns whether a cab was booked: the ride is still started in VROAM as before.

- **Where.** A **Book a cab** button on Ride details and in the ride lobby, for the creator only, while the ride is `open`, `locked` or `in_progress`, and only when maps are set up. It opens a bottom sheet. The database checks the same rules again (`get_ride_cab_locations` returns no rows to anyone else or in another status).
- **Fresh every time.** The sheet reads the places each time it opens, with loading, error (offline, or **Try again**) and “not available” states. A rider who left or was removed is gone the next time it opens. Nothing is kept after it closes.
- **What it lists.** The ride's start and end, then every accepted rider (in joining order) with their pickup and drop-off place names. Pending requesters are never listed.
- **Which pins are exact.** The ride's own start and end when the ride has them. A rider's pin only when it was set with the newer notice (above), i.e. both `share_notice_shown` and `cab_notice_shown`. Pins set before this change, or sent by an older app, still show on the creator's map (VROAM-18) but say **No exact pin** here: only their place name can be copied, and they are never sent to a cab app.
- **Open in Uber** (decision log #27; the only Uber button since VROAM-25). One pickup, then stops, the last being the final drop-off, in the **creator's order**. The list starts with the ride's start, then accepted riders' pickups in joining order, then their drop-offs in the same order, then the ride's end; the creator moves places up or down and removes or adds them back (a place added back goes just before the final drop-off). VROAM never suggests or optimises an order and shows no distances, times or routes. Only places with an exact pin the creator may share go into the link; the others are listed ("No exact pin, so not in the link…") for the creator to add in Uber with **Add stop**, using the copy buttons. A place at almost the same spot as the one before (50 m straight line) is pointed out, not removed. At least 2 and at most 8 places (a pickup and up to 7 stops: the largest ride, with the start, 3 riders' pickups and drop-offs and the end, is 8). The sheet asks the creator to check every stop in Uber, says Uber may limit stops or charge for waiting, and to add any missing stop in Uber by hand with the copy buttons. With no stops between the pickup and the final drop-off (no accepted riders with shareable pins, or the creator removed them), Uber gets just the two places in its documented app link form, `uber://?action=setPickup&pickup[latitude]=…&pickup[longitude]=…&pickup[nickname]=<place name>&dropoff[…]` (keys URL-encoded, coordinates to 6 decimals). With stops, the link is `uber://?action=setPickup&pickup=<JSON>&drop[0]=<JSON>&drop[1]=…`, each JSON being `{"latitude":…,"longitude":…,"addressLine1":"<place name>"}` (6 decimals, URL-encoded). Uber documents this form only for its web link, not the app link: it was checked on one Android phone (a pickup and up to 7 stops shown in the order sent, with test links that also had a city line, which VROAM doesn't send), booking with stops was not tried, and Uber could change it without notice. The order is kept only while the sheet is open. If Uber isn't installed or doesn't open, the sheet says so and the creator stays in VROAM. An optional public `EXPO_PUBLIC_UBER_CLIENT_ID` is added to the link when set; no server token or client secret is used. The cab app sits behind a small `CabProvider` interface ([`src/features/cab/cabProvider.ts`](../src/features/cab/cabProvider.ts)); only Uber is implemented. VROAM-25 removed the separate "one pickup and one drop-off" option, where the creator chose a rider's pin as the pickup or drop-off and a place without a pin was sent by name only: every place Uber gets now has an exact pin.
- **Copy exact locations.** Each place has **Copy exact location** (only when it has an exact pin) and **Copy place name**. One place per copy, with nothing else in the copied text: `19.018139, 72.844519` (latitude, comma, space, longitude, 6 decimals) or the place name. Exact locations are marked sensitive on Android (`expo-clipboard`'s `isSensitive`), so the clipboard preview hides them. The sheet shows and announces what was copied (“Alice’s pickup copied”, “Ride start copied”, “Alice’s drop-off name copied”) or that copying failed.
- **What the sheet says.** Start the ride in VROAM too; VROAM doesn't book or pay and can't tell whether a cab was booked; opening Uber shares the chosen places with Uber; check every stop in Uber, which may limit stops or charge for waiting; copy one place at a time and check the pin in the cab app before booking; use copied locations only to book this ride. Uber is named in plain text, with no logo and no claim of partnership.
- **Privacy.** Links and copied text carry only places (coordinates and place names): never names, phone numbers, UPI IDs, notes or ride ids. Links and coordinates are never logged. Copying to the clipboard when the creator taps the button is the only time VROAM puts other people's coordinates anywhere on the phone (an exception to the earlier rule, decision log #25); what happens to the clipboard afterwards is up to the phone and the creator.
- **Checked on an Android phone** (Samsung, Uber app installed, with public places only): the app link with two pins, a pin and a name, names only, and a name with spaces, symbols and Hindi letters all opened Uber with the right pickup and drop-off; pasting `lat, lng` into Uber's pickup, drop-off and stop fields found the spot (Uber then offers the nearest named place). Ola is set aside: its link needs a partner token VROAM doesn't have.

## Exact places required (VROAM-23)

Every new ride and seat request must have both places confirmed on the map (decision log #26). The app checks first; the database refuses anything else, including direct calls.

**In the app**

- From, To, Your pickup and Your drop-off are place fields that open the picker (above). **Next: Review & post** and **Request to join** do nothing until both places are set, and say which one is missing ("Choose where the ride starts on the map.", "Choose your drop-off on the map."). The rest of the form is kept.
- A requester's fields start empty. The ride's route is a hint only, the picker never starts on the ride's pins, and a pending requester never receives them (the database rules above are unchanged).
- The app always calls `create_ride_with_locations` and `request_to_join_with_cab_notice` with both pins. If the database still refuses (`VRG01`), the seat request form clears both places and asks for them again.

**In the database** ([`020-require-pins.sql`](../liquibase/changelog/020-require-pins.sql), changesets 069–072)

| Changeset | What it does |
| --------- | ------------ |
| 069 | `create_ride_with_locations` refuses a missing or partial pin with `VRG01` ("Please update VROAM: …"), then hands the pins to the ride's insert for this transaction only. |
| 070 | The same for `request_to_join_with_locations`, which the VROAM-18 and VROAM-22 request functions call. |
| 071 | A check on inserting into `rides` and `ride_requests` refuses any new row without two complete, in-range pairs (`VRG01`). This closes `create_ride`, `request_to_join` and any other way in, including the operator's own SQL. It runs on insert only, so existing rows can still be updated and account deletion can clear pins. |
| 072 | Account deletion cancels a pending request and clears its pins in one update. Before, a second update deadlocked with the creator accepting that request at the same moment (found by the real-PostgreSQL race test once every request had pins). |

A refused call is rolled back whole, so nothing is partly saved. A retry with the same request key, or a new request while one is pending, returns the first result before anything is inserted, so it still works (and never adds or changes pins).

**Older app versions** (none of them shows the database's own text, so "Please update VROAM" reaches only logs and the raw error):

| App version | Creating a ride or requesting a seat after 020 |
| ----------- | ---------------------------------------------- |
| Before VROAM-17 (no maps) | Always refused. The app shows "Something went wrong. Please try again." Nothing is saved. |
| VROAM-17 to VROAM-22 | With both places pinned: works as before. With a typed-only place or one pin: refused; the app shows "A map pin was invalid. Choose the place on the map again, or remove the pin." ("remove the pin" no longer helps). Nothing is saved. |
| VROAM-23 (this build) | Can't send without both pins; a refusal shows "A place isn’t pinned on the map. Choose both places on the map, then try again." |

**Existing data.** Rides, requests and seats saved before 020 without pins still open, can be accepted, started, settled and completed, and show place names only. No coordinates are ever made from a place name. A new request to an old ride still needs the rider's own two pins. On such a ride, **Book a cab** has exact places only for what was pinned.

**Release order.** Give testers the new build first, then apply changelog 020 (see [RELEASE.md](RELEASE.md)). The new build works on a database without 020, because it already sends both pins.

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

Since changelog 020, cancelling the user's pending requests clears their pins in the same update (changeset 072), so deletion can't deadlock with the creator accepting one of them.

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

### Exact places required (VROAM-23): draft changes for review

**Not applied** to `site/privacy/index.html` or [PRIVACY_POLICY.md](PRIVACY_POLICY.md) (`site/` publishes when merged to `main`). Apply with the release that ships changelog 020. In **Locations you choose**, replace the first two sentences:

> ~~When you create a ride or request a seat, you can pin places on a map.~~ → When you create a ride or request a seat, you choose its places on a map; a ride or request can't be sent without them. VROAM saves the place name and the pin's coordinates you confirm.

Nothing else changes: who sees pins, current location, address search and deletion are the same. **Data safety:** no change (location was already collected when the user confirms a place; it is still never collected in the background). Location stays required for using rides, but not the location **permission**: places can always be chosen by search or by moving the map.

### Booking a cab (VROAM-22): draft changes for review

**Not applied** to `site/privacy/index.html` or [PRIVACY_POLICY.md](PRIVACY_POLICY.md): `site/` publishes when merged to `main`, so the owner applies these with the release that ships changelog 019.

Add a section right after **Locations you choose** (the existing text stays as it is):

> **Booking the cab.** To book the cab for a ride, its creator can open Uber from VROAM with a pickup, any stops in an order the creator chooses and the final drop-off, or copy one place at a time to paste into any cab app. If you're an accepted rider and set your pins after the app said so, these can include your exact pickup or drop-off. Opening Uber sends the chosen places (coordinates and place names, never your name or contact details) to Uber, which handles them under its own privacy policy. A copied place stays on the creator's phone clipboard until it is replaced; VROAM asks creators to use it only to book that ride. VROAM doesn't book or pay for the cab and doesn't learn whether one was booked. Pins set before this was explained in the app are never copied or sent to a cab app; only their place names can be copied.

**Data safety** (Play Console): no new data type is collected. For **Location → Precise location** (and Approximate), check against Google's current guidance whether a user-initiated hand-off to Uber chosen by the creator counts as **Shared**; Google's definition excludes transfers the user initiates where they reasonably expect the data to be shared, which is the intended reading here, but the owner decides the answer.

## Real-device test steps

Not run yet. Use a preview build made after the owner steps above, on one small phone (≈ 5.5″) and one large phone (≈ 6.7″).

1. **Popular place.** Create ride → Ride details → tap From → tap the search box: popular places appear before typing. Pick VJTI Campus → **Use this place** → From shows "VJTI Campus" and "Exact location set". In Supabase → Edge Functions → geo-search → Invocations, confirm **no** call was made.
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

(Since VROAM-23 a place can't be typed without the map; see the VROAM-23 steps below.)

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

## Booking a cab: real-device test steps

Not run yet on the finished feature (only the Uber link and pasting were checked by hand, above). On a build with changelog 019 applied, with **Creator C**, **Rider A** (new build), **Rider B** (VROAM-18 build, or a pin set before 019), **Requester R**, on one small phone (≈ 5.5″) and one large phone; Uber installed on C's phone. Use public places, not anyone's home.

1. **Notice.** As A, open C's ride and tap **Choose pickup on the map**: the pickup notice mentions copying and cab apps, in the picker and under the pin row; the same for drop-off.
2. **Who sees the button.** A pins pickup and drop-off and requests; C accepts. B requests with pins from the older build (or use a request from before 019); C accepts. R requests and stays pending. Only C sees **Book a cab**, on Ride details and in the lobby; A, B, R and another member don't.
3. **The list.** As C, open the sheet: Ride (start, end), A (pickup and drop-off with **Copy exact location**), B (**No exact pin** on both, **Copy place name** only). R is not listed. B's pins still show on C's ride map.
4. **Copy.** Tap A's pickup **Copy exact location**: “A's pickup copied” shows, and TalkBack announces it. Paste in Uber's pickup: the same spot as A's pin on the VROAM map. Repeat for A's drop-off (paste into drop-off) and for B's place name. Android's clipboard preview hides the copied coordinates.
5. **Open in Uber (no stops).** On a ride with no accepted riders, or after removing every stop in between: **Open in Uber** opens Uber with just the ride's start and end, at the same spots as the VROAM map. There is only one **Open in Uber** button (VROAM-25).
6. **No Uber / no internet.** Uninstall or disable Uber: **Open in Uber** shows “Couldn't open Uber” and stays in VROAM. Turn on airplane mode and reopen the sheet: “No internet” with **Try again**, which works once back online.
7. **Leave and remove.** A leaves (or C removes A); reopen the sheet: A is gone.
8. **Status.** Lock the ride (all seats filled), then start it: the button stays. Enter the fare (awaiting settlement) or cancel a ride: the button is gone.
9. **Small screen, large text, TalkBack.** With four riders on the small phone and the largest font size, everything scrolls and nothing is clipped; TalkBack reads each place as “A's pickup: <place>. Exact pin.” and each button with its hint.

**Open in Uber with stops (decision log #27).** Not run yet. Same setup, with three accepted riders who set pins on the new build where possible:

1. **Default order.** Open the sheet: the list reads Pickup (ride start), Stop 1… (riders' pickups in joining order, then their drop-offs), Final drop-off (ride end). B's places are listed under "No exact pin, so not in the link".
2. **Open.** Tap **Open in Uber**: Uber shows the pickup, every stop in the same order and the final drop-off, at the same spots as the VROAM map (zoom in on each). This is the first check of VROAM's own link, which has no city line: if Uber drops the stops or misplaces them, note it, remove the stops in between to open Uber with just the pickup and drop-off, and add the stops in Uber by hand.
3. **Order.** Move a stop up and down, remove one and add it back; open again: Uber follows the new order. TalkBack announces each move ("A's pickup is now stop 2").
4. **Booking limit (optional, may cost a cancellation fee).** Press **Choose** in Uber with all stops and note whether Uber accepts them; then cancel.
5. **Fallbacks.** With Uber uninstalled: "Couldn't open Uber". Remove places until one is left: the button is disabled with "Keep at least two places".
6. **Small phone, largest text.** The list with eight places scrolls; the up, down and remove buttons stay at least 44 dp and aren't clipped.

## Exact places required: real-device test steps

Not run. On the new build, before and after applying changelog 020, on one small phone (≈ 5.5″) and one large phone (≈ 6.7″). Use public places only.

1. **Each method, all four fields.** From, To, Your pickup and Your drop-off: set one with a popular place, one with a search result, one with **Use my current location** and one by moving the map. Each field shows the name and **Exact location set**. After a search result or current location the picker asks to check the pin.
2. **Typed text only.** In the picker, type in the search box and in the name field without choosing anything: **Use this place** stays disabled.
3. **Missing places.** Tap **Next: Review & post** with no places, then with only From: each missing place is named and the departure, seats and meeting point stay filled. The same for **Request to join**.
4. **Change.** Change To after confirming it: the new name and pin replace the old; review shows the new End. Edit a place's name in the picker after moving the pin: the pin stays where it was.
5. **Same spot.** Choose almost the same spot for both places: the warning shows in the picker and the form; posting still works.
6. **Saved pins.** Post a ride and send a request; in the SQL editor, `rides` and `ride_requests` coordinates equal the confirmed pins, start/pickup in `origin_*` and end/drop-off in `destination_*`.
7. **Failures.** Deny location permission; search for nonsense (no results); airplane mode (search offline, map may fail: **Try again**); all three failing at once shows one message with **Try again**.
8. **Retry and double taps.** Turn on airplane mode, tap **Post ride**, turn it off, tap again: one ride. Double-tap **Request to join**: one request.
9. **Book a cab.** On a new ride with two accepted riders on the new build, the creator's **Book a cab** sheet has exact pins for the ride and both riders.
10. **Older build.** With 020 applied, on a VROAM-22 build: posting with a typed-only place fails with nothing saved; with both pinned it works.
11. **Old rides.** A ride made before 020 without pins opens, accepts a new request (with the new rider's pins), starts, settles and completes, with names only.
12. **Keyboard, large text, TalkBack.** With the largest font size, the place fields wrap without clipping; with the keyboard open on the picker's name field, **Use this place** stays reachable; with TalkBack, search → pick a result → **Use this place** sets the field, which reads "From: <name>, exact location set".
13. **Deletion.** Delete an account that has a pending request: the request is cancelled and its coordinates are NULL.

## Known limitations

- VROAM-23: exact places are untested on real devices. The 50 m "almost the same spot" distance is a product choice that can be tuned. Older app versions can't show "Please update VROAM"; they show their generic or pin message (table above).

- Booking a cab (VROAM-22) offers Uber only (Android). Ola needs a partner token (`utm_source`) from Ola, so it isn't built; other cab apps and iOS are out of scope. Uber's app link isn't versioned by Uber and could change; the copy buttons work with any cab app. Place names are what riders typed and are sent and copied as they are. Stops in the app link (`drop[0]`…) aren't documented by Uber for the app link and VROAM's exact link (no city line) hasn't been checked on a phone; booking with several stops wasn't tried, and Uber's help pages mention 2–3 stops.

- Untested on real devices so far; MapLibre's compatibility with Expo SDK 58 / React Native 0.88 meets the documented requirements (RN ≥ 0.80, New Architecture), but the EAS build is the real proof.
- VROAM-18 riders' pins are untested on real devices so far (steps below).
- The riders list refreshes on focus, foreground and every 60 seconds; it isn't pushed live, so a change can take up to a minute to appear (the database hides it at once).
- Search is limited to India and English names; quality depends on Geoapify's OpenStreetMap data.
- Tiles come from OpenFreeMap's public instance, which has no SLA; `EXPO_PUBLIC_MAP_STYLE_URL` allows switching.
- Popular places can be changed only with operator SQL.
