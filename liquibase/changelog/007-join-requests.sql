--liquibase formatted sql

-- Task 06: join requests.
--
--   * Clients never write ride_requests, ride_members or notifications directly. Four
--     SECURITY DEFINER functions are the only write paths, each acting as auth.uid():
--       request_to_join         requester: pending request with their pickup/drop-off labels
--       withdraw_join_request   requester: their own pending request -> cancelled (withdrawn)
--       respond_to_join_request creator: accept or reject a request on their own ride
--     and two read functions: list_ride_requests (creator) and get_my_join_request (requester).
--   * A pending request reserves nothing. Acceptance is one transaction: it locks the ride
--     row (FOR UPDATE), re-checks the ride is open and not departed, that the requester is
--     still an active member of an audience community and not already a rider, counts active
--     ride_members (creator included) against seats_limit, then marks the request accepted,
--     adds the rider and records a notification. Concurrent acceptances on one ride queue on
--     the ride lock, so the last seat can be given only once; the loser gets VRQ06 and its
--     request stays pending. No payment row is created.
--   * Retries are safe: request_to_join is idempotent per client_request_id (and returns an
--     existing pending request or accepted seat instead of a duplicate); withdrawing a
--     withdrawn request and repeating the same decision return the persisted state without a
--     second notification.
--   * History is kept (status transitions only). A new request is allowed after a withdrawal
--     (Figma 14:73) but not after a decline (interim decision, docs/DECISION_LOG.md).
--   * RLS: a requester reads only their own requests; a creator reads requests on their own
--     rides. Other applicants' requests are never visible to a requester.
--
-- Error codes:
--   VRQ01 pickup/drop-off labels invalid     VRQ02 creator cannot request their own ride
--   VRQ03 ride not open or already departed  VRQ04 requester is already a rider
--   VRQ05 an earlier request was declined    VRQ06 ride is full
--   VRQ07 request was withdrawn              VRQ08 request already has a different outcome
--   VRQ09 requester no longer eligible       VRQ10 request not found (or not yours)
--   VRR10 ride not found or not visible

--changeset vroam:023-ride-request-key
--comment: Per-requester idempotency key for request_to_join and label length limits (NOT VALID so existing rows are not re-checked).
ALTER TABLE public.ride_requests ADD COLUMN client_request_id uuid;
CREATE UNIQUE INDEX ride_requests_user_request_key_idx ON public.ride_requests (user_id, client_request_id);
ALTER TABLE public.ride_requests
    ADD CONSTRAINT ride_requests_route_label_length
    CHECK (length(btrim(origin)) <= 120 AND length(btrim(destination)) <= 120) NOT VALID;
--rollback ALTER TABLE public.ride_requests DROP CONSTRAINT ride_requests_route_label_length;
--rollback DROP INDEX public.ride_requests_user_request_key_idx;
--rollback ALTER TABLE public.ride_requests DROP COLUMN client_request_id;

--changeset vroam:024-ride-request-privileges-and-rls-policies
--comment: Read-only RLS on ride_requests (own requests; requests on own rides); default client grants removed.
REVOKE ALL ON public.ride_requests FROM anon, authenticated;
GRANT SELECT ON public.ride_requests TO authenticated;
CREATE POLICY ride_requests_select_own ON public.ride_requests
    FOR SELECT TO authenticated
    USING (user_id = auth.uid());
CREATE POLICY ride_requests_select_own_ride ON public.ride_requests
    FOR SELECT TO authenticated
    USING (EXISTS (
        SELECT 1 FROM public.rides r WHERE r.id = ride_requests.ride_id AND r.creator_id = auth.uid()
    ));
--rollback DROP POLICY ride_requests_select_own_ride ON public.ride_requests;
--rollback DROP POLICY ride_requests_select_own ON public.ride_requests;
--rollback REVOKE ALL ON public.ride_requests FROM authenticated;
--rollback GRANT ALL ON public.ride_requests TO anon, authenticated;

