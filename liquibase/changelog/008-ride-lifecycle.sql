--liquibase formatted sql

-- Task 07: ride lobby and lifecycle controls.
--
--   * Ride status rules (rides_check from changelog 001 keeps started_at/completed_at
--     consistent with status):
--       open                accepting requests; the creator and accepted riders hold seats
--       locked              every seat is taken but the ride has not started (started_at null)
--       in_progress         started by the creator (started_at set)
--       awaiting_settlement fare and shares committed (Task 08)
--       completed           ended (completed_at set)
--       cancelled           cancelled by the creator before start; history kept
--   * Clients still never write rides, ride_members, ride_requests or notifications directly.
--     Every change below is one SECURITY DEFINER function acting as auth.uid() that locks the
--     ride row FOR UPDATE first (the same lock join decisions take), re-checks the current
--     state, makes all row changes and writes the notifications in one transaction, so a
--     failed or refused call leaves nothing behind and a start can never interleave with an
--     acceptance:
--       start_ride          creator: open|locked -> in_progress, started_at = now(); remaining
--                           seats close (no further requests or acceptances); pending requests
--                           are closed; accepted riders and closed requesters are notified
--       leave_ride          accepted rider: before start only; membership -> cancelled with
--                           left_at; a locked ride reopens; the creator is notified
--       remove_ride_member  creator: before start only; membership -> removed with left_at; a
--                           locked ride reopens; the removed rider is notified and can't
--                           request this ride again
--       cancel_ride         creator: open|locked only; ride -> cancelled; pending requests are
--                           closed; accepted riders and pending requesters are notified. Rider
--                           memberships are kept as they were (history); no fare or payment
--                           rows exist or are created, so nothing is due.
--     Repeating a call that already took effect returns the persisted state without writing
--     a second notification.
--   * Read functions: list_ride_members (creator's lobby: active members, creator first) and
--     get_my_ride_membership (the caller's own latest membership on a ride, so a rider who
--     left or was removed still sees what happened).
--   * request_to_join and respond_to_join_request (changelog 007) are replaced so that the
--     acceptance that fills the last seat moves the ride to locked in the same transaction,
--     a locked ride refuses new requests and acceptances as full (VRQ06), and a removed rider
--     can't request the ride again (VRQ11). Each rollback restores the changelog 007 body.
--   * list_community_rides (changelog 006) is replaced so a locked ride stays in the feed as
--     full and not joinable, as full rides were listed before rides could lock (decision log
--     #10); started, cancelled and departed rides still leave the feed. Its rollback restores
--     the changelog 006 body.
--
-- Error codes:
--   VRL01 the ride has started, ended or been cancelled   VRL02 the creator can't leave or
--   remove themselves                                     VRL03 not a rider on this ride
--   VRL04 the rider already left                          VRQ11 removed from this ride
--   VRR10 ride not found or not yours

--changeset vroam:026-ride-lifecycle-functions splitStatements:false
--comment: start_ride, leave_ride, remove_ride_member and cancel_ride (each one transaction under the ride row lock), plus list_ride_members and get_my_ride_membership.
CREATE FUNCTION public.start_ride(p_ride_id uuid)
RETURNS text
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_user_id uuid := auth.uid();
    v_ride public.rides%ROWTYPE;
    v_creator_name text;
BEGIN
    IF v_user_id IS NULL THEN
        RAISE EXCEPTION 'Not signed in' USING ERRCODE = '28000';
    END IF;
    SELECT * INTO v_ride FROM public.rides r
    WHERE r.id = p_ride_id AND r.creator_id = v_user_id
    FOR UPDATE;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'Ride not found' USING ERRCODE = 'VRR10';
    END IF;
    IF v_ride.status = 'in_progress' THEN
        RETURN 'in_progress';
    END IF;
    IF v_ride.status NOT IN ('open', 'locked') THEN
        RAISE EXCEPTION 'This ride is already %', v_ride.status USING ERRCODE = 'VRL01';
    END IF;
    SELECT p.display_name INTO v_creator_name FROM public.profiles p WHERE p.id = v_user_id;

    -- Status and timestamp change together (rides_check requires both or neither).
    UPDATE public.rides SET status = 'in_progress', started_at = now() WHERE id = v_ride.id;

    INSERT INTO public.notifications (user_id, type, title, message, entity_type, entity_id)
    SELECT m.user_id, 'ride_started', 'Ride started',
           v_creator_name || ' started the ride to ' || v_ride.destination || '.',
           'ride', v_ride.id
    FROM public.ride_members m
    WHERE m.ride_id = v_ride.id AND m.status = 'active' AND m.user_id <> v_ride.creator_id;

    -- Remaining seats are closed, so requests still waiting can no longer be accepted.
    WITH closed AS (
        UPDATE public.ride_requests rr SET status = 'cancelled', responded_at = now()
        WHERE rr.ride_id = v_ride.id AND rr.status = 'pending'
        RETURNING rr.id, rr.user_id
    )
    INSERT INTO public.notifications (user_id, type, title, message, entity_type, entity_id)
    SELECT c.user_id, 'join_request_closed', 'Request closed',
           'The ride to ' || v_ride.destination || ' has started, so your request was closed. No seat was reserved and you don''t owe anything.',
           'ride_request', c.id
    FROM closed c;

    RETURN 'in_progress';
END;
$$;

CREATE FUNCTION public.leave_ride(p_ride_id uuid)
RETURNS text
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_user_id uuid := auth.uid();
    v_ride public.rides%ROWTYPE;
    v_member public.ride_members%ROWTYPE;
    v_rider_name text;
    v_filled bigint;
BEGIN
    IF v_user_id IS NULL THEN
        RAISE EXCEPTION 'Not signed in' USING ERRCODE = '28000';
    END IF;
    SELECT * INTO v_ride FROM public.rides r WHERE r.id = p_ride_id FOR UPDATE;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'Ride not found' USING ERRCODE = 'VRR10';
    END IF;
    IF v_ride.creator_id = v_user_id THEN
        RAISE EXCEPTION 'The creator can''t leave their own ride; cancel it instead'
            USING ERRCODE = 'VRL02';
    END IF;

    -- The caller's current seat, or else their latest membership (a retry reports it).
    SELECT * INTO v_member FROM public.ride_members m
    WHERE m.ride_id = v_ride.id AND m.user_id = v_user_id
    ORDER BY (m.status = 'active') DESC, m.joined_at DESC, m.id DESC
    LIMIT 1
    FOR UPDATE;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'You''re not a rider on this ride' USING ERRCODE = 'VRL03';
    END IF;
    IF v_member.status IN ('cancelled', 'removed') THEN
        RETURN v_member.status;
    END IF;
    IF v_member.status <> 'active' OR v_ride.status NOT IN ('open', 'locked') THEN
        RAISE EXCEPTION 'This ride is already %', v_ride.status USING ERRCODE = 'VRL01';
    END IF;

    UPDATE public.ride_members SET status = 'cancelled', left_at = now() WHERE id = v_member.id;
    SELECT count(*) INTO v_filled FROM public.ride_members m
    WHERE m.ride_id = v_ride.id AND m.status = 'active';
    IF v_ride.status = 'locked' AND v_filled < v_ride.seats_limit THEN
        UPDATE public.rides SET status = 'open' WHERE id = v_ride.id;
    END IF;

    SELECT p.display_name INTO v_rider_name FROM public.profiles p WHERE p.id = v_user_id;
    INSERT INTO public.notifications (user_id, type, title, message, entity_type, entity_id)
    VALUES (
        v_ride.creator_id, 'ride_member_left', 'A rider left',
        v_rider_name || ' left your ride to ' || v_ride.destination || '. Their seat is open again.',
        'ride', v_ride.id
    );
    RETURN 'cancelled';
END;
$$;

CREATE FUNCTION public.remove_ride_member(p_member_id uuid)
RETURNS text
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_user_id uuid := auth.uid();
    v_ride_id uuid;
    v_ride public.rides%ROWTYPE;
    v_member public.ride_members%ROWTYPE;
    v_creator_name text;
    v_filled bigint;
BEGIN
    IF v_user_id IS NULL THEN
        RAISE EXCEPTION 'Not signed in' USING ERRCODE = '28000';
    END IF;
    SELECT m.ride_id INTO v_ride_id FROM public.ride_members m WHERE m.id = p_member_id;
    -- Lock order: ride, then membership, as in every other ride change.
    SELECT * INTO v_ride FROM public.rides r
    WHERE r.id = v_ride_id AND r.creator_id = v_user_id
    FOR UPDATE;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'Rider not found' USING ERRCODE = 'VRR10';
    END IF;
    SELECT * INTO v_member FROM public.ride_members m
    WHERE m.id = p_member_id AND m.ride_id = v_ride.id
    FOR UPDATE;
    IF v_member.user_id = v_ride.creator_id THEN
        RAISE EXCEPTION 'The creator can''t remove themselves; cancel the ride instead'
            USING ERRCODE = 'VRL02';
    END IF;
    IF v_member.status = 'removed' THEN
        RETURN 'removed';
    END IF;
    IF v_member.status = 'cancelled' THEN
        RAISE EXCEPTION 'This rider already left' USING ERRCODE = 'VRL04';
    END IF;
    IF v_member.status <> 'active' OR v_ride.status NOT IN ('open', 'locked') THEN
        RAISE EXCEPTION 'This ride is already %', v_ride.status USING ERRCODE = 'VRL01';
    END IF;

    UPDATE public.ride_members SET status = 'removed', left_at = now() WHERE id = v_member.id;
    SELECT count(*) INTO v_filled FROM public.ride_members m
    WHERE m.ride_id = v_ride.id AND m.status = 'active';
    IF v_ride.status = 'locked' AND v_filled < v_ride.seats_limit THEN
        UPDATE public.rides SET status = 'open' WHERE id = v_ride.id;
    END IF;

    SELECT p.display_name INTO v_creator_name FROM public.profiles p WHERE p.id = v_user_id;
    INSERT INTO public.notifications (user_id, type, title, message, entity_type, entity_id)
    VALUES (
        v_member.user_id, 'ride_member_removed', 'Removed from ride',
        v_creator_name || ' removed you from the ride to ' || v_ride.destination || '. You don''t owe anything.',
        'ride', v_ride.id
    );
    RETURN 'removed';
END;
$$;

CREATE FUNCTION public.cancel_ride(p_ride_id uuid)
RETURNS text
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_user_id uuid := auth.uid();
    v_ride public.rides%ROWTYPE;
    v_creator_name text;
BEGIN
    IF v_user_id IS NULL THEN
        RAISE EXCEPTION 'Not signed in' USING ERRCODE = '28000';
    END IF;
    SELECT * INTO v_ride FROM public.rides r
    WHERE r.id = p_ride_id AND r.creator_id = v_user_id
    FOR UPDATE;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'Ride not found' USING ERRCODE = 'VRR10';
    END IF;
    IF v_ride.status = 'cancelled' THEN
        RETURN 'cancelled';
    END IF;
    IF v_ride.status NOT IN ('open', 'locked') THEN
        RAISE EXCEPTION 'This ride is already %', v_ride.status USING ERRCODE = 'VRL01';
    END IF;
    SELECT p.display_name INTO v_creator_name FROM public.profiles p WHERE p.id = v_user_id;

    UPDATE public.rides SET status = 'cancelled' WHERE id = v_ride.id;

    INSERT INTO public.notifications (user_id, type, title, message, entity_type, entity_id)
    SELECT m.user_id, 'ride_cancelled', 'Ride cancelled',
           v_creator_name || ' cancelled the ride to ' || v_ride.destination || '. No payment is due.',
           'ride', v_ride.id
    FROM public.ride_members m
    WHERE m.ride_id = v_ride.id AND m.status = 'active' AND m.user_id <> v_ride.creator_id;

    WITH closed AS (
        UPDATE public.ride_requests rr SET status = 'cancelled', responded_at = now()
        WHERE rr.ride_id = v_ride.id AND rr.status = 'pending'
        RETURNING rr.id, rr.user_id
    )
    INSERT INTO public.notifications (user_id, type, title, message, entity_type, entity_id)
    SELECT c.user_id, 'ride_cancelled', 'Ride cancelled',
           v_creator_name || ' cancelled the ride to ' || v_ride.destination || '. Your request was closed and no payment is due.',
           'ride_request', c.id
    FROM closed c;

    RETURN 'cancelled';
END;
$$;

-- Creator's lobby: active members, creator first, then in the order they joined.
CREATE FUNCTION public.list_ride_members(p_ride_id uuid)
RETURNS TABLE (
    id uuid,
    display_name text,
    photo_url text,
    origin text,
    destination text,
    is_creator boolean,
    joined_at timestamptz
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_creator_id uuid;
BEGIN
    IF auth.uid() IS NULL THEN
        RAISE EXCEPTION 'Not signed in' USING ERRCODE = '28000';
    END IF;
    SELECT r.creator_id INTO v_creator_id FROM public.rides r
    WHERE r.id = p_ride_id AND r.creator_id = auth.uid();
    IF NOT FOUND THEN
        RAISE EXCEPTION 'Ride not found' USING ERRCODE = 'VRR10';
    END IF;
    RETURN QUERY
    SELECT m.id, p.display_name, p.profile_photo_url, m.origin, m.destination,
           m.user_id = v_creator_id, m.joined_at
    FROM public.ride_members m
    JOIN public.profiles p ON p.id = m.user_id
    WHERE m.ride_id = p_ride_id AND m.status = 'active'
    ORDER BY (m.user_id = v_creator_id) DESC, m.joined_at, m.id;
END;
$$;

-- The caller's own latest membership on a ride (current seat first), with the ride's route,
-- departure, status and creator name, or no row. Readable after leaving or being removed.
CREATE FUNCTION public.get_my_ride_membership(p_ride_id uuid)
RETURNS TABLE (
    member_id uuid,
    status text,
    origin text,
    destination text,
    joined_at timestamptz,
    left_at timestamptz,
    ride_origin text,
    ride_destination text,
    ride_departure_time timestamptz,
    ride_status text,
    creator_name text
)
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
    SELECT m.id, m.status, m.origin, m.destination, m.joined_at, m.left_at,
           r.origin, r.destination, r.departure_time, r.status, p.display_name
    FROM public.ride_members m
    JOIN public.rides r ON r.id = m.ride_id
    JOIN public.profiles p ON p.id = r.creator_id
    WHERE m.ride_id = p_ride_id AND m.user_id = auth.uid()
    ORDER BY (m.status = 'active') DESC, m.joined_at DESC, m.id DESC
    LIMIT 1;
END;
$$;

REVOKE ALL ON FUNCTION public.start_ride(uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.leave_ride(uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.remove_ride_member(uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.cancel_ride(uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.list_ride_members(uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.get_my_ride_membership(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.start_ride(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.leave_ride(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.remove_ride_member(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.cancel_ride(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.list_ride_members(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.get_my_ride_membership(uuid) TO authenticated;
--rollback DROP FUNCTION public.get_my_ride_membership(uuid);
--rollback DROP FUNCTION public.list_ride_members(uuid);
--rollback DROP FUNCTION public.cancel_ride(uuid);
--rollback DROP FUNCTION public.remove_ride_member(uuid);
--rollback DROP FUNCTION public.leave_ride(uuid);
--rollback DROP FUNCTION public.start_ride(uuid);

--changeset vroam:027-request-to-join-locked-and-removed splitStatements:false rollbackSplitStatements:false
--comment: request_to_join: a locked ride is refused as full (VRQ06) and a rider the creator removed can't request the ride again (VRQ11). Rollback restores the changelog 007 body.
CREATE OR REPLACE FUNCTION public.request_to_join(
    p_client_request_id uuid,
    p_ride_id uuid,
    p_origin text,
    p_destination text
)
RETURNS TABLE (request_id uuid, status text)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_user_id uuid := auth.uid();
    v_origin text := btrim(coalesce(p_origin, ''));
    v_destination text := btrim(coalesce(p_destination, ''));
    v_ride public.rides%ROWTYPE;
    v_filled bigint;
    v_existing public.ride_requests%ROWTYPE;
    v_requester_name text;
    v_request_id uuid;
BEGIN
    IF v_user_id IS NULL THEN
        RAISE EXCEPTION 'Not signed in' USING ERRCODE = '28000';
    END IF;
    SELECT p.display_name INTO v_requester_name FROM public.profiles p WHERE p.id = v_user_id;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'Profile not found' USING ERRCODE = 'P0002';
    END IF;

    -- A retry with the same key reports what was persisted the first time.
    IF p_client_request_id IS NOT NULL THEN
        SELECT * INTO v_existing FROM public.ride_requests rr
        WHERE rr.user_id = v_user_id AND rr.client_request_id = p_client_request_id;
        IF FOUND THEN
            RETURN QUERY SELECT v_existing.id, v_existing.status;
            RETURN;
        END IF;
    END IF;

    -- Shared lock: the ride can't change status or be decided on while this request is made.
    SELECT * INTO v_ride FROM public.rides r WHERE r.id = p_ride_id FOR SHARE;
    IF NOT FOUND OR v_ride.gender_preference <> 'everyone' OR (
        v_ride.creator_id <> v_user_id AND NOT EXISTS (
            SELECT 1 FROM public.ride_communities a
            WHERE a.ride_id = v_ride.id AND public.is_active_community_member(a.community_id)
        )
    ) THEN
        RAISE EXCEPTION 'Ride not found' USING ERRCODE = 'VRR10';
    END IF;
    IF v_ride.creator_id = v_user_id THEN
        RAISE EXCEPTION 'You can''t request to join your own ride' USING ERRCODE = 'VRQ02';
    END IF;

    -- Already riding: report the accepted state instead of creating a request.
    IF EXISTS (
        SELECT 1 FROM public.ride_members m
        WHERE m.ride_id = v_ride.id AND m.user_id = v_user_id AND m.status = 'active'
    ) THEN
        RETURN QUERY
        SELECT (SELECT rr.id FROM public.ride_requests rr
                WHERE rr.ride_id = v_ride.id AND rr.user_id = v_user_id AND rr.status = 'accepted'
                ORDER BY rr.responded_at DESC NULLS LAST, rr.requested_at DESC LIMIT 1),
               'accepted'::text;
        RETURN;
    END IF;

    SELECT * INTO v_existing FROM public.ride_requests rr
    WHERE rr.ride_id = v_ride.id AND rr.user_id = v_user_id AND rr.status = 'pending';
    IF FOUND THEN
        RETURN QUERY SELECT v_existing.id, v_existing.status;
        RETURN;
    END IF;
    IF EXISTS (
        SELECT 1 FROM public.ride_requests rr
        WHERE rr.ride_id = v_ride.id AND rr.user_id = v_user_id AND rr.status = 'rejected'
    ) THEN
        RAISE EXCEPTION 'Your earlier request was declined' USING ERRCODE = 'VRQ05';
    END IF;

    IF EXISTS (
        SELECT 1 FROM public.ride_members m
        WHERE m.ride_id = v_ride.id AND m.user_id = v_user_id AND m.status = 'removed'
    ) THEN
        RAISE EXCEPTION 'The host removed this rider from the ride' USING ERRCODE = 'VRQ11';
    END IF;

    IF v_ride.status NOT IN ('open', 'locked') OR v_ride.departure_time <= now() THEN
        RAISE EXCEPTION 'This ride isn''t taking requests' USING ERRCODE = 'VRQ03';
    END IF;
    -- locked: every seat is taken (Task 07), so the ride is full rather than closed.
    SELECT count(*) INTO v_filled FROM public.ride_members m
    WHERE m.ride_id = v_ride.id AND m.status = 'active';
    IF v_ride.status = 'locked' OR v_filled >= v_ride.seats_limit THEN
        RAISE EXCEPTION 'The ride is full' USING ERRCODE = 'VRQ06';
    END IF;
    IF length(v_origin) NOT BETWEEN 1 AND 120 OR length(v_destination) NOT BETWEEN 1 AND 120
       OR lower(v_origin) = lower(v_destination) THEN
        RAISE EXCEPTION 'Pickup and drop-off must be different and 1-120 characters'
            USING ERRCODE = 'VRQ01';
    END IF;

    BEGIN
        INSERT INTO public.ride_requests (ride_id, user_id, origin, destination, client_request_id)
        VALUES (v_ride.id, v_user_id, v_origin, v_destination, p_client_request_id)
        RETURNING id INTO v_request_id;
    EXCEPTION WHEN unique_violation THEN
        -- A concurrent call created the pending request (or used this key) first.
        RETURN QUERY
        SELECT rr.id, rr.status FROM public.ride_requests rr
        WHERE rr.user_id = v_user_id
          AND ((p_client_request_id IS NOT NULL AND rr.client_request_id = p_client_request_id)
               OR (rr.ride_id = v_ride.id AND rr.status = 'pending'))
        ORDER BY rr.requested_at DESC
        LIMIT 1;
        RETURN;
    END;

    INSERT INTO public.notifications (user_id, type, title, message, entity_type, entity_id)
    VALUES (
        v_ride.creator_id, 'join_request_received', 'New join request',
        v_requester_name || ' asked to join your ride to ' || v_ride.destination || '.',
        'ride_request', v_request_id
    );

    RETURN QUERY SELECT v_request_id, 'pending'::text;
END;
$$;
--rollback -- Restores request_to_join from changeset 025 (changelog 007).
--rollback CREATE OR REPLACE FUNCTION public.request_to_join(
--rollback     p_client_request_id uuid,
--rollback     p_ride_id uuid,
--rollback     p_origin text,
--rollback     p_destination text
--rollback )
--rollback RETURNS TABLE (request_id uuid, status text)
--rollback LANGUAGE plpgsql
--rollback SECURITY DEFINER
--rollback SET search_path = ''
--rollback AS $$
--rollback DECLARE
--rollback     v_user_id uuid := auth.uid();
--rollback     v_origin text := btrim(coalesce(p_origin, ''));
--rollback     v_destination text := btrim(coalesce(p_destination, ''));
--rollback     v_ride public.rides%ROWTYPE;
--rollback     v_filled bigint;
--rollback     v_existing public.ride_requests%ROWTYPE;
--rollback     v_requester_name text;
--rollback     v_request_id uuid;
--rollback BEGIN
--rollback     IF v_user_id IS NULL THEN
--rollback         RAISE EXCEPTION 'Not signed in' USING ERRCODE = '28000';
--rollback     END IF;
--rollback     SELECT p.display_name INTO v_requester_name FROM public.profiles p WHERE p.id = v_user_id;
--rollback     IF NOT FOUND THEN
--rollback         RAISE EXCEPTION 'Profile not found' USING ERRCODE = 'P0002';
--rollback     END IF;
--rollback     -- A retry with the same key reports what was persisted the first time.
--rollback     IF p_client_request_id IS NOT NULL THEN
--rollback         SELECT * INTO v_existing FROM public.ride_requests rr
--rollback         WHERE rr.user_id = v_user_id AND rr.client_request_id = p_client_request_id;
--rollback         IF FOUND THEN
--rollback             RETURN QUERY SELECT v_existing.id, v_existing.status;
--rollback             RETURN;
--rollback         END IF;
--rollback     END IF;
--rollback     -- Shared lock: the ride can't change status or be decided on while this request is made.
--rollback     SELECT * INTO v_ride FROM public.rides r WHERE r.id = p_ride_id FOR SHARE;
--rollback     IF NOT FOUND OR v_ride.gender_preference <> 'everyone' OR (
--rollback         v_ride.creator_id <> v_user_id AND NOT EXISTS (
--rollback             SELECT 1 FROM public.ride_communities a
--rollback             WHERE a.ride_id = v_ride.id AND public.is_active_community_member(a.community_id)
--rollback         )
--rollback     ) THEN
--rollback         RAISE EXCEPTION 'Ride not found' USING ERRCODE = 'VRR10';
--rollback     END IF;
--rollback     IF v_ride.creator_id = v_user_id THEN
--rollback         RAISE EXCEPTION 'You can''t request to join your own ride' USING ERRCODE = 'VRQ02';
--rollback     END IF;
--rollback     -- Already riding: report the accepted state instead of creating a request.
--rollback     IF EXISTS (
--rollback         SELECT 1 FROM public.ride_members m
--rollback         WHERE m.ride_id = v_ride.id AND m.user_id = v_user_id AND m.status = 'active'
--rollback     ) THEN
--rollback         RETURN QUERY
--rollback         SELECT (SELECT rr.id FROM public.ride_requests rr
--rollback                 WHERE rr.ride_id = v_ride.id AND rr.user_id = v_user_id AND rr.status = 'accepted'
--rollback                 ORDER BY rr.responded_at DESC NULLS LAST, rr.requested_at DESC LIMIT 1),
--rollback                'accepted'::text;
--rollback         RETURN;
--rollback     END IF;
--rollback     SELECT * INTO v_existing FROM public.ride_requests rr
--rollback     WHERE rr.ride_id = v_ride.id AND rr.user_id = v_user_id AND rr.status = 'pending';
--rollback     IF FOUND THEN
--rollback         RETURN QUERY SELECT v_existing.id, v_existing.status;
--rollback         RETURN;
--rollback     END IF;
--rollback     IF EXISTS (
--rollback         SELECT 1 FROM public.ride_requests rr
--rollback         WHERE rr.ride_id = v_ride.id AND rr.user_id = v_user_id AND rr.status = 'rejected'
--rollback     ) THEN
--rollback         RAISE EXCEPTION 'Your earlier request was declined' USING ERRCODE = 'VRQ05';
--rollback     END IF;
--rollback     IF v_ride.status <> 'open' OR v_ride.departure_time <= now() THEN
--rollback         RAISE EXCEPTION 'This ride isn''t taking requests' USING ERRCODE = 'VRQ03';
--rollback     END IF;
--rollback     SELECT count(*) INTO v_filled FROM public.ride_members m
--rollback     WHERE m.ride_id = v_ride.id AND m.status = 'active';
--rollback     IF v_filled >= v_ride.seats_limit THEN
--rollback         RAISE EXCEPTION 'The ride is full' USING ERRCODE = 'VRQ06';
--rollback     END IF;
--rollback     IF length(v_origin) NOT BETWEEN 1 AND 120 OR length(v_destination) NOT BETWEEN 1 AND 120
--rollback        OR lower(v_origin) = lower(v_destination) THEN
--rollback         RAISE EXCEPTION 'Pickup and drop-off must be different and 1-120 characters'
--rollback             USING ERRCODE = 'VRQ01';
--rollback     END IF;
--rollback     BEGIN
--rollback         INSERT INTO public.ride_requests (ride_id, user_id, origin, destination, client_request_id)
--rollback         VALUES (v_ride.id, v_user_id, v_origin, v_destination, p_client_request_id)
--rollback         RETURNING id INTO v_request_id;
--rollback     EXCEPTION WHEN unique_violation THEN
--rollback         -- A concurrent call created the pending request (or used this key) first.
--rollback         RETURN QUERY
--rollback         SELECT rr.id, rr.status FROM public.ride_requests rr
--rollback         WHERE rr.user_id = v_user_id
--rollback           AND ((p_client_request_id IS NOT NULL AND rr.client_request_id = p_client_request_id)
--rollback                OR (rr.ride_id = v_ride.id AND rr.status = 'pending'))
--rollback         ORDER BY rr.requested_at DESC
--rollback         LIMIT 1;
--rollback         RETURN;
--rollback     END;
--rollback     INSERT INTO public.notifications (user_id, type, title, message, entity_type, entity_id)
--rollback     VALUES (
--rollback         v_ride.creator_id, 'join_request_received', 'New join request',
--rollback         v_requester_name || ' asked to join your ride to ' || v_ride.destination || '.',
--rollback         'ride_request', v_request_id
--rollback     );
--rollback     RETURN QUERY SELECT v_request_id, 'pending'::text;
--rollback END;
--rollback $$;

--changeset vroam:028-respond-to-join-request-locks-full-rides splitStatements:false rollbackSplitStatements:false
--comment: respond_to_join_request: accepting the last seat locks the ride in the same transaction; a locked ride refuses acceptance as full (VRQ06); a removed rider can't be re-added (VRQ11). Rollback restores the changelog 007 body.
CREATE OR REPLACE FUNCTION public.respond_to_join_request(p_request_id uuid, p_accept boolean)
RETURNS text
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_user_id uuid := auth.uid();
    v_ride_id uuid;
    v_ride public.rides%ROWTYPE;
    v_request public.ride_requests%ROWTYPE;
    v_creator_name text;
    v_filled bigint;
BEGIN
    IF v_user_id IS NULL THEN
        RAISE EXCEPTION 'Not signed in' USING ERRCODE = '28000';
    END IF;
    IF p_accept IS NULL THEN
        RAISE EXCEPTION 'Choose accept or reject' USING ERRCODE = '22023';
    END IF;

    SELECT rr.ride_id INTO v_ride_id FROM public.ride_requests rr WHERE rr.id = p_request_id;
    -- Lock order: ride, then request. Every decision on one ride queues on this row lock.
    SELECT * INTO v_ride FROM public.rides r
    WHERE r.id = v_ride_id AND r.creator_id = v_user_id
    FOR UPDATE;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'Request not found' USING ERRCODE = 'VRQ10';
    END IF;
    SELECT * INTO v_request FROM public.ride_requests rr
    WHERE rr.id = p_request_id AND rr.ride_id = v_ride.id
    FOR UPDATE;
    SELECT p.display_name INTO v_creator_name FROM public.profiles p WHERE p.id = v_user_id;

    -- Retrying the same decision reports the persisted state; a different one is refused.
    -- start_ride and cancel_ride close pending requests: report the ride, not a withdrawal.
    IF v_request.status = 'cancelled' AND v_ride.status NOT IN ('open', 'locked') THEN
        RAISE EXCEPTION 'This ride isn''t taking riders' USING ERRCODE = 'VRQ03';
    END IF;
    IF v_request.status = 'cancelled' THEN
        RAISE EXCEPTION 'The rider withdrew this request' USING ERRCODE = 'VRQ07';
    END IF;
    IF v_request.status = 'accepted' THEN
        IF p_accept THEN RETURN 'accepted'; END IF;
        RAISE EXCEPTION 'This request was already accepted' USING ERRCODE = 'VRQ08';
    END IF;
    IF v_request.status = 'rejected' THEN
        IF NOT p_accept THEN RETURN 'rejected'; END IF;
        RAISE EXCEPTION 'This request was already declined' USING ERRCODE = 'VRQ08';
    END IF;

    IF NOT p_accept THEN
        UPDATE public.ride_requests SET status = 'rejected', responded_at = now()
        WHERE id = v_request.id;
        INSERT INTO public.notifications (user_id, type, title, message, entity_type, entity_id)
        VALUES (
            v_request.user_id, 'join_request_rejected', 'Request declined',
            v_creator_name || ' declined your request. No seat was reserved and you don''t owe anything.',
            'ride_request', v_request.id
        );
        RETURN 'rejected';
    END IF;

    IF v_ride.status NOT IN ('open', 'locked') OR v_ride.departure_time <= now() THEN
        RAISE EXCEPTION 'This ride isn''t taking riders' USING ERRCODE = 'VRQ03';
    END IF;
    IF v_ride.gender_preference <> 'everyone' OR NOT EXISTS (
        SELECT 1
        FROM public.ride_communities a
        JOIN public.communities c ON c.id = a.community_id AND c.status = 'active'
        JOIN public.community_members cm
          ON cm.community_id = a.community_id AND cm.user_id = v_request.user_id AND cm.status = 'active'
        WHERE a.ride_id = v_ride.id
    ) THEN
        RAISE EXCEPTION 'The rider is no longer a member of this ride''s communities'
            USING ERRCODE = 'VRQ09';
    END IF;
    IF EXISTS (
        SELECT 1 FROM public.ride_members m
        WHERE m.ride_id = v_ride.id AND m.user_id = v_request.user_id AND m.status = 'active'
    ) THEN
        RAISE EXCEPTION 'The rider is already on this ride' USING ERRCODE = 'VRQ04';
    END IF;
    IF EXISTS (
        SELECT 1 FROM public.ride_members m
        WHERE m.ride_id = v_ride.id AND m.user_id = v_request.user_id AND m.status = 'removed'
    ) THEN
        RAISE EXCEPTION 'The host removed this rider from the ride' USING ERRCODE = 'VRQ11';
    END IF;
    SELECT count(*) INTO v_filled FROM public.ride_members m
    WHERE m.ride_id = v_ride.id AND m.status = 'active';
    IF v_ride.status = 'locked' OR v_filled >= v_ride.seats_limit THEN
        RAISE EXCEPTION 'The ride is full' USING ERRCODE = 'VRQ06';
    END IF;

    UPDATE public.ride_requests SET status = 'accepted', responded_at = now()
    WHERE id = v_request.id;
    INSERT INTO public.ride_members (ride_id, user_id, origin, destination)
    VALUES (v_ride.id, v_request.user_id, v_request.origin, v_request.destination);
    -- The last seat is taken: lock the ride (still pre-start, started_at stays null).
    IF v_filled + 1 >= v_ride.seats_limit THEN
        UPDATE public.rides SET status = 'locked' WHERE id = v_ride.id;
    END IF;
    INSERT INTO public.notifications (user_id, type, title, message, entity_type, entity_id)
    VALUES (
        v_request.user_id, 'join_request_accepted', 'Your seat is confirmed',
        v_creator_name || ' accepted your request for ' || v_ride.origin || ' → ' || v_ride.destination || '.',
        'ride_request', v_request.id
    );
    RETURN 'accepted';
END;
$$;
--rollback -- Restores respond_to_join_request from changeset 025 (changelog 007).
--rollback CREATE OR REPLACE FUNCTION public.respond_to_join_request(p_request_id uuid, p_accept boolean)
--rollback RETURNS text
--rollback LANGUAGE plpgsql
--rollback SECURITY DEFINER
--rollback SET search_path = ''
--rollback AS $$
--rollback DECLARE
--rollback     v_user_id uuid := auth.uid();
--rollback     v_ride_id uuid;
--rollback     v_ride public.rides%ROWTYPE;
--rollback     v_request public.ride_requests%ROWTYPE;
--rollback     v_creator_name text;
--rollback     v_filled bigint;
--rollback BEGIN
--rollback     IF v_user_id IS NULL THEN
--rollback         RAISE EXCEPTION 'Not signed in' USING ERRCODE = '28000';
--rollback     END IF;
--rollback     IF p_accept IS NULL THEN
--rollback         RAISE EXCEPTION 'Choose accept or reject' USING ERRCODE = '22023';
--rollback     END IF;
--rollback     SELECT rr.ride_id INTO v_ride_id FROM public.ride_requests rr WHERE rr.id = p_request_id;
--rollback     -- Lock order: ride, then request. Every decision on one ride queues on this row lock.
--rollback     SELECT * INTO v_ride FROM public.rides r
--rollback     WHERE r.id = v_ride_id AND r.creator_id = v_user_id
--rollback     FOR UPDATE;
--rollback     IF NOT FOUND THEN
--rollback         RAISE EXCEPTION 'Request not found' USING ERRCODE = 'VRQ10';
--rollback     END IF;
--rollback     SELECT * INTO v_request FROM public.ride_requests rr
--rollback     WHERE rr.id = p_request_id AND rr.ride_id = v_ride.id
--rollback     FOR UPDATE;
--rollback     SELECT p.display_name INTO v_creator_name FROM public.profiles p WHERE p.id = v_user_id;
--rollback     -- Retrying the same decision reports the persisted state; a different one is refused.
--rollback     IF v_request.status = 'cancelled' THEN
--rollback         RAISE EXCEPTION 'The rider withdrew this request' USING ERRCODE = 'VRQ07';
--rollback     END IF;
--rollback     IF v_request.status = 'accepted' THEN
--rollback         IF p_accept THEN RETURN 'accepted'; END IF;
--rollback         RAISE EXCEPTION 'This request was already accepted' USING ERRCODE = 'VRQ08';
--rollback     END IF;
--rollback     IF v_request.status = 'rejected' THEN
--rollback         IF NOT p_accept THEN RETURN 'rejected'; END IF;
--rollback         RAISE EXCEPTION 'This request was already declined' USING ERRCODE = 'VRQ08';
--rollback     END IF;
--rollback     IF NOT p_accept THEN
--rollback         UPDATE public.ride_requests SET status = 'rejected', responded_at = now()
--rollback         WHERE id = v_request.id;
--rollback         INSERT INTO public.notifications (user_id, type, title, message, entity_type, entity_id)
--rollback         VALUES (
--rollback             v_request.user_id, 'join_request_rejected', 'Request declined',
--rollback             v_creator_name || ' declined your request. No seat was reserved and you don''t owe anything.',
--rollback             'ride_request', v_request.id
--rollback         );
--rollback         RETURN 'rejected';
--rollback     END IF;
--rollback     IF v_ride.status <> 'open' OR v_ride.departure_time <= now() THEN
--rollback         RAISE EXCEPTION 'This ride isn''t taking riders' USING ERRCODE = 'VRQ03';
--rollback     END IF;
--rollback     IF v_ride.gender_preference <> 'everyone' OR NOT EXISTS (
--rollback         SELECT 1
--rollback         FROM public.ride_communities a
--rollback         JOIN public.communities c ON c.id = a.community_id AND c.status = 'active'
--rollback         JOIN public.community_members cm
--rollback           ON cm.community_id = a.community_id AND cm.user_id = v_request.user_id AND cm.status = 'active'
--rollback         WHERE a.ride_id = v_ride.id
--rollback     ) THEN
--rollback         RAISE EXCEPTION 'The rider is no longer a member of this ride''s communities'
--rollback             USING ERRCODE = 'VRQ09';
--rollback     END IF;
--rollback     IF EXISTS (
--rollback         SELECT 1 FROM public.ride_members m
--rollback         WHERE m.ride_id = v_ride.id AND m.user_id = v_request.user_id AND m.status = 'active'
--rollback     ) THEN
--rollback         RAISE EXCEPTION 'The rider is already on this ride' USING ERRCODE = 'VRQ04';
--rollback     END IF;
--rollback     SELECT count(*) INTO v_filled FROM public.ride_members m
--rollback     WHERE m.ride_id = v_ride.id AND m.status = 'active';
--rollback     IF v_filled >= v_ride.seats_limit THEN
--rollback         RAISE EXCEPTION 'The ride is full' USING ERRCODE = 'VRQ06';
--rollback     END IF;
--rollback     UPDATE public.ride_requests SET status = 'accepted', responded_at = now()
--rollback     WHERE id = v_request.id;
--rollback     INSERT INTO public.ride_members (ride_id, user_id, origin, destination)
--rollback     VALUES (v_ride.id, v_request.user_id, v_request.origin, v_request.destination);
--rollback     INSERT INTO public.notifications (user_id, type, title, message, entity_type, entity_id)
--rollback     VALUES (
--rollback         v_request.user_id, 'join_request_accepted', 'Your seat is confirmed',
--rollback         v_creator_name || ' accepted your request for ' || v_ride.origin || ' → ' || v_ride.destination || '.',
--rollback         'ride_request', v_request.id
--rollback     );
--rollback     RETURN 'accepted';
--rollback END;
--rollback $$;

--changeset vroam:029-feed-lists-locked-rides splitStatements:false rollbackSplitStatements:false
--comment: list_community_rides also lists locked rides (full before start), which it showed as full before rides could lock. Rollback restores the changelog 006 body.
CREATE OR REPLACE FUNCTION public.list_community_rides(
    p_community_id uuid,
    p_search text DEFAULT NULL,
    p_departure_from timestamptz DEFAULT NULL,
    p_departure_before timestamptz DEFAULT NULL,
    p_ride_type text DEFAULT NULL,
    p_min_seats integer DEFAULT NULL,
    p_after_departure timestamptz DEFAULT NULL,
    p_after_id uuid DEFAULT NULL,
    p_limit integer DEFAULT 20
)
RETURNS TABLE (
    id uuid,
    origin text,
    destination text,
    departure_time timestamptz,
    seats_limit integer,
    ride_type text,
    split_method text,
    filled_seats bigint,
    creator_name text,
    creator_photo_url text,
    is_creator boolean,
    audience_names text[]
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_user_id uuid := auth.uid();
    v_limit integer := least(greatest(coalesce(p_limit, 20), 1), 50);
    v_pattern text;
BEGIN
    IF v_user_id IS NULL THEN
        RAISE EXCEPTION 'Not signed in' USING ERRCODE = '42501';
    END IF;
    IF p_community_id IS NULL OR NOT public.is_active_community_member(p_community_id) THEN
        RAISE EXCEPTION 'Not an active member of this community' USING ERRCODE = 'VRR11';
    END IF;
    IF (p_after_departure IS NULL) <> (p_after_id IS NULL) THEN
        RAISE EXCEPTION 'Cursor needs both departure time and id' USING ERRCODE = 'VRR12';
    END IF;
    IF p_ride_type IS NOT NULL AND p_ride_type NOT IN ('cab', 'auto', 'bike', 'other') THEN
        RAISE EXCEPTION 'Unknown ride type' USING ERRCODE = 'VRR12';
    END IF;
    IF p_min_seats IS NOT NULL AND p_min_seats NOT BETWEEN 1 AND 3 THEN
        RAISE EXCEPTION 'Seats needed must be 1-3' USING ERRCODE = 'VRR12';
    END IF;

    -- Route search is a case-insensitive substring match on the text labels; LIKE wildcards
    -- typed by the user are matched literally.
    v_pattern := nullif(btrim(left(coalesce(p_search, ''), 120)), '');
    IF v_pattern IS NOT NULL THEN
        v_pattern := '%' || replace(replace(replace(v_pattern, '\', '\\'), '%', '\%'), '_', '\_') || '%';
    END IF;

    RETURN QUERY
    SELECT
        r.id,
        r.origin,
        r.destination,
        r.departure_time,
        r.seats_limit::integer,
        r.ride_type,
        r.split_method,
        filled.n,
        p.display_name,
        p.profile_photo_url,
        r.creator_id = v_user_id,
        audience.names
    FROM public.ride_communities rc
    JOIN public.rides r ON r.id = rc.ride_id
    JOIN public.profiles p ON p.id = r.creator_id
    CROSS JOIN LATERAL (
        SELECT count(*) AS n
        FROM public.ride_members m
        WHERE m.ride_id = r.id AND m.status = 'active'
    ) filled
    CROSS JOIN LATERAL (
        SELECT coalesce(array_agg(c.name ORDER BY c.name, c.id), '{}') AS names
        FROM public.ride_communities a
        JOIN public.communities c ON c.id = a.community_id
        WHERE a.ride_id = r.id
          AND c.status = 'active'
          AND (
              r.creator_id = v_user_id
              OR EXISTS (
                  SELECT 1 FROM public.community_members cm
                  WHERE cm.community_id = c.id AND cm.user_id = v_user_id AND cm.status = 'active'
              )
          )
    ) audience
    WHERE rc.community_id = p_community_id
      -- locked = every seat taken before start (Task 07); listed as full, as before.
      AND r.status IN ('open', 'locked')
      AND r.departure_time > now()
      AND r.gender_preference = 'everyone'
      AND (v_pattern IS NULL OR r.origin ILIKE v_pattern ESCAPE '\' OR r.destination ILIKE v_pattern ESCAPE '\')
      AND (p_departure_from IS NULL OR r.departure_time >= p_departure_from)
      AND (p_departure_before IS NULL OR r.departure_time < p_departure_before)
      AND (p_ride_type IS NULL OR r.ride_type = p_ride_type)
      AND (p_min_seats IS NULL OR r.seats_limit - filled.n >= p_min_seats)
      AND (p_after_id IS NULL OR (r.departure_time, r.id) > (p_after_departure, p_after_id))
    ORDER BY r.departure_time, r.id
    LIMIT v_limit;
END;
$$;
--rollback -- Restores list_community_rides from changeset 022 (changelog 006).
--rollback CREATE OR REPLACE FUNCTION public.list_community_rides(
--rollback     p_community_id uuid,
--rollback     p_search text DEFAULT NULL,
--rollback     p_departure_from timestamptz DEFAULT NULL,
--rollback     p_departure_before timestamptz DEFAULT NULL,
--rollback     p_ride_type text DEFAULT NULL,
--rollback     p_min_seats integer DEFAULT NULL,
--rollback     p_after_departure timestamptz DEFAULT NULL,
--rollback     p_after_id uuid DEFAULT NULL,
--rollback     p_limit integer DEFAULT 20
--rollback )
--rollback RETURNS TABLE (
--rollback     id uuid,
--rollback     origin text,
--rollback     destination text,
--rollback     departure_time timestamptz,
--rollback     seats_limit integer,
--rollback     ride_type text,
--rollback     split_method text,
--rollback     filled_seats bigint,
--rollback     creator_name text,
--rollback     creator_photo_url text,
--rollback     is_creator boolean,
--rollback     audience_names text[]
--rollback )
--rollback LANGUAGE plpgsql
--rollback STABLE
--rollback SECURITY DEFINER
--rollback SET search_path = ''
--rollback AS $$
--rollback DECLARE
--rollback     v_user_id uuid := auth.uid();
--rollback     v_limit integer := least(greatest(coalesce(p_limit, 20), 1), 50);
--rollback     v_pattern text;
--rollback BEGIN
--rollback     IF v_user_id IS NULL THEN
--rollback         RAISE EXCEPTION 'Not signed in' USING ERRCODE = '42501';
--rollback     END IF;
--rollback     IF p_community_id IS NULL OR NOT public.is_active_community_member(p_community_id) THEN
--rollback         RAISE EXCEPTION 'Not an active member of this community' USING ERRCODE = 'VRR11';
--rollback     END IF;
--rollback     IF (p_after_departure IS NULL) <> (p_after_id IS NULL) THEN
--rollback         RAISE EXCEPTION 'Cursor needs both departure time and id' USING ERRCODE = 'VRR12';
--rollback     END IF;
--rollback     IF p_ride_type IS NOT NULL AND p_ride_type NOT IN ('cab', 'auto', 'bike', 'other') THEN
--rollback         RAISE EXCEPTION 'Unknown ride type' USING ERRCODE = 'VRR12';
--rollback     END IF;
--rollback     IF p_min_seats IS NOT NULL AND p_min_seats NOT BETWEEN 1 AND 3 THEN
--rollback         RAISE EXCEPTION 'Seats needed must be 1-3' USING ERRCODE = 'VRR12';
--rollback     END IF;
--rollback     -- Route search is a case-insensitive substring match on the text labels; LIKE wildcards
--rollback     -- typed by the user are matched literally.
--rollback     v_pattern := nullif(btrim(left(coalesce(p_search, ''), 120)), '');
--rollback     IF v_pattern IS NOT NULL THEN
--rollback         v_pattern := '%' || replace(replace(replace(v_pattern, '\', '\\'), '%', '\%'), '_', '\_') || '%';
--rollback     END IF;
--rollback     RETURN QUERY
--rollback     SELECT
--rollback         r.id,
--rollback         r.origin,
--rollback         r.destination,
--rollback         r.departure_time,
--rollback         r.seats_limit::integer,
--rollback         r.ride_type,
--rollback         r.split_method,
--rollback         filled.n,
--rollback         p.display_name,
--rollback         p.profile_photo_url,
--rollback         r.creator_id = v_user_id,
--rollback         audience.names
--rollback     FROM public.ride_communities rc
--rollback     JOIN public.rides r ON r.id = rc.ride_id
--rollback     JOIN public.profiles p ON p.id = r.creator_id
--rollback     CROSS JOIN LATERAL (
--rollback         SELECT count(*) AS n
--rollback         FROM public.ride_members m
--rollback         WHERE m.ride_id = r.id AND m.status = 'active'
--rollback     ) filled
--rollback     CROSS JOIN LATERAL (
--rollback         SELECT coalesce(array_agg(c.name ORDER BY c.name, c.id), '{}') AS names
--rollback         FROM public.ride_communities a
--rollback         JOIN public.communities c ON c.id = a.community_id
--rollback         WHERE a.ride_id = r.id
--rollback           AND c.status = 'active'
--rollback           AND (
--rollback               r.creator_id = v_user_id
--rollback               OR EXISTS (
--rollback                   SELECT 1 FROM public.community_members cm
--rollback                   WHERE cm.community_id = c.id AND cm.user_id = v_user_id AND cm.status = 'active'
--rollback               )
--rollback           )
--rollback     ) audience
--rollback     WHERE rc.community_id = p_community_id
--rollback       AND r.status = 'open'
--rollback       AND r.departure_time > now()
--rollback       AND r.gender_preference = 'everyone'
--rollback       AND (v_pattern IS NULL OR r.origin ILIKE v_pattern ESCAPE '\' OR r.destination ILIKE v_pattern ESCAPE '\')
--rollback       AND (p_departure_from IS NULL OR r.departure_time >= p_departure_from)
--rollback       AND (p_departure_before IS NULL OR r.departure_time < p_departure_before)
--rollback       AND (p_ride_type IS NULL OR r.ride_type = p_ride_type)
--rollback       AND (p_min_seats IS NULL OR r.seats_limit - filled.n >= p_min_seats)
--rollback       AND (p_after_id IS NULL OR (r.departure_time, r.id) > (p_after_departure, p_after_id))
--rollback     ORDER BY r.departure_time, r.id
--rollback     LIMIT v_limit;
--rollback END;
--rollback $$;
