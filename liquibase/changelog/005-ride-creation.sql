--liquibase formatted sql

-- Task 05: ride creation.
--
--   * rides gains a dedicated meeting_point column and a client_request_id idempotency key
--     (unique per creator), so a retried post returns the ride that was already created.
--   * A deferred constraint trigger refuses to commit a ride that has no ride_communities
--     row, so no ride can exist (and later be shown) without an audience.
--   * Clients cannot write rides, ride_communities or ride_members directly. create_ride is
--     the only write path: it uses auth.uid() as creator, validates every field and the
--     audience (only communities the caller actively belongs to), and inserts the ride and
--     its audience in one transaction. The creator's ride_members row comes from the
--     existing rides_add_creator_member trigger (changelog 001) in the same transaction.
--   * Reads for now: a creator sees their own rides and their audience; a user sees their own
--     ride_members rows. Community-scoped discovery is Task 04 and must not expose
--     meeting_point to people who are not accepted riders (product copy in Figma 14:21).
--   * gender_preference stays at its default 'everyone': Women Only is not offered until
--     eligibility and privacy rules are approved. Distance split is refused until its
--     formula and inputs are approved (docs/DECISION_LOG.md).

--changeset vroam:016-ride-meeting-point-and-request-key
--comment: Dedicated meeting-point landmark, per-creator idempotency key for create_ride, and length limits for ride text fields (NOT VALID so existing rows are not re-checked).
ALTER TABLE public.rides ADD COLUMN meeting_point text;
ALTER TABLE public.rides ADD COLUMN client_request_id uuid;
CREATE UNIQUE INDEX rides_creator_request_key_idx ON public.rides (creator_id, client_request_id);
ALTER TABLE public.rides
    ADD CONSTRAINT rides_meeting_point_length
    CHECK (meeting_point IS NULL OR length(btrim(meeting_point)) BETWEEN 1 AND 120) NOT VALID;
ALTER TABLE public.rides
    ADD CONSTRAINT rides_route_label_length
    CHECK (length(origin) <= 120 AND length(destination) <= 120) NOT VALID;
ALTER TABLE public.rides
    ADD CONSTRAINT rides_notes_length
    CHECK (notes IS NULL OR length(notes) <= 500) NOT VALID;
--rollback ALTER TABLE public.rides DROP CONSTRAINT rides_notes_length;
--rollback ALTER TABLE public.rides DROP CONSTRAINT rides_route_label_length;
--rollback ALTER TABLE public.rides DROP CONSTRAINT rides_meeting_point_length;
--rollback DROP INDEX public.rides_creator_request_key_idx;
--rollback ALTER TABLE public.rides DROP COLUMN client_request_id;
--rollback ALTER TABLE public.rides DROP COLUMN meeting_point;

--changeset vroam:017-rides-require-audience-function splitStatements:false
--comment: Checked at commit by a deferred constraint trigger: every new ride must have at least one ride_communities row.
CREATE FUNCTION public.ensure_ride_has_audience()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM public.ride_communities WHERE ride_id = NEW.id) THEN
        RAISE EXCEPTION 'Ride % has no audience communities', NEW.id USING ERRCODE = 'VRR04';
    END IF;
    RETURN NULL;
END;
$$;
--rollback DROP FUNCTION public.ensure_ride_has_audience();

--changeset vroam:018-rides-require-audience-trigger
CREATE CONSTRAINT TRIGGER rides_require_audience
AFTER INSERT ON public.rides
DEFERRABLE INITIALLY DEFERRED
FOR EACH ROW EXECUTE FUNCTION public.ensure_ride_has_audience();
--rollback DROP TRIGGER rides_require_audience ON public.rides;

--changeset vroam:019-ride-privileges-and-rls-policies
--comment: Replace Supabase's default grants with read-only, row-scoped access for creators (rides, audience) and members (their own ride_members rows). No client write privileges.
REVOKE ALL ON public.rides FROM anon, authenticated;
REVOKE ALL ON public.ride_communities FROM anon, authenticated;
REVOKE ALL ON public.ride_members FROM anon, authenticated;

GRANT SELECT ON public.rides TO authenticated;
GRANT SELECT ON public.ride_communities TO authenticated;
GRANT SELECT ON public.ride_members TO authenticated;

CREATE POLICY rides_select_own_created ON public.rides
    FOR SELECT TO authenticated USING (creator_id = (SELECT auth.uid()));