--changeset vroam:025-join-request-functions splitStatements:false
--comment: request_to_join, withdraw_join_request, respond_to_join_request (atomic, race-safe acceptance), list_ride_requests and get_my_join_request.
CREATE FUNCTION public.request_to_join(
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

    IF v_ride.status <> 'open' OR v_ride.departure_time <= now() THEN
        RAISE EXCEPTION 'This ride isn''t taking requests' USING ERRCODE = 'VRQ03';
    END IF;
    SELECT count(*) INTO v_filled FROM public.ride_members m
    WHERE m.ride_id = v_ride.id AND m.status = 'active';
    IF v_filled >= v_ride.seats_limit THEN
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

CREATE FUNCTION public.withdraw_join_request(p_request_id uuid)
RETURNS text
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_user_id uuid := auth.uid();
    v_request public.ride_requests%ROWTYPE;
    v_creator_id uuid;
BEGIN
    IF v_user_id IS NULL THEN
        RAISE EXCEPTION 'Not signed in' USING ERRCODE = '28000';
    END IF;
    SELECT * INTO v_request FROM public.ride_requests rr
    WHERE rr.id = p_request_id AND rr.user_id = v_user_id
    FOR UPDATE;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'Request not found' USING ERRCODE = 'VRQ10';
    END IF;
    IF v_request.status = 'cancelled' THEN
        RETURN 'cancelled';
    END IF;
    IF v_request.status <> 'pending' THEN
        RAISE EXCEPTION 'This request was already %', v_request.status USING ERRCODE = 'VRQ08';
    END IF;

    UPDATE public.ride_requests SET status = 'cancelled', responded_at = now()
    WHERE id = v_request.id;
    SELECT r.creator_id INTO v_creator_id FROM public.rides r WHERE r.id = v_request.ride_id;
    INSERT INTO public.notifications (user_id, type, title, message, entity_type, entity_id)
    VALUES (
        v_creator_id, 'join_request_withdrawn', 'Request withdrawn',
        'A rider withdrew their request to join your ride.', 'ride_request', v_request.id
    );
    RETURN 'cancelled';
END;
$$;

CREATE FUNCTION public.respond_to_join_request(p_request_id uuid, p_accept boolean)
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

    IF v_ride.status <> 'open' OR v_ride.departure_time <= now() THEN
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
    SELECT count(*) INTO v_filled FROM public.ride_members m
    WHERE m.ride_id = v_ride.id AND m.status = 'active';
    IF v_filled >= v_ride.seats_limit THEN
        RAISE EXCEPTION 'The ride is full' USING ERRCODE = 'VRQ06';
    END IF;

    UPDATE public.ride_requests SET status = 'accepted', responded_at = now()
    WHERE id = v_request.id;
    INSERT INTO public.ride_members (ride_id, user_id, origin, destination)
    VALUES (v_ride.id, v_request.user_id, v_request.origin, v_request.destination);
    INSERT INTO public.notifications (user_id, type, title, message, entity_type, entity_id)
    VALUES (
        v_request.user_id, 'join_request_accepted', 'Your seat is confirmed',
        v_creator_name || ' accepted your request for ' || v_ride.origin || ' → ' || v_ride.destination || '.',
        'ride_request', v_request.id
    );
    RETURN 'accepted';
END;
$$;

-- Creator inbox: every request on the caller's own ride, pending first, oldest first.
CREATE FUNCTION public.list_ride_requests(p_ride_id uuid)
RETURNS TABLE (
    id uuid,
    requester_name text,
    requester_photo_url text,
    origin text,
    destination text,
    status text,
    requested_at timestamptz,
    responded_at timestamptz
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
    IF NOT EXISTS (
        SELECT 1 FROM public.rides r WHERE r.id = p_ride_id AND r.creator_id = auth.uid()
    ) THEN
        RAISE EXCEPTION 'Ride not found' USING ERRCODE = 'VRR10';
    END IF;
    RETURN QUERY
    SELECT rr.id, p.display_name, p.profile_photo_url, rr.origin, rr.destination, rr.status,
           rr.requested_at, rr.responded_at
    FROM public.ride_requests rr
    JOIN public.profiles p ON p.id = rr.user_id
    WHERE rr.ride_id = p_ride_id
    ORDER BY (rr.status = 'pending') DESC, rr.requested_at, rr.id;
END;
$$;

-- The caller's latest request on a ride (any status), or no row.
CREATE FUNCTION public.get_my_join_request(p_ride_id uuid)
RETURNS TABLE (
    id uuid,
    origin text,
    destination text,
    status text,
    requested_at timestamptz,
    responded_at timestamptz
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
    SELECT rr.id, rr.origin, rr.destination, rr.status, rr.requested_at, rr.responded_at
    FROM public.ride_requests rr
    WHERE rr.ride_id = p_ride_id AND rr.user_id = auth.uid()
    ORDER BY rr.requested_at DESC, rr.id DESC
    LIMIT 1;
END;
$$;

REVOKE ALL ON FUNCTION public.request_to_join(uuid, uuid, text, text) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.withdraw_join_request(uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.respond_to_join_request(uuid, boolean) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.list_ride_requests(uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.get_my_join_request(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.request_to_join(uuid, uuid, text, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.withdraw_join_request(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.respond_to_join_request(uuid, boolean) TO authenticated;
GRANT EXECUTE ON FUNCTION public.list_ride_requests(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.get_my_join_request(uuid) TO authenticated;
--rollback DROP FUNCTION public.get_my_join_request(uuid);
--rollback DROP FUNCTION public.list_ride_requests(uuid);
--rollback DROP FUNCTION public.respond_to_join_request(uuid, boolean);
--rollback DROP FUNCTION public.withdraw_join_request(uuid);
--rollback DROP FUNCTION public.request_to_join(uuid, uuid, text, text);
