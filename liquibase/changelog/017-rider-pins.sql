--liquibase formatted sql

-- VROAM-18: riders' pickup and drop-off pins for the ride creator and fellow riders
-- (decision log #22, docs/MAP_LOCATIONS.md). Changes the pin privacy rule from changelog 016.
--
--   055  share_notice_shown on seat requests and riders' seats: whether the app showed the
--        sharing notice when the pins were set. Existing rows stay false, so pins set before
--        this change (or sent by an older app) are never shown to anyone else. An accepted
--        rider's seat takes the value of their request, only when the seat took that
--        request's coordinates.
--   056  Direct reads of ride_requests no longer include coordinates or the notice flag
--        (column privileges; row policies unchanged). Before this, a creator could read every
--        requester's pins from the table, whatever the request's status or the ride's.
--   057  request_to_join_with_shared_locations: request_to_join_with_locations plus the notice
--        flag. The older functions stay unchanged for older app versions.
--   058  list_ride_rider_locations: the people on one ride the caller may see, with only the
--        coordinates the caller may see.
--
-- Who sees what (other people's coordinates only while the ride is open, locked or
-- in_progress, and only for pins set with the notice shown):
--   * creator: pending requesters' and accepted riders' pickup and drop-off pins;
--   * accepted rider (active seat): other accepted riders' pickup pins and the place names of
--     their drop-offs, never drop-off coordinates; nothing about pending requesters;
--   * pending requester: only their own pins;
--   * anyone else: nothing.
-- The creator is never listed as a rider (their seat uses the ride's own route).
-- Account deletion already clears every coordinate on requests and seats (changeset 054);
-- the notice flag holds no location.

--changeset vroam:055-pin-share-notice splitStatements:false
--comment: Whether the sharing notice was shown when a seat request's pins were set, carried to the rider's seat on acceptance.
ALTER TABLE public.ride_requests ADD COLUMN share_notice_shown boolean NOT NULL DEFAULT false;
ALTER TABLE public.ride_members ADD COLUMN share_notice_shown boolean NOT NULL DEFAULT false;

-- Runs after ride_members_copy_request_location (BEFORE triggers fire in name order), so the
-- seat's coordinates are already in place. The value is always derived here, never trusted
-- from the insert.
CREATE FUNCTION public.copy_request_share_notice_to_member()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_request public.ride_requests%ROWTYPE;
BEGIN
    NEW.share_notice_shown := false;
    SELECT * INTO v_request FROM public.ride_requests rr
    WHERE rr.ride_id = NEW.ride_id AND rr.user_id = NEW.user_id AND rr.status = 'accepted'
    ORDER BY rr.responded_at DESC NULLS LAST, rr.requested_at DESC
    LIMIT 1;
    IF FOUND AND v_request.share_notice_shown
       AND v_request.origin = NEW.origin AND v_request.destination = NEW.destination
       AND v_request.origin_lat IS NOT DISTINCT FROM NEW.origin_lat
       AND v_request.origin_lng IS NOT DISTINCT FROM NEW.origin_lng
       AND v_request.destination_lat IS NOT DISTINCT FROM NEW.destination_lat
       AND v_request.destination_lng IS NOT DISTINCT FROM NEW.destination_lng THEN
        NEW.share_notice_shown := true;
    END IF;
    RETURN NEW;
END;
$$;
CREATE TRIGGER ride_members_copy_share_notice
BEFORE INSERT ON public.ride_members
FOR EACH ROW EXECUTE FUNCTION public.copy_request_share_notice_to_member();
REVOKE ALL ON FUNCTION public.copy_request_share_notice_to_member() FROM PUBLIC, anon, authenticated;
--rollback DROP TRIGGER ride_members_copy_share_notice ON public.ride_members;
--rollback DROP FUNCTION public.copy_request_share_notice_to_member();
--rollback ALTER TABLE public.ride_members DROP COLUMN share_notice_shown;
--rollback ALTER TABLE public.ride_requests DROP COLUMN share_notice_shown;

--changeset vroam:056-ride-request-column-privileges
--comment: Signed-in users read ride_requests rows (same row policies) without the coordinate columns or the notice flag; pins are read only through functions.
REVOKE SELECT ON public.ride_requests FROM authenticated;
GRANT SELECT (id, ride_id, user_id, origin, destination, status, requested_at, responded_at, client_request_id) ON public.ride_requests TO authenticated;
--rollback REVOKE SELECT (id, ride_id, user_id, origin, destination, status, requested_at, responded_at, client_request_id) ON public.ride_requests FROM authenticated;
--rollback GRANT SELECT ON public.ride_requests TO authenticated;

--changeset vroam:057-request-with-shared-locations splitStatements:false
--comment: request_to_join_with_locations plus whether the sharing notice was shown; the flag is saved only on a pending request this call creates.
CREATE FUNCTION public.request_to_join_with_shared_locations(
    p_client_request_id uuid,
    p_ride_id uuid,
    p_origin text,
    p_destination text,
    p_origin_lat double precision,
    p_origin_lng double precision,
    p_destination_lat double precision,
    p_destination_lng double precision,
    p_share_notice_shown boolean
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

    SELECT j.request_id, j.status INTO v_request_id, v_status
    FROM public.request_to_join_with_locations(
        p_client_request_id, p_ride_id, p_origin, p_destination,
        p_origin_lat, p_origin_lng, p_destination_lat, p_destination_lng
    ) j;

    -- requested_at = now() only for a request inserted by this call; a retry or an existing
    -- pending request keeps what it had.
    IF v_status = 'pending' AND p_share_notice_shown IS TRUE THEN
        UPDATE public.ride_requests rr
        SET share_notice_shown = true
        WHERE rr.id = v_request_id AND rr.user_id = v_user_id AND rr.status = 'pending'
          AND rr.requested_at = now();
    END IF;
    RETURN QUERY SELECT v_request_id, v_status;
END;
$$;
REVOKE ALL ON FUNCTION public.request_to_join_with_shared_locations(uuid, uuid, text, text, double precision, double precision, double precision, double precision, boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.request_to_join_with_shared_locations(uuid, uuid, text, text, double precision, double precision, double precision, double precision, boolean) TO authenticated;
--rollback DROP FUNCTION public.request_to_join_with_shared_locations(uuid, uuid, text, text, double precision, double precision, double precision, double precision, boolean);

--changeset vroam:058-list-ride-rider-locations splitStatements:false
--comment: The riders and requesters on one ride the caller may see, with names, place names and only the coordinates the caller may see.

-- One row per visible person (never the creator):
--   entry_id     the rider's seat id (accepted) or the request id (pending)
--   seat_status  'accepted' or 'pending'
--   is_me        the caller's own row
-- Rows: the creator gets active riders, then pending requesters; an active rider gets the
-- active riders (themselves included); a pending requester gets their own request; anyone
-- else gets no rows. Coordinates: the caller's own always; other people's only while the
-- ride is open, locked or in_progress and only when share_notice_shown, and drop-off
-- coordinates of other riders only for the creator.
CREATE FUNCTION public.list_ride_rider_locations(p_ride_id uuid)
RETURNS TABLE (
    entry_id uuid,
    display_name text,
    seat_status text,
    is_me boolean,
    pickup text,
    dropoff text,
    pickup_lat double precision,
    pickup_lng double precision,
    dropoff_lat double precision,
    dropoff_lng double precision
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
#variable_conflict use_column
DECLARE
    v_user_id uuid := auth.uid();
    v_ride public.rides%ROWTYPE;
    v_sharing boolean;
BEGIN
    IF v_user_id IS NULL THEN
        RAISE EXCEPTION 'Not signed in' USING ERRCODE = '28000';
    END IF;
    SELECT * INTO v_ride FROM public.rides r WHERE r.id = p_ride_id;
    IF NOT FOUND THEN
        RETURN;
    END IF;
    v_sharing := v_ride.status IN ('open', 'locked', 'in_progress');

    IF v_ride.creator_id = v_user_id THEN
        RETURN QUERY
        SELECT x.entry_id, x.display_name, x.seat_status, false, x.pickup, x.dropoff,
               CASE WHEN v_sharing AND x.shared THEN x.pickup_lat END,
               CASE WHEN v_sharing AND x.shared THEN x.pickup_lng END,
               CASE WHEN v_sharing AND x.shared THEN x.dropoff_lat END,
               CASE WHEN v_sharing AND x.shared THEN x.dropoff_lng END
        FROM (
            SELECT m.id AS entry_id, p.display_name, 'accepted'::text AS seat_status,
                   m.origin AS pickup, m.destination AS dropoff, m.share_notice_shown AS shared,
                   m.origin_lat::float8 AS pickup_lat, m.origin_lng::float8 AS pickup_lng,
                   m.destination_lat::float8 AS dropoff_lat, m.destination_lng::float8 AS dropoff_lng,
                   1 AS sort_group, m.joined_at AS sort_time
            FROM public.ride_members m
            JOIN public.profiles p ON p.id = m.user_id
            WHERE m.ride_id = v_ride.id AND m.status = 'active' AND m.user_id <> v_ride.creator_id
            UNION ALL
            SELECT rr.id, p.display_name, 'pending'::text,
                   rr.origin, rr.destination, rr.share_notice_shown,
                   rr.origin_lat::float8, rr.origin_lng::float8,
                   rr.destination_lat::float8, rr.destination_lng::float8,
                   2, rr.requested_at
            FROM public.ride_requests rr
            JOIN public.profiles p ON p.id = rr.user_id
            WHERE rr.ride_id = v_ride.id AND rr.status = 'pending'
        ) x
        ORDER BY x.sort_group, x.sort_time, x.entry_id;
        RETURN;
    END IF;

    IF EXISTS (
        SELECT 1 FROM public.ride_members m
        WHERE m.ride_id = v_ride.id AND m.user_id = v_user_id AND m.status = 'active'
    ) THEN
        RETURN QUERY
        SELECT m.id, p.display_name, 'accepted'::text, m.user_id = v_user_id,
               m.origin, m.destination,
               CASE WHEN m.user_id = v_user_id OR (v_sharing AND m.share_notice_shown)
                    THEN m.origin_lat::float8 END,
               CASE WHEN m.user_id = v_user_id OR (v_sharing AND m.share_notice_shown)
                    THEN m.origin_lng::float8 END,
               -- Fellow riders never get each other's drop-off coordinates.
               CASE WHEN m.user_id = v_user_id THEN m.destination_lat::float8 END,
               CASE WHEN m.user_id = v_user_id THEN m.destination_lng::float8 END
        FROM public.ride_members m
        JOIN public.profiles p ON p.id = m.user_id
        WHERE m.ride_id = v_ride.id AND m.status = 'active' AND m.user_id <> v_ride.creator_id
        ORDER BY (m.user_id = v_user_id) DESC, m.joined_at, m.id;
        RETURN;
    END IF;

    RETURN QUERY
    SELECT rr.id, p.display_name, 'pending'::text, true, rr.origin, rr.destination,
           rr.origin_lat::float8, rr.origin_lng::float8,
           rr.destination_lat::float8, rr.destination_lng::float8
    FROM public.ride_requests rr
    JOIN public.profiles p ON p.id = rr.user_id
    WHERE rr.ride_id = v_ride.id AND rr.user_id = v_user_id AND rr.status = 'pending';
END;
$$;
REVOKE ALL ON FUNCTION public.list_ride_rider_locations(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.list_ride_rider_locations(uuid) TO authenticated;
--rollback DROP FUNCTION public.list_ride_rider_locations(uuid);
