--liquibase formatted sql

-- VROAM-23: every new ride and seat request needs an exact start/end or pickup/drop-off
-- pinned on the map (decision log #26, docs/MAP_LOCATIONS.md#exact-places-required-vroam-23).
--
--   069  create_ride_with_locations: both pins are required (VRG01). It hands them to the
--        insert through a transaction-local setting, so the ride row has them from the start.
--   070  request_to_join_with_locations: the same for seat requests. The VROAM-18 and VROAM-22
--        request functions call this one, so they get the same rule.
--   071  A BEFORE INSERT trigger on rides and ride_requests refuses any new row without a
--        complete, valid pair for both places (VRG01, "Please update VROAM"). This closes the
--        older create_ride and request_to_join (and any other way in, operator SQL included).
--   072  delete_account cancels pending requests and clears their pins in one UPDATE. Clearing
--        them in a second UPDATE (changeset 054's trigger) re-checks the row's ride reference,
--        which deadlocks with the creator accepting that request; with every request pinned,
--        that race would no longer be rare.
--
-- Nothing changes for existing rows: the trigger runs on INSERT only, so account deletion
-- can still clear coordinates and old rows keep working. Retries return the first result
-- before any insert. A refused call is rolled back whole, so nothing is partly saved. The
-- coordinate columns stay nullable. Seats (ride_members) are unchanged: they come only from
-- accepting a request or posting a ride.
--
-- Rollbacks of 069, 070 and 072 restore the changelog 016 and 014 functions; their bodies
-- contain ';', so those changesets use rollbackSplitStatements:false.

--changeset vroam:069-create-ride-requires-pins splitStatements:false rollbackSplitStatements:false
--comment: create_ride_with_locations requires both pins and hands them to the ride insert (the changeset 071 check).
CREATE OR REPLACE FUNCTION public.create_ride_with_locations(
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
    IF p_origin_lat IS NULL OR p_origin_lng IS NULL
       OR p_destination_lat IS NULL OR p_destination_lng IS NULL THEN
        RAISE EXCEPTION 'Please update VROAM: a new ride needs its start and end pinned on the map'
            USING ERRCODE = 'VRG01';
    END IF;
    IF NOT public.is_valid_point(p_origin_lat, p_origin_lng)
       OR NOT public.is_valid_point(p_destination_lat, p_destination_lng) THEN
        RAISE EXCEPTION 'Locations need both latitude (-90 to 90) and longitude (-180 to 180)'
            USING ERRCODE = 'VRG01';
    END IF;

    -- Read by the changeset 071 trigger when create_ride inserts the ride (this transaction
    -- only). A retry that returns an earlier ride inserts nothing.
    PERFORM set_config('vroam.new_place_pins',
        concat_ws(',', p_origin_lat, p_origin_lng, p_destination_lat, p_destination_lng), true);
    v_ride_id := public.create_ride(
        p_client_request_id, p_origin, p_destination, p_departure_time, p_seats_limit,
        p_ride_type, p_split_method, p_meeting_point, p_notes, p_community_ids
    );
    PERFORM set_config('vroam.new_place_pins', '', true);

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
--rollback CREATE OR REPLACE FUNCTION public.create_ride_with_locations(
--rollback     p_client_request_id uuid,
--rollback     p_origin text,
--rollback     p_destination text,
--rollback     p_departure_time timestamptz,
--rollback     p_seats_limit integer,
--rollback     p_ride_type text,
--rollback     p_split_method text,
--rollback     p_meeting_point text,
--rollback     p_notes text,
--rollback     p_community_ids uuid[],
--rollback     p_origin_lat double precision,
--rollback     p_origin_lng double precision,
--rollback     p_destination_lat double precision,
--rollback     p_destination_lng double precision
--rollback )
--rollback RETURNS uuid
--rollback LANGUAGE plpgsql
--rollback SECURITY DEFINER
--rollback SET search_path = ''
--rollback AS $$
--rollback DECLARE
--rollback     v_user_id uuid := auth.uid();
--rollback     v_ride_id uuid;
--rollback BEGIN
--rollback     IF v_user_id IS NULL THEN
--rollback         RAISE EXCEPTION 'Not signed in' USING ERRCODE = '28000';
--rollback     END IF;
--rollback     IF NOT public.is_valid_point(p_origin_lat, p_origin_lng)
--rollback        OR NOT public.is_valid_point(p_destination_lat, p_destination_lng) THEN
--rollback         RAISE EXCEPTION 'Locations need both latitude (-90 to 90) and longitude (-180 to 180)'
--rollback             USING ERRCODE = 'VRG01';
--rollback     END IF;
--rollback     v_ride_id := public.create_ride(
--rollback         p_client_request_id, p_origin, p_destination, p_departure_time, p_seats_limit,
--rollback         p_ride_type, p_split_method, p_meeting_point, p_notes, p_community_ids
--rollback     );
--rollback     UPDATE public.rides r
--rollback     SET origin_lat = p_origin_lat, origin_lng = p_origin_lng,
--rollback         destination_lat = p_destination_lat, destination_lng = p_destination_lng
--rollback     WHERE r.id = v_ride_id AND r.creator_id = v_user_id AND r.created_at = now();
--rollback     IF FOUND THEN
--rollback         UPDATE public.ride_members m
--rollback         SET origin_lat = p_origin_lat, origin_lng = p_origin_lng,
--rollback             destination_lat = p_destination_lat, destination_lng = p_destination_lng
--rollback         WHERE m.ride_id = v_ride_id AND m.user_id = v_user_id AND m.status = 'active';
--rollback     END IF;
--rollback     RETURN v_ride_id;
--rollback END;
--rollback $$;

--changeset vroam:070-request-requires-pins splitStatements:false rollbackSplitStatements:false
--comment: request_to_join_with_locations (and the request functions built on it) requires both pins and hands them to the request insert.
CREATE OR REPLACE FUNCTION public.request_to_join_with_locations(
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
    IF p_origin_lat IS NULL OR p_origin_lng IS NULL
       OR p_destination_lat IS NULL OR p_destination_lng IS NULL THEN
        RAISE EXCEPTION 'Please update VROAM: a seat request needs your pickup and drop-off pinned on the map'
            USING ERRCODE = 'VRG01';
    END IF;
    IF NOT public.is_valid_point(p_origin_lat, p_origin_lng)
       OR NOT public.is_valid_point(p_destination_lat, p_destination_lng) THEN
        RAISE EXCEPTION 'Locations need both latitude (-90 to 90) and longitude (-180 to 180)'
            USING ERRCODE = 'VRG01';
    END IF;

    -- Read by the changeset 071 trigger when request_to_join inserts the request (this
    -- transaction only). A retry, or an existing pending request, inserts nothing.
    PERFORM set_config('vroam.new_place_pins',
        concat_ws(',', p_origin_lat, p_origin_lng, p_destination_lat, p_destination_lng), true);
    SELECT j.request_id, j.status INTO v_request_id, v_status
    FROM public.request_to_join(p_client_request_id, p_ride_id, p_origin, p_destination) j;
    PERFORM set_config('vroam.new_place_pins', '', true);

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
--rollback CREATE OR REPLACE FUNCTION public.request_to_join_with_locations(
--rollback     p_client_request_id uuid,
--rollback     p_ride_id uuid,
--rollback     p_origin text,
--rollback     p_destination text,
--rollback     p_origin_lat double precision,
--rollback     p_origin_lng double precision,
--rollback     p_destination_lat double precision,
--rollback     p_destination_lng double precision
--rollback )
--rollback RETURNS TABLE (request_id uuid, status text)
--rollback LANGUAGE plpgsql
--rollback SECURITY DEFINER
--rollback SET search_path = ''
--rollback AS $$
--rollback #variable_conflict use_column
--rollback DECLARE
--rollback     v_user_id uuid := auth.uid();
--rollback     v_request_id uuid;
--rollback     v_status text;
--rollback BEGIN
--rollback     IF v_user_id IS NULL THEN
--rollback         RAISE EXCEPTION 'Not signed in' USING ERRCODE = '28000';
--rollback     END IF;
--rollback     IF NOT public.is_valid_point(p_origin_lat, p_origin_lng)
--rollback        OR NOT public.is_valid_point(p_destination_lat, p_destination_lng) THEN
--rollback         RAISE EXCEPTION 'Locations need both latitude (-90 to 90) and longitude (-180 to 180)'
--rollback             USING ERRCODE = 'VRG01';
--rollback     END IF;
--rollback     SELECT j.request_id, j.status INTO v_request_id, v_status
--rollback     FROM public.request_to_join(p_client_request_id, p_ride_id, p_origin, p_destination) j;
--rollback     IF v_status = 'pending' THEN
--rollback         UPDATE public.ride_requests rr
--rollback         SET origin_lat = p_origin_lat, origin_lng = p_origin_lng,
--rollback             destination_lat = p_destination_lat, destination_lng = p_destination_lng
--rollback         WHERE rr.id = v_request_id AND rr.user_id = v_user_id AND rr.status = 'pending'
--rollback           AND rr.requested_at = now();
--rollback     END IF;
--rollback     RETURN QUERY SELECT v_request_id, v_status;
--rollback END;
--rollback $$;

--changeset vroam:071-require-place-pins-on-insert splitStatements:false
--comment: Refuse any new ride or seat request without both places pinned (complete, in-range pairs). Insert only: existing rows are untouched.
CREATE FUNCTION public.require_new_place_pins()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_pins text := current_setting('vroam.new_place_pins', true);
    v_parts text[];
BEGIN
    -- Pins handed over by create_ride_with_locations or request_to_join_with_locations.
    IF v_pins IS NOT NULL AND v_pins <> ''
       AND NEW.origin_lat IS NULL AND NEW.origin_lng IS NULL
       AND NEW.destination_lat IS NULL AND NEW.destination_lng IS NULL THEN
        v_parts := string_to_array(v_pins, ',');
        IF array_length(v_parts, 1) = 4 THEN
            NEW.origin_lat := v_parts[1]::double precision;
            NEW.origin_lng := v_parts[2]::double precision;
            NEW.destination_lat := v_parts[3]::double precision;
            NEW.destination_lng := v_parts[4]::double precision;
        END IF;
    END IF;
    IF NEW.origin_lat IS NULL OR NEW.origin_lng IS NULL
       OR NEW.destination_lat IS NULL OR NEW.destination_lng IS NULL
       OR NOT public.is_valid_point(NEW.origin_lat::double precision, NEW.origin_lng::double precision)
       OR NOT public.is_valid_point(NEW.destination_lat::double precision, NEW.destination_lng::double precision) THEN
        RAISE EXCEPTION 'Please update VROAM: new rides and seat requests need both places pinned on the map'
            USING ERRCODE = 'VRG01';
    END IF;
    RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.require_new_place_pins() FROM PUBLIC, anon, authenticated;
CREATE TRIGGER rides_require_place_pins
BEFORE INSERT ON public.rides
FOR EACH ROW EXECUTE FUNCTION public.require_new_place_pins();
CREATE TRIGGER ride_requests_require_place_pins
BEFORE INSERT ON public.ride_requests
FOR EACH ROW EXECUTE FUNCTION public.require_new_place_pins();
--rollback DROP TRIGGER ride_requests_require_place_pins ON public.ride_requests;
--rollback DROP TRIGGER rides_require_place_pins ON public.rides;
--rollback DROP FUNCTION public.require_new_place_pins();

--changeset vroam:072-account-deletion-clears-request-pins-once splitStatements:false rollbackSplitStatements:false
--comment: delete_account cancels pending requests and clears their pins in one UPDATE, so deleting an account cannot deadlock with the creator accepting that request.
CREATE OR REPLACE FUNCTION public.delete_account(p_user_id uuid, p_source text)
RETURNS text
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_blockers text[];
    v_requests integer;
    v_memberships integer;
    v_notifications integer;
BEGIN
    IF p_source IS NULL OR p_source NOT IN ('app', 'email') THEN
        RAISE EXCEPTION 'Unknown deletion source' USING ERRCODE = '22023';
    END IF;
    -- Lock order: first the rows other workflows lock before the profile (a seat acceptance
    -- locks the request, then the profiles; a staff decision locks the membership, then the
    -- profile), so deleting can't deadlock with them; then the profile. The account status
    -- trigger (changelog 012) locks the profile before any new ride, seat or join, so those
    -- either finish first (and show up as blockers below) or wait and then see 'blocked'.
    PERFORM 1 FROM public.ride_requests q
    WHERE q.user_id = p_user_id AND q.status = 'pending' ORDER BY q.id FOR UPDATE;
    PERFORM 1 FROM public.community_members m
    WHERE m.user_id = p_user_id AND m.status IN ('pending', 'active') ORDER BY m.id FOR UPDATE;
    PERFORM 1 FROM public.profiles p WHERE p.id = p_user_id FOR UPDATE;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'No VROAM profile for this account' USING ERRCODE = 'VRD01';
    END IF;

    -- New statements after the locks: they see anything committed while we waited.
    IF EXISTS (SELECT 1 FROM public.account_deletions d WHERE d.user_id = p_user_id) THEN
        RAISE EXCEPTION 'This account has already been deleted' USING ERRCODE = 'VRD04';
    END IF;
    IF EXISTS (SELECT 1 FROM public.admin_roles r WHERE r.user_id = p_user_id) THEN
        RAISE EXCEPTION 'Admin accounts can''t be deleted' USING ERRCODE = 'VRD03';
    END IF;
    v_blockers := public.account_deletion_blockers(p_user_id);
    IF cardinality(v_blockers) > 0 THEN
        RAISE EXCEPTION 'Finish your rides and payments first'
            USING ERRCODE = 'VRD02', HINT = array_to_string(v_blockers, ',');
    END IF;

    UPDATE public.profiles p
    SET display_name = 'Deleted user', profile_photo_url = NULL, status = 'blocked'
    WHERE p.id = p_user_id;
    UPDATE public.user_private_details u SET phone = NULL, upi_id = NULL WHERE u.user_id = p_user_id;

    -- Cancelling also clears the pins (changelog 020): one UPDATE per row, because a second
    -- update of a row this transaction already changed re-checks its ride reference, which
    -- waits on a creator accepting that request and deadlocks (they lock the ride, then the
    -- request). The account_deletions trigger (changeset 054) then clears the rest.
    UPDATE public.ride_requests q SET status = 'cancelled', responded_at = now(),
        origin_lat = NULL, origin_lng = NULL, destination_lat = NULL, destination_lng = NULL
    WHERE q.user_id = p_user_id AND q.status = 'pending';
    GET DIAGNOSTICS v_requests = ROW_COUNT;

    WITH current AS (
        SELECT x.id, x.status FROM public.community_members x
        WHERE x.user_id = p_user_id AND x.status IN ('pending', 'active')
        FOR UPDATE
    ), ended AS (
        UPDATE public.community_members m SET status = 'left', left_at = now()
        FROM current c
        WHERE m.id = c.id
        RETURNING m.id, c.status AS from_status
    )
    INSERT INTO public.community_membership_events (membership_id, from_status, to_status, actor_id)
    SELECT e.id, e.from_status, 'left', p_user_id FROM ended e;
    GET DIAGNOSTICS v_memberships = ROW_COUNT;

    DELETE FROM public.notifications n WHERE n.user_id = p_user_id;
    GET DIAGNOSTICS v_notifications = ROW_COUNT;

    INSERT INTO public.account_deletions
        (user_id, source, withdrawn_requests, ended_memberships, cleared_notifications)
    VALUES (p_user_id, p_source, v_requests, v_memberships, v_notifications);

    -- Supabase Auth sign-in data (UNTESTED on Supabase; see the header). The auth.users row
    -- stays because profiles reference it; it is emptied and banned.
    DELETE FROM auth.refresh_tokens t WHERE t.user_id = p_user_id::text;
    DELETE FROM auth.sessions s WHERE s.user_id = p_user_id;
    DELETE FROM auth.identities i WHERE i.user_id = p_user_id;
    UPDATE auth.users u
    SET email = NULL,
        phone = NULL,
        email_confirmed_at = NULL,
        phone_confirmed_at = NULL,
        raw_user_meta_data = '{}'::jsonb,
        banned_until = 'infinity',
        updated_at = now()
    WHERE u.id = p_user_id;

    RETURN 'deleted';
END;
$$;
--rollback CREATE OR REPLACE FUNCTION public.delete_account(p_user_id uuid, p_source text)
--rollback RETURNS text
--rollback LANGUAGE plpgsql
--rollback SECURITY DEFINER
--rollback SET search_path = ''
--rollback AS $$
--rollback DECLARE
--rollback     v_blockers text[];
--rollback     v_requests integer;
--rollback     v_memberships integer;
--rollback     v_notifications integer;
--rollback BEGIN
--rollback     IF p_source IS NULL OR p_source NOT IN ('app', 'email') THEN
--rollback         RAISE EXCEPTION 'Unknown deletion source' USING ERRCODE = '22023';
--rollback     END IF;
--rollback     -- Lock order: first the rows other workflows lock before the profile (a seat acceptance
--rollback     -- locks the request, then the profiles; a staff decision locks the membership, then the
--rollback     -- profile), so deleting can't deadlock with them; then the profile. The account status
--rollback     -- trigger (changelog 012) locks the profile before any new ride, seat or join, so those
--rollback     -- either finish first (and show up as blockers below) or wait and then see 'blocked'.
--rollback     PERFORM 1 FROM public.ride_requests q
--rollback     WHERE q.user_id = p_user_id AND q.status = 'pending' ORDER BY q.id FOR UPDATE;
--rollback     PERFORM 1 FROM public.community_members m
--rollback     WHERE m.user_id = p_user_id AND m.status IN ('pending', 'active') ORDER BY m.id FOR UPDATE;
--rollback     PERFORM 1 FROM public.profiles p WHERE p.id = p_user_id FOR UPDATE;
--rollback     IF NOT FOUND THEN
--rollback         RAISE EXCEPTION 'No VROAM profile for this account' USING ERRCODE = 'VRD01';
--rollback     END IF;
--rollback     -- New statements after the locks: they see anything committed while we waited.
--rollback     IF EXISTS (SELECT 1 FROM public.account_deletions d WHERE d.user_id = p_user_id) THEN
--rollback         RAISE EXCEPTION 'This account has already been deleted' USING ERRCODE = 'VRD04';
--rollback     END IF;
--rollback     IF EXISTS (SELECT 1 FROM public.admin_roles r WHERE r.user_id = p_user_id) THEN
--rollback         RAISE EXCEPTION 'Admin accounts can''t be deleted' USING ERRCODE = 'VRD03';
--rollback     END IF;
--rollback     v_blockers := public.account_deletion_blockers(p_user_id);
--rollback     IF cardinality(v_blockers) > 0 THEN
--rollback         RAISE EXCEPTION 'Finish your rides and payments first'
--rollback             USING ERRCODE = 'VRD02', HINT = array_to_string(v_blockers, ',');
--rollback     END IF;
--rollback     UPDATE public.profiles p
--rollback     SET display_name = 'Deleted user', profile_photo_url = NULL, status = 'blocked'
--rollback     WHERE p.id = p_user_id;
--rollback     UPDATE public.user_private_details u SET phone = NULL, upi_id = NULL WHERE u.user_id = p_user_id;
--rollback     UPDATE public.ride_requests q SET status = 'cancelled', responded_at = now()
--rollback     WHERE q.user_id = p_user_id AND q.status = 'pending';
--rollback     GET DIAGNOSTICS v_requests = ROW_COUNT;
--rollback     WITH current AS (
--rollback         SELECT x.id, x.status FROM public.community_members x
--rollback         WHERE x.user_id = p_user_id AND x.status IN ('pending', 'active')
--rollback         FOR UPDATE
--rollback     ), ended AS (
--rollback         UPDATE public.community_members m SET status = 'left', left_at = now()
--rollback         FROM current c
--rollback         WHERE m.id = c.id
--rollback         RETURNING m.id, c.status AS from_status
--rollback     )
--rollback     INSERT INTO public.community_membership_events (membership_id, from_status, to_status, actor_id)
--rollback     SELECT e.id, e.from_status, 'left', p_user_id FROM ended e;
--rollback     GET DIAGNOSTICS v_memberships = ROW_COUNT;
--rollback     DELETE FROM public.notifications n WHERE n.user_id = p_user_id;
--rollback     GET DIAGNOSTICS v_notifications = ROW_COUNT;
--rollback     INSERT INTO public.account_deletions
--rollback         (user_id, source, withdrawn_requests, ended_memberships, cleared_notifications)
--rollback     VALUES (p_user_id, p_source, v_requests, v_memberships, v_notifications);
--rollback     -- Supabase Auth sign-in data (UNTESTED on Supabase; see the header). The auth.users row
--rollback     -- stays because profiles reference it; it is emptied and banned.
--rollback     DELETE FROM auth.refresh_tokens t WHERE t.user_id = p_user_id::text;
--rollback     DELETE FROM auth.sessions s WHERE s.user_id = p_user_id;
--rollback     DELETE FROM auth.identities i WHERE i.user_id = p_user_id;
--rollback     UPDATE auth.users u
--rollback     SET email = NULL,
--rollback         phone = NULL,
--rollback         email_confirmed_at = NULL,
--rollback         phone_confirmed_at = NULL,
--rollback         raw_user_meta_data = '{}'::jsonb,
--rollback         banned_until = 'infinity',
--rollback         updated_at = now()
--rollback     WHERE u.id = p_user_id;
--rollback     RETURN 'deleted';
--rollback END;
--rollback $$;
