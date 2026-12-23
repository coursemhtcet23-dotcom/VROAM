--liquibase formatted sql

-- VROAM-17: choosing ride locations on a map (decision log #21, docs/MAP_LOCATIONS.md).
--
--   049  Optional coordinates next to the existing text labels on rides, seat requests and
--        riders' seats. Complete pairs within range only. The labels stay required.
--   050  popular_places: VROAM's own list of common places, read by signed-in users only
--        through list_popular_places; changed only by the operator with SQL.
--   051  The first popular places (VJTI and four stations' areas, from the product owner).
--   052  create_ride_with_locations and request_to_join_with_locations (the existing
--        create_ride and request_to_join stay unchanged for text-only callers), a trigger that
--        gives an accepted rider's seat the coordinates of their request, and
--        get_ride_locations, which shows exact coordinates only to the people allowed to see them.
--   053  Usage counters and reserve_geo_request for the geo-search Edge Function's limits
--        (service_role only; no search text or coordinates are stored).
--   054  Account deletion clears the user's pickup and drop-off coordinates, the coordinates
--        of rides they created, and their usage counters.
--
-- Who can read exact coordinates (enforced here, not in the app):
--   * ride start and end: the creator and current accepted riders (get_ride_locations; the
--     rides table itself is readable only by its creator, changelog 005);
--   * a requester's pickup and drop-off: that requester and the ride creator (ride_requests
--     policies from changelog 007; ride_members rows only by their own rider, changelog 005).
-- Feeds and other functions keep returning text labels only.

--changeset vroam:049-location-coordinates splitStatements:false
--comment: Optional latitude/longitude pairs next to the origin/destination labels of rides, ride_requests and ride_members.
ALTER TABLE public.rides
    ADD COLUMN origin_lat numeric(9,6),
    ADD COLUMN origin_lng numeric(9,6),
    ADD COLUMN destination_lat numeric(9,6),
    ADD COLUMN destination_lng numeric(9,6),
    ADD CONSTRAINT rides_origin_point_check CHECK (
        (origin_lat IS NULL) = (origin_lng IS NULL)
        AND (origin_lat IS NULL OR (origin_lat BETWEEN -90 AND 90 AND origin_lng BETWEEN -180 AND 180))),
    ADD CONSTRAINT rides_destination_point_check CHECK (
        (destination_lat IS NULL) = (destination_lng IS NULL)
        AND (destination_lat IS NULL OR (destination_lat BETWEEN -90 AND 90 AND destination_lng BETWEEN -180 AND 180)));
ALTER TABLE public.ride_requests
    ADD COLUMN origin_lat numeric(9,6),
    ADD COLUMN origin_lng numeric(9,6),
    ADD COLUMN destination_lat numeric(9,6),
    ADD COLUMN destination_lng numeric(9,6),
    ADD CONSTRAINT ride_requests_origin_point_check CHECK (
        (origin_lat IS NULL) = (origin_lng IS NULL)
        AND (origin_lat IS NULL OR (origin_lat BETWEEN -90 AND 90 AND origin_lng BETWEEN -180 AND 180))),
    ADD CONSTRAINT ride_requests_destination_point_check CHECK (
        (destination_lat IS NULL) = (destination_lng IS NULL)
        AND (destination_lat IS NULL OR (destination_lat BETWEEN -90 AND 90 AND destination_lng BETWEEN -180 AND 180)));
ALTER TABLE public.ride_members
    ADD COLUMN origin_lat numeric(9,6),
    ADD COLUMN origin_lng numeric(9,6),
    ADD COLUMN destination_lat numeric(9,6),
    ADD COLUMN destination_lng numeric(9,6),
    ADD CONSTRAINT ride_members_origin_point_check CHECK (
        (origin_lat IS NULL) = (origin_lng IS NULL)
        AND (origin_lat IS NULL OR (origin_lat BETWEEN -90 AND 90 AND origin_lng BETWEEN -180 AND 180))),
    ADD CONSTRAINT ride_members_destination_point_check CHECK (
        (destination_lat IS NULL) = (destination_lng IS NULL)
        AND (destination_lat IS NULL OR (destination_lat BETWEEN -90 AND 90 AND destination_lng BETWEEN -180 AND 180)));
--rollback ALTER TABLE public.ride_members DROP COLUMN origin_lat, DROP COLUMN origin_lng, DROP COLUMN destination_lat, DROP COLUMN destination_lng;
--rollback ALTER TABLE public.ride_requests DROP COLUMN origin_lat, DROP COLUMN origin_lng, DROP COLUMN destination_lat, DROP COLUMN destination_lng;
--rollback ALTER TABLE public.rides DROP COLUMN origin_lat, DROP COLUMN origin_lng, DROP COLUMN destination_lat, DROP COLUMN destination_lng;

--changeset vroam:050-popular-places splitStatements:false
--comment: VROAM's own popular places, checked before any address search. Readable by signed-in users through list_popular_places only.
CREATE TABLE public.popular_places (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    name text NOT NULL CHECK (length(btrim(name)) BETWEEN 1 AND 120),
    address text CHECK (address IS NULL OR length(btrim(address)) BETWEEN 1 AND 200),
    lat numeric(9,6) NOT NULL CHECK (lat BETWEEN -90 AND 90),
    lng numeric(9,6) NOT NULL CHECK (lng BETWEEN -180 AND 180),
    -- NULL: shown to every signed-in user; otherwise only to active members of that community.
    community_id uuid REFERENCES public.communities(id) ON DELETE RESTRICT,
    sort_order integer NOT NULL DEFAULT 100,
    active boolean NOT NULL DEFAULT true,
    created_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX popular_places_active_name_idx
    ON public.popular_places (lower(btrim(name)), coalesce(community_id, '00000000-0000-0000-0000-000000000000'::uuid))
    WHERE active;
ALTER TABLE public.popular_places ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.popular_places FROM anon, authenticated;

-- Active places the caller may see, in display order.
CREATE FUNCTION public.list_popular_places()
RETURNS TABLE (id uuid, name text, address text, lat double precision, lng double precision)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
    IF auth.uid() IS NULL THEN
        RAISE EXCEPTION 'Not signed in' USING ERRCODE = '28000';
    END IF;
    RETURN QUERY
    SELECT p.id, btrim(p.name), p.address, p.lat::double precision, p.lng::double precision
    FROM public.popular_places p
    WHERE p.active
      AND (p.community_id IS NULL OR public.is_active_community_member(p.community_id))
    ORDER BY p.sort_order, lower(p.name), p.id;
END;
$$;
REVOKE ALL ON FUNCTION public.list_popular_places() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.list_popular_places() TO authenticated;
--rollback DROP FUNCTION public.list_popular_places();
--rollback DROP TABLE public.popular_places;

--changeset vroam:051-popular-places-mumbai splitStatements:false
--comment: First popular places, from the product owner (coordinates read from openstreetmap.org). Shown to every signed-in user.
INSERT INTO public.popular_places (id, name, address, lat, lng, sort_order) VALUES
    ('7a000000-0000-4000-8000-000000000001', 'VJTI Campus', 'Matunga, Mumbai', 19.022978, 72.856978, 10),
    ('7a000000-0000-4000-8000-000000000002', 'Matunga East', 'Lakhamsi Nappu Road, Matunga East, Mumbai 400019', 19.018139, 72.844519, 20),
    ('7a000000-0000-4000-8000-000000000003', 'Bandra West (Turner Road)', 'Gurunanak Marg (Turner Road), Khar, Mumbai 400052', 19.054965, 72.840104, 30),
    ('7a000000-0000-4000-8000-000000000004', 'Andheri West', 'Masjid Galli, Andheri West, Mumbai 400053', 19.119674, 72.846351, 40),
    ('7a000000-0000-4000-8000-000000000005', 'Borivali East', 'Kasturba Cross Road No. 1, Borivali East, Mumbai 400066', 19.228900, 72.857208, 50);
--rollback DELETE FROM public.popular_places WHERE id IN ('7a000000-0000-4000-8000-000000000001', '7a000000-0000-4000-8000-000000000002', '7a000000-0000-4000-8000-000000000003', '7a000000-0000-4000-8000-000000000004', '7a000000-0000-4000-8000-000000000005');

--changeset vroam:052-location-functions splitStatements:false
--comment: Ride creation and seat requests with optional map locations; riders' seats take their request's coordinates; get_ride_locations for the creator, accepted riders and the requester.

-- True for an absent pair (both NULL) or a complete pair within range.
CREATE FUNCTION public.is_valid_point(p_lat double precision, p_lng double precision)
RETURNS boolean
LANGUAGE sql
IMMUTABLE
SET search_path = ''
AS $$
    SELECT (p_lat IS NULL AND p_lng IS NULL)
        OR (p_lat IS NOT NULL AND p_lng IS NOT NULL
            -- NaN and ±Infinity sort outside every range, so they fail here too.
            AND p_lat BETWEEN -90 AND 90 AND p_lng BETWEEN -180 AND 180);
$$;

-- create_ride (changelog 005) with an optional map location for the start and the end. The
-- labels are still required and checked by create_ride; coordinates are stored only for a
-- ride this call creates (a retry with the same key returns the first ride unchanged).
CREATE FUNCTION public.create_ride_with_locations(
    p_client_request_id uuid,
    p_origin text,
    p_destination text,
    p_departure_time timestamptz,
    p_seats_limit integer,
    p_ride_type text,
    p_split_method text,
    p_meeting_point text,
    p_notes text,
    p_community_ids uuid[],
    p_origin_lat double precision,
    p_origin_lng double precision,
    p_destination_lat double precision,
    p_destination_lng double precision
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_user_id uuid := auth.uid();
    v_ride_id uuid;
BEGIN
    IF v_user_id IS NULL THEN
        RAISE EXCEPTION 'Not signed in' USING ERRCODE = '28000';
    END IF;
    IF NOT public.is_valid_point(p_origin_lat, p_origin_lng)
       OR NOT public.is_valid_point(p_destination_lat, p_destination_lng) THEN
        RAISE EXCEPTION 'Locations need both latitude (-90 to 90) and longitude (-180 to 180)'
            USING ERRCODE = 'VRG01';
    END IF;

    v_ride_id := public.create_ride(
        p_client_request_id, p_origin, p_destination, p_departure_time, p_seats_limit,
        p_ride_type, p_split_method, p_meeting_point, p_notes, p_community_ids
    );

    -- created_at = now() (the transaction's start time) only for a ride inserted by this
    -- call; a retry that returned an earlier ride leaves it unchanged.
    UPDATE public.rides r
    SET origin_lat = p_origin_lat, origin_lng = p_origin_lng,
        destination_lat = p_destination_lat, destination_lng = p_destination_lng
    WHERE r.id = v_ride_id AND r.creator_id = v_user_id AND r.created_at = now();
    IF FOUND THEN
        -- The creator's own seat (added by changelog 001's trigger) uses the ride's route.
        UPDATE public.ride_members m
        SET origin_lat = p_origin_lat, origin_lng = p_origin_lng,
            destination_lat = p_destination_lat, destination_lng = p_destination_lng
        WHERE m.ride_id = v_ride_id AND m.user_id = v_user_id AND m.status = 'active';
    END IF;
    RETURN v_ride_id;
END;
$$;

-- request_to_join (changelog 008) with an optional map location for the pickup and drop-off.
-- Coordinates are stored only on a pending request this call creates.
CREATE FUNCTION public.request_to_join_with_locations(
    p_client_request_id uuid,
    p_ride_id uuid,
    p_origin text,
    p_destination text,
    p_origin_lat double precision,
    p_origin_lng double precision,
    p_destination_lat double precision,
    p_destination_lng double precision
)
RETURNS TABLE (request_id uuid, status text)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
#variable_conflict use_column
DECLARE
    v_user_id uuid := auth.uid();
    v_request_id uuid;
    v_status text;
BEGIN
    IF v_user_id IS NULL THEN
        RAISE EXCEPTION 'Not signed in' USING ERRCODE = '28000';
    END IF;
    IF NOT public.is_valid_point(p_origin_lat, p_origin_lng)
       OR NOT public.is_valid_point(p_destination_lat, p_destination_lng) THEN
        RAISE EXCEPTION 'Locations need both latitude (-90 to 90) and longitude (-180 to 180)'
            USING ERRCODE = 'VRG01';
    END IF;

    SELECT j.request_id, j.status INTO v_request_id, v_status
    FROM public.request_to_join(p_client_request_id, p_ride_id, p_origin, p_destination) j;

    -- requested_at = now() only for a request inserted by this call; a retry or an existing
    -- pending request keeps what it had.
    IF v_status = 'pending' THEN
        UPDATE public.ride_requests rr
        SET origin_lat = p_origin_lat, origin_lng = p_origin_lng,
            destination_lat = p_destination_lat, destination_lng = p_destination_lng
        WHERE rr.id = v_request_id AND rr.user_id = v_user_id AND rr.status = 'pending'
          AND rr.requested_at = now();
    END IF;
    RETURN QUERY SELECT v_request_id, v_status;
END;
$$;

-- A rider's seat takes the pickup and drop-off coordinates of the request that was accepted
-- (respond_to_join_request copies only the labels).
CREATE FUNCTION public.copy_request_location_to_member()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_request public.ride_requests%ROWTYPE;
BEGIN
    IF NEW.origin_lat IS NOT NULL OR NEW.destination_lat IS NOT NULL THEN
        RETURN NEW;
    END IF;
    SELECT * INTO v_request FROM public.ride_requests rr
    WHERE rr.ride_id = NEW.ride_id AND rr.user_id = NEW.user_id AND rr.status = 'accepted'
    ORDER BY rr.responded_at DESC NULLS LAST, rr.requested_at DESC
    LIMIT 1;
    IF FOUND AND v_request.origin = NEW.origin AND v_request.destination = NEW.destination THEN
        NEW.origin_lat := v_request.origin_lat;
        NEW.origin_lng := v_request.origin_lng;
        NEW.destination_lat := v_request.destination_lat;
        NEW.destination_lng := v_request.destination_lng;
    END IF;
    RETURN NEW;
END;
$$;
CREATE TRIGGER ride_members_copy_request_location
BEFORE INSERT ON public.ride_members
FOR EACH ROW EXECUTE FUNCTION public.copy_request_location_to_member();

-- Exact coordinates for one ride, for the signed-in caller:
--   * the ride's start and end only for its creator and current accepted riders;
--   * the caller's own pickup and drop-off (their seat, else their latest request).
-- Everyone else gets NULLs, never another person's pickup. Labels are not repeated here.
CREATE FUNCTION public.get_ride_locations(p_ride_id uuid)
RETURNS TABLE (
    origin_lat double precision,
    origin_lng double precision,
    destination_lat double precision,
    destination_lng double precision,
    my_pickup_lat double precision,
    my_pickup_lng double precision,
    my_dropoff_lat double precision,
    my_dropoff_lng double precision
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_user_id uuid := auth.uid();
    v_ride public.rides%ROWTYPE;
    v_allowed boolean := false;
    v_pickup_lat numeric; v_pickup_lng numeric; v_dropoff_lat numeric; v_dropoff_lng numeric;
BEGIN
    IF v_user_id IS NULL THEN
        RAISE EXCEPTION 'Not signed in' USING ERRCODE = '28000';
    END IF;
    SELECT * INTO v_ride FROM public.rides r WHERE r.id = p_ride_id;
    IF NOT FOUND THEN
        RETURN QUERY SELECT NULL::float8, NULL::float8, NULL::float8, NULL::float8,
                            NULL::float8, NULL::float8, NULL::float8, NULL::float8;
        RETURN;
    END IF;
    v_allowed := v_ride.creator_id = v_user_id OR EXISTS (
        SELECT 1 FROM public.ride_members m
        WHERE m.ride_id = v_ride.id AND m.user_id = v_user_id AND m.status = 'active'
    );
    IF v_ride.creator_id <> v_user_id THEN
        SELECT m.origin_lat, m.origin_lng, m.destination_lat, m.destination_lng
        INTO v_pickup_lat, v_pickup_lng, v_dropoff_lat, v_dropoff_lng
        FROM public.ride_members m
        WHERE m.ride_id = v_ride.id AND m.user_id = v_user_id AND m.status = 'active';
        IF NOT FOUND THEN
            SELECT rr.origin_lat, rr.origin_lng, rr.destination_lat, rr.destination_lng
            INTO v_pickup_lat, v_pickup_lng, v_dropoff_lat, v_dropoff_lng
            FROM public.ride_requests rr
            WHERE rr.ride_id = v_ride.id AND rr.user_id = v_user_id
            ORDER BY rr.requested_at DESC
            LIMIT 1;
        END IF;
    END IF;
    RETURN QUERY SELECT
        CASE WHEN v_allowed THEN v_ride.origin_lat::float8 END,
        CASE WHEN v_allowed THEN v_ride.origin_lng::float8 END,
        CASE WHEN v_allowed THEN v_ride.destination_lat::float8 END,
        CASE WHEN v_allowed THEN v_ride.destination_lng::float8 END,
        v_pickup_lat::float8, v_pickup_lng::float8, v_dropoff_lat::float8, v_dropoff_lng::float8;
END;
$$;

REVOKE ALL ON FUNCTION public.is_valid_point(double precision, double precision) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.copy_request_location_to_member() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.create_ride_with_locations(uuid, text, text, timestamptz, integer, text, text, text, text, uuid[], double precision, double precision, double precision, double precision) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.request_to_join_with_locations(uuid, uuid, text, text, double precision, double precision, double precision, double precision) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.get_ride_locations(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.create_ride_with_locations(uuid, text, text, timestamptz, integer, text, text, text, text, uuid[], double precision, double precision, double precision, double precision) TO authenticated;
GRANT EXECUTE ON FUNCTION public.request_to_join_with_locations(uuid, uuid, text, text, double precision, double precision, double precision, double precision) TO authenticated;
GRANT EXECUTE ON FUNCTION public.get_ride_locations(uuid) TO authenticated;
--rollback DROP FUNCTION public.get_ride_locations(uuid);
--rollback DROP TRIGGER ride_members_copy_request_location ON public.ride_members;
--rollback DROP FUNCTION public.copy_request_location_to_member();
--rollback DROP FUNCTION public.request_to_join_with_locations(uuid, uuid, text, text, double precision, double precision, double precision, double precision);
--rollback DROP FUNCTION public.create_ride_with_locations(uuid, text, text, timestamptz, integer, text, text, text, text, uuid[], double precision, double precision, double precision, double precision);
--rollback DROP FUNCTION public.is_valid_point(double precision, double precision);

--changeset vroam:053-geo-usage-limits splitStatements:false
--comment: Request counters for the geo-search Edge Function (per user and overall) and reserve_geo_request, callable only by service_role. Stores no search text or coordinates.
CREATE TABLE public.geo_usage_user (
    user_id uuid NOT NULL,
    window_kind text NOT NULL CHECK (window_kind IN ('minute', 'day')),
    window_start timestamptz NOT NULL,
    requests integer NOT NULL CHECK (requests > 0),
    PRIMARY KEY (user_id, window_kind, window_start)
);
CREATE TABLE public.geo_usage_global (
    window_kind text NOT NULL CHECK (window_kind IN ('second', 'hour')),
    window_start timestamptz NOT NULL,
    requests integer NOT NULL CHECK (requests > 0),
    PRIMARY KEY (window_kind, window_start)
);
ALTER TABLE public.geo_usage_user ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.geo_usage_global ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.geo_usage_user FROM anon, authenticated;
REVOKE ALL ON public.geo_usage_global FROM anon, authenticated;

-- Reserves one Geoapify request (1 credit: autocomplete and reverse geocoding each cost one)
-- for a signed-in user, or says which limit stops it:
--   user_minute  more than 20 requests by this user in the current minute
--   user_day     more than 200 by this user in the current UTC day
--   global_rate  4 requests already in the current second (Geoapify free plan: 5/s)
--   global_day   2,700 requests in the last 24 hours (free plan: 3,000 a day). A rolling
--                window keeps every calendar day under the cap whatever Geoapify's day is.
-- Reservations are serialised by an advisory lock, so concurrent calls can't pass a limit.
-- A reservation counts even if the provider call then fails.
CREATE FUNCTION public.reserve_geo_request(p_user_id uuid)
RETURNS text
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_now timestamptz := clock_timestamp();
    v_minute timestamptz := date_trunc('minute', v_now);
    v_day timestamptz := date_trunc('day', v_now AT TIME ZONE 'UTC') AT TIME ZONE 'UTC';
    v_second timestamptz := date_trunc('second', v_now);
    v_hour timestamptz := date_trunc('hour', v_now);
    v_count bigint;
BEGIN
    IF p_user_id IS NULL THEN
        RAISE EXCEPTION 'A user is required' USING ERRCODE = '22023';
    END IF;
    PERFORM pg_advisory_xact_lock(hashtext('vroam.geo_usage'));

    DELETE FROM public.geo_usage_user u WHERE u.window_start < v_day - interval '1 day';
    DELETE FROM public.geo_usage_global g WHERE g.window_start < v_now - interval '2 days';

    SELECT coalesce(sum(u.requests), 0) INTO v_count FROM public.geo_usage_user u
    WHERE u.user_id = p_user_id AND u.window_kind = 'minute' AND u.window_start = v_minute;
    IF v_count >= 20 THEN RETURN 'user_minute'; END IF;
    SELECT coalesce(sum(u.requests), 0) INTO v_count FROM public.geo_usage_user u
    WHERE u.user_id = p_user_id AND u.window_kind = 'day' AND u.window_start = v_day;
    IF v_count >= 200 THEN RETURN 'user_day'; END IF;
    SELECT coalesce(sum(g.requests), 0) INTO v_count FROM public.geo_usage_global g
    WHERE g.window_kind = 'second' AND g.window_start = v_second;
    IF v_count >= 4 THEN RETURN 'global_rate'; END IF;
    SELECT coalesce(sum(g.requests), 0) INTO v_count FROM public.geo_usage_global g
    WHERE g.window_kind = 'hour' AND g.window_start > v_now - interval '24 hours';
    IF v_count >= 2700 THEN RETURN 'global_day'; END IF;

    INSERT INTO public.geo_usage_user AS u (user_id, window_kind, window_start, requests)
    VALUES (p_user_id, 'minute', v_minute, 1), (p_user_id, 'day', v_day, 1)
    ON CONFLICT (user_id, window_kind, window_start) DO UPDATE SET requests = u.requests + 1;
    INSERT INTO public.geo_usage_global AS g (window_kind, window_start, requests)
    VALUES ('second', v_second, 1), ('hour', v_hour, 1)
    ON CONFLICT (window_kind, window_start) DO UPDATE SET requests = g.requests + 1;
    RETURN 'ok';
END;
$$;
REVOKE ALL ON FUNCTION public.reserve_geo_request(uuid) FROM PUBLIC, anon, authenticated;
-- Supabase's service_role (used by the Edge Function) doesn't exist on plain PostgreSQL.
DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'service_role') THEN
        GRANT EXECUTE ON FUNCTION public.reserve_geo_request(uuid) TO service_role;
    END IF;
END;
$$;
--rollback DROP FUNCTION public.reserve_geo_request(uuid);
--rollback DROP TABLE public.geo_usage_global;
--rollback DROP TABLE public.geo_usage_user;

--changeset vroam:054-account-deletion-clears-locations splitStatements:false
--comment: Account deletion clears the user's pickup/drop-off coordinates, the coordinates of rides they created (labels stay) and their search counters.
CREATE FUNCTION public.clear_deleted_account_locations()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
    UPDATE public.ride_requests rr
    SET origin_lat = NULL, origin_lng = NULL, destination_lat = NULL, destination_lng = NULL
    WHERE rr.user_id = NEW.user_id AND (rr.origin_lat IS NOT NULL OR rr.destination_lat IS NOT NULL);
    UPDATE public.ride_members m
    SET origin_lat = NULL, origin_lng = NULL, destination_lat = NULL, destination_lng = NULL
    WHERE m.user_id = NEW.user_id AND (m.origin_lat IS NOT NULL OR m.destination_lat IS NOT NULL);
    -- Deletion is refused while the user has an unfinished ride, so these rides are finished.
    UPDATE public.rides r
    SET origin_lat = NULL, origin_lng = NULL, destination_lat = NULL, destination_lng = NULL
    WHERE r.creator_id = NEW.user_id AND (r.origin_lat IS NOT NULL OR r.destination_lat IS NOT NULL);
    DELETE FROM public.geo_usage_user u WHERE u.user_id = NEW.user_id;
    RETURN NULL;
END;
$$;
CREATE TRIGGER account_deletions_clear_locations
AFTER INSERT ON public.account_deletions
FOR EACH ROW EXECUTE FUNCTION public.clear_deleted_account_locations();
REVOKE ALL ON FUNCTION public.clear_deleted_account_locations() FROM PUBLIC, anon, authenticated;
--rollback DROP TRIGGER account_deletions_clear_locations ON public.account_deletions;
--rollback DROP FUNCTION public.clear_deleted_account_locations();