CREATE POLICY ride_communities_select_own_ride ON public.ride_communities
    FOR SELECT TO authenticated USING (
        EXISTS (
            SELECT 1 FROM public.rides r
            WHERE r.id = ride_communities.ride_id AND r.creator_id = (SELECT auth.uid())
        )
    );
CREATE POLICY ride_members_select_own ON public.ride_members
    FOR SELECT TO authenticated USING (user_id = (SELECT auth.uid()));
--rollback DROP POLICY ride_members_select_own ON public.ride_members;
--rollback DROP POLICY ride_communities_select_own_ride ON public.ride_communities;
--rollback DROP POLICY rides_select_own_created ON public.rides;
--rollback REVOKE ALL ON public.ride_members FROM authenticated;
--rollback REVOKE ALL ON public.ride_communities FROM authenticated;
--rollback REVOKE ALL ON public.rides FROM authenticated;
--rollback GRANT ALL ON public.rides TO anon, authenticated;
--rollback GRANT ALL ON public.ride_communities TO anon, authenticated;
--rollback GRANT ALL ON public.ride_members TO anon, authenticated;

--changeset vroam:020-ride-creation-functions splitStatements:false
--comment: create_ride (transactional, idempotent per client_request_id, caller is always the creator) and get_my_ride (persisted summary for the creator).

