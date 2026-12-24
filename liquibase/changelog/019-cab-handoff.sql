--liquibase formatted sql

-- VROAM-22: help the ride creator book a cab in Uber and copy exact locations
-- (decision log #25, docs/MAP_LOCATIONS.md#booking-a-cab-vroam-22).
--
--   066  cab_notice_shown on seat requests and riders' seats: whether the app's pin notice
--        said that the ride creator may copy the pin or open it in a cab app. Existing rows
--        stay false, so pins set before this change (or sent by an older app) are never
--        copied or sent to a cab app; they still show on the creator's map as before.
--        Carried to an accepted rider's seat the same way as share_notice_shown (changeset 055).
--   067  request_to_join_with_cab_notice: request_to_join_with_shared_locations plus the new
--        flag. The older request functions stay unchanged for older app versions.
--   068  get_ride_cab_locations: for the ride's creator only, while the ride is open, locked or
--        in_progress: the ride's start and end and every accepted rider's pickup and drop-off,
--        with coordinates only for riders' pins set with both notices. Pending requesters and
--        people who left or were removed are not returned. Nothing here is visible to anyone
--        who couldn't already see it through list_ride_rider_locations (changeset 058).
--
-- The flag holds no location; account deletion already clears every coordinate (changeset 054).
-- Rollbacks are one statement per line, so Liquibase can split them safely.

--changeset vroam:066-cab-notice-flag splitStatements:false
--comment: Whether the pin notice said the ride creator may copy the pin or open it in a cab app; carried from the accepted request to the rider's seat.
ALTER TABLE public.ride_requests ADD COLUMN cab_notice_shown boolean NOT NULL DEFAULT false;
ALTER TABLE public.ride_members ADD COLUMN cab_notice_shown boolean NOT NULL DEFAULT false;

-- BEFORE triggers fire in name order: this one runs after ride_members_copy_request_location
-- (the seat's coordinates) and ride_members_copy_share_notice. The value is always derived
-- here, never trusted from the insert, and only when the seat took that request's pins.
CREATE FUNCTION public.copy_request_cab_notice_to_member()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_request public.ride_requests%ROWTYPE;
BEGIN
    NEW.cab_notice_shown := false;
    SELECT * INTO v_request FROM public.ride_requests rr
    WHERE rr.ride_id = NEW.ride_id AND rr.user_id = NEW.user_id AND rr.status = 'accepted'
    ORDER BY rr.responded_at DESC NULLS LAST, rr.requested_at DESC
    LIMIT 1;
    IF FOUND AND v_request.cab_notice_shown AND v_request.share_notice_shown
       AND v_request.origin = NEW.origin AND v_request.destination = NEW.destination
       AND v_request.origin_lat IS NOT DISTINCT FROM NEW.origin_lat
       AND v_request.origin_lng IS NOT DISTINCT FROM NEW.origin_lng
       AND v_request.destination_lat IS NOT DISTINCT FROM NEW.destination_lat
       AND v_request.destination_lng IS NOT DISTINCT FROM NEW.destination_lng THEN
        NEW.cab_notice_shown := true;
    END IF;
    RETURN NEW;
END;
$$;
CREATE TRIGGER ride_members_copy_share_notice_for_cab
BEFORE INSERT ON public.ride_members
FOR EACH ROW EXECUTE FUNCTION public.copy_request_cab_notice_to_member();
REVOKE ALL ON FUNCTION public.copy_request_cab_notice_to_member() FROM PUBLIC, anon, authenticated;
--rollback DROP TRIGGER ride_members_copy_share_notice_for_cab ON public.ride_members;
--rollback DROP FUNCTION public.copy_request_cab_notice_to_member();
--rollback ALTER TABLE public.ride_members DROP COLUMN cab_notice_shown;
--rollback ALTER TABLE public.ride_requests DROP COLUMN cab_notice_shown;

--changeset vroam:067-request-with-cab-notice splitStatements:false
--comment: request_to_join_with_shared_locations plus whether the notice mentioned copying and cab apps; the flag is saved only on a pending request this call creates, and only with the sharing notice.
CREATE FUNCTION public.request_to_join_with_cab_notice(
    p_client_request_id uuid,
    p_ride_id uuid,
    p_origin text,
    p_destination text,
    p_origin_lat double precision,
    p_origin_lng double precision,
    p_destination_lat double precision,
    p_destination_lng double precision,
    p_share_notice_shown boolean,
    p_cab_notice_shown boolean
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
    FROM public.request_to_join_with_shared_locations(
        p_client_request_id, p_ride_id, p_origin, p_destination,
        p_origin_lat, p_origin_lng, p_destination_lat, p_destination_lng,
        p_share_notice_shown
    ) j;

    -- As in changeset 057: requested_at = now() only for a request inserted by this call, so a
    -- retry or an earlier pending request keeps the flag it had.
    IF v_status = 'pending' AND p_share_notice_shown IS TRUE AND p_cab_notice_shown IS TRUE THEN
        UPDATE public.ride_requests rr
        SET cab_notice_shown = true
        WHERE rr.id = v_request_id AND rr.user_id = v_user_id AND rr.status = 'pending'
          AND rr.share_notice_shown AND rr.requested_at = now();
    END IF;
    RETURN QUERY SELECT v_request_id, v_status;
END;
$$;
REVOKE ALL ON FUNCTION public.request_to_join_with_cab_notice(uuid, uuid, text, text, double precision, double precision, double precision, double precision, boolean, boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.request_to_join_with_cab_notice(uuid, uuid, text, text, double precision, double precision, double precision, double precision, boolean, boolean) TO authenticated;
--rollback DROP FUNCTION public.request_to_join_with_cab_notice(uuid, uuid, text, text, double precision, double precision, double precision, double precision, boolean, boolean);

--changeset vroam:068-get-ride-cab-locations splitStatements:false
--comment: For the ride's creator while the ride is open, locked or in_progress: the ride's start and end and accepted riders' places, with coordinates only for pins set with both notices.

-- Rows, only for the creator and only while the ride is open, locked or in_progress (anyone
-- else, or another status, gets no rows):
--   place_kind   'ride' (first row: the ride's own start and end) or 'rider'
--   entry_id     the ride id, or the rider's seat id
--   display_name the rider's name (null for the ride row), for the sheet only
--   pickup / dropoff and their coordinates: the ride's origin and destination for the ride
--                row; a rider's pickup and drop-off, with coordinates only when the rider's
--                seat has share_notice_shown and cab_notice_shown.
CREATE FUNCTION public.get_ride_cab_locations(p_ride_id uuid)
RETURNS TABLE (
    place_kind text,
    entry_id uuid,
    display_name text,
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
BEGIN
    IF v_user_id IS NULL THEN
        RAISE EXCEPTION 'Not signed in' USING ERRCODE = '28000';
    END IF;
    SELECT * INTO v_ride FROM public.rides r WHERE r.id = p_ride_id;
    IF NOT FOUND OR v_ride.creator_id <> v_user_id
       OR v_ride.status NOT IN ('open', 'locked', 'in_progress') THEN
        RETURN;
    END IF;

    RETURN QUERY
    SELECT 'ride'::text, v_ride.id, NULL::text, v_ride.origin, v_ride.destination,
           v_ride.origin_lat::float8, v_ride.origin_lng::float8,
           v_ride.destination_lat::float8, v_ride.destination_lng::float8;

    RETURN QUERY
    SELECT 'rider'::text, m.id, p.display_name, m.origin, m.destination,
           CASE WHEN m.share_notice_shown AND m.cab_notice_shown THEN m.origin_lat::float8 END,
           CASE WHEN m.share_notice_shown AND m.cab_notice_shown THEN m.origin_lng::float8 END,
           CASE WHEN m.share_notice_shown AND m.cab_notice_shown THEN m.destination_lat::float8 END,
           CASE WHEN m.share_notice_shown AND m.cab_notice_shown THEN m.destination_lng::float8 END
    FROM public.ride_members m
    JOIN public.profiles p ON p.id = m.user_id
    WHERE m.ride_id = v_ride.id AND m.status = 'active' AND m.user_id <> v_ride.creator_id
    ORDER BY m.joined_at, m.id;
END;
$$;
REVOKE ALL ON FUNCTION public.get_ride_cab_locations(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_ride_cab_locations(uuid) TO authenticated;
--rollback DROP FUNCTION public.get_ride_cab_locations(uuid);