-- Error codes raised to the client (PostgREST returns them as `code`):
--   28000 not signed in              P0002 caller has no profile
--   VRR01 origin/destination invalid VRR02 departure time out of range
--   VRR03 seats not 1-4              VRR04 audience empty, too large, or not allowed
--   VRR05 split method unavailable   VRR06 ride type invalid
--   VRR07 meeting point or note invalid
--   VRR10 ride not found (or not the caller's)

-- Posts a ride. Retrying with the same p_client_request_id returns the ride already created
-- by that call instead of creating another one (checked before validation, so a retry after
-- the departure time still resolves). The audience must be 1-20 distinct active communities
-- in which the caller is an active member; their membership rows are locked FOR SHARE so a
-- concurrent leave cannot slip between the check and the insert.
CREATE FUNCTION public.create_ride(
    p_client_request_id uuid,
    p_origin text,
    p_destination text,
    p_departure_time timestamptz,
    p_seats_limit integer,
    p_ride_type text,
    p_split_method text,
    p_meeting_point text,
    p_notes text,
    p_community_ids uuid[]
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_user_id uuid := auth.uid();
    v_ride_id uuid;
    v_origin text := btrim(coalesce(p_origin, ''));
    v_destination text := btrim(coalesce(p_destination, ''));
    v_meeting_point text := nullif(btrim(coalesce(p_meeting_point, '')), '');
    v_notes text := nullif(btrim(coalesce(p_notes, '')), '');
    v_audience uuid[];
    v_allowed integer;
BEGIN
    IF v_user_id IS NULL THEN
        RAISE EXCEPTION 'Not signed in' USING ERRCODE = '28000';
    END IF;
    IF p_client_request_id IS NULL THEN
        RAISE EXCEPTION 'A request id is required' USING ERRCODE = '22023';
    END IF;

    SELECT id INTO v_ride_id
    FROM public.rides
    WHERE creator_id = v_user_id AND client_request_id = p_client_request_id;
    IF v_ride_id IS NOT NULL THEN
        RETURN v_ride_id;
    END IF;

    IF NOT EXISTS (SELECT 1 FROM public.profiles WHERE id = v_user_id) THEN
        RAISE EXCEPTION 'Profile must be created before posting a ride' USING ERRCODE = 'P0002';
    END IF;

    IF v_origin = '' OR v_destination = '' OR length(v_origin) > 120 OR length(v_destination) > 120
       OR lower(v_origin) = lower(v_destination) THEN
        RAISE EXCEPTION 'Origin and destination must be different, 1-120 characters'
            USING ERRCODE = 'VRR01';
    END IF;
    IF p_departure_time IS NULL OR p_departure_time <= now()
       OR p_departure_time > now() + interval '30 days' THEN
        RAISE EXCEPTION 'Departure must be in the future and within 30 days' USING ERRCODE = 'VRR02';
    END IF;
    IF p_seats_limit IS NULL OR p_seats_limit NOT BETWEEN 1 AND 4 THEN
        RAISE EXCEPTION 'Seats must be 1-4 including the creator' USING ERRCODE = 'VRR03';
    END IF;
    IF p_ride_type IS NULL OR p_ride_type NOT IN ('cab', 'auto', 'bike') THEN
        RAISE EXCEPTION 'Ride type must be cab, auto or bike' USING ERRCODE = 'VRR06';
    END IF;
    IF p_split_method IS DISTINCT FROM 'equal' THEN
        RAISE EXCEPTION 'Only equal split is available' USING ERRCODE = 'VRR05';
    END IF;
    IF (v_meeting_point IS NOT NULL AND length(v_meeting_point) > 120)
       OR (v_notes IS NOT NULL AND length(v_notes) > 500) THEN
        RAISE EXCEPTION 'Meeting point (120) or note (500) too long' USING ERRCODE = 'VRR07';
    END IF;

    SELECT coalesce(array_agg(DISTINCT c), '{}') INTO v_audience
    FROM unnest(coalesce(p_community_ids, '{}')) AS c
    WHERE c IS NOT NULL;
    IF cardinality(v_audience) NOT BETWEEN 1 AND 20 THEN
        RAISE EXCEPTION 'Choose 1-20 audience communities' USING ERRCODE = 'VRR04';
    END IF;

    SELECT count(*) INTO v_allowed
    FROM (
        SELECT m.community_id
        FROM public.community_members m
        JOIN public.communities co ON co.id = m.community_id
        WHERE m.user_id = v_user_id
          AND m.community_id = ANY (v_audience)
          AND m.status = 'active'
          AND co.status = 'active'
        FOR SHARE OF m
    ) AS allowed;
    IF v_allowed <> cardinality(v_audience) THEN
        RAISE EXCEPTION 'Audience may only include communities you actively belong to'
            USING ERRCODE = 'VRR04';
    END IF;

    INSERT INTO public.rides (
        creator_id, origin, destination, departure_time, seats_limit, ride_type,
        split_method, meeting_point, notes, client_request_id
    )
    VALUES (
        v_user_id, v_origin, v_destination, p_departure_time, p_seats_limit, p_ride_type,
        p_split_method, v_meeting_point, v_notes, p_client_request_id
    )
    ON CONFLICT (creator_id, client_request_id) DO NOTHING
    RETURNING id INTO v_ride_id;

    IF v_ride_id IS NULL THEN
        -- A concurrent call with the same key committed first; return its ride.
        SELECT id INTO v_ride_id
        FROM public.rides
        WHERE creator_id = v_user_id AND client_request_id = p_client_request_id;
        RETURN v_ride_id;
    END IF;

    INSERT INTO public.ride_communities (ride_id, community_id)
    SELECT v_ride_id, unnest(v_audience);

    RETURN v_ride_id;
END;
$$;

-- Persisted summary of one of the caller's own rides: details, audience names, and seats
-- filled by active ride members (the creator included). Pending join requests never count.
CREATE FUNCTION public.get_my_ride(p_ride_id uuid)
RETURNS TABLE (
    id uuid,
    origin text,
    destination text,
    departure_time timestamptz,
    seats_limit smallint,
    ride_type text,
    split_method text,
    meeting_point text,
    notes text,
    status text,
    filled_seats bigint,
    audience_names text[]
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_user_id uuid := auth.uid();
BEGIN
    IF v_user_id IS NULL THEN
        RAISE EXCEPTION 'Not signed in' USING ERRCODE = '28000';
    END IF;

    RETURN QUERY
    SELECT
        r.id, r.origin, r.destination, r.departure_time, r.seats_limit, r.ride_type,
        r.split_method, r.meeting_point, r.notes, r.status,
        (SELECT count(*) FROM public.ride_members rm
         WHERE rm.ride_id = r.id AND rm.status = 'active'),
        coalesce(
            (SELECT array_agg(co.name ORDER BY co.name)
             FROM public.ride_communities rc
             JOIN public.communities co ON co.id = rc.community_id
             WHERE rc.ride_id = r.id),
            '{}'
        )
    FROM public.rides r
    WHERE r.id = p_ride_id AND r.creator_id = v_user_id;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'Ride not found' USING ERRCODE = 'VRR10';
    END IF;
END;
$$;

REVOKE ALL ON FUNCTION public.create_ride(uuid, text, text, timestamptz, integer, text, text, text, text, uuid[]) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.get_my_ride(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.create_ride(uuid, text, text, timestamptz, integer, text, text, text, text, uuid[]) TO authenticated;
GRANT EXECUTE ON FUNCTION public.get_my_ride(uuid) TO authenticated;
--rollback DROP FUNCTION public.get_my_ride(uuid);
--rollback DROP FUNCTION public.create_ride(uuid, text, text, timestamptz, integer, text, text, text, text, uuid[]);
