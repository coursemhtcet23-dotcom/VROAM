--liquibase formatted sql

-- Task 04: Home and community-scoped ride discovery.
--
--   * Discovery is read through two SECURITY DEFINER functions that enforce visibility in the
--     database; the table RLS from changelog 005 is unchanged (a user still reads only rides
--     they created), so other users' rides, meeting points and members cannot be read by
--     querying the tables directly or by passing someone else's ride/community ids.
--   * list_community_rides: open, future rides shared with one community the caller is an
--     active member of (pending/rejected/left/removed memberships see nothing). Keyset
--     pagination ordered by (departure_time, id). Search/date/type/seat filters only narrow
--     that set; they never widen it.
--   * get_ride: one ride for a deep link or history. Visible to its creator, its accepted
--     riders (active or completed ride_members), or an active member of at least one of its
--     audience communities. Anyone else gets VRR10, the same as a ride that does not exist.
--     It reports why a ride is not joinable (full, departed, locked, cancelled, ...).
--   * Public fields only: route labels, departure, seats, type, split, the creator's display
--     name and photo (interim decision, docs/DECISION_LOG.md), seats filled by active ride
--     members (creator included; pending requests never count), and the audience communities
--     the caller is an active member of (all of them for the creator). The feed never returns
--     meeting_point, notes, phone, UPI, request or member rows; get_ride returns the meeting
--     point only to the creator and accepted riders.
--   * Women Only is not approved: rides whose gender_preference is not 'everyone' are never
--     listed or shown through community membership.
--
-- Error codes:
--   VRR10 ride not found or not visible   VRR11 caller is not an active member of the community
--   VRR12 invalid filter or cursor

--changeset vroam:021-rides-open-departure-index
--comment: Partial index for feed ordering/pagination of open rides by (departure_time, id).
CREATE INDEX rides_open_departure_idx ON public.rides (departure_time, id) WHERE status = 'open';
--rollback DROP INDEX public.rides_open_departure_idx;

--changeset vroam:022-ride-discovery-functions splitStatements:false
--comment: list_community_rides (community feed with filters and keyset pagination) and get_ride (single ride with joinability), both enforcing visibility for auth.uid().
CREATE FUNCTION public.list_community_rides(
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
      AND r.status = 'open'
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

-- availability: 'open' (seats left, not departed), 'full', 'departed', or the ride status
-- when it is no longer open (locked, in_progress, awaiting_settlement, completed, cancelled).
-- viewer_role: 'creator', 'rider' (accepted ride member) or 'community' (audience member).
-- joinable is true only for a community viewer of an open, future ride with seats left.
CREATE FUNCTION public.get_ride(p_ride_id uuid)
RETURNS TABLE (
    id uuid,
    origin text,
    destination text,
    departure_time timestamptz,
    seats_limit integer,
    ride_type text,
    split_method text,
    status text,
    notes text,
    meeting_point text,
    filled_seats bigint,
    creator_name text,
    creator_photo_url text,
    viewer_role text,
    availability text,
    joinable boolean,
    audience_names text[]
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_user_id uuid := auth.uid();
    v_role text;
BEGIN
    IF v_user_id IS NULL THEN
        RAISE EXCEPTION 'Not signed in' USING ERRCODE = '42501';
    END IF;

    SELECT CASE
        WHEN r.creator_id = v_user_id THEN 'creator'
        WHEN EXISTS (
            SELECT 1 FROM public.ride_members m
            WHERE m.ride_id = r.id AND m.user_id = v_user_id AND m.status IN ('active', 'completed')
        ) THEN 'rider'
        WHEN r.gender_preference = 'everyone' AND EXISTS (
            SELECT 1 FROM public.ride_communities a
            WHERE a.ride_id = r.id AND public.is_active_community_member(a.community_id)
        ) THEN 'community'
    END
    INTO v_role
    FROM public.rides r
    WHERE r.id = p_ride_id;

    IF v_role IS NULL THEN
        RAISE EXCEPTION 'Ride not found' USING ERRCODE = 'VRR10';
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
        r.status,
        r.notes,
        CASE WHEN v_role IN ('creator', 'rider') THEN r.meeting_point END,
        filled.n,
        p.display_name,
        p.profile_photo_url,
        v_role,
        state.availability,
        v_role = 'community' AND state.availability = 'open',
        audience.names
    FROM public.rides r
    JOIN public.profiles p ON p.id = r.creator_id
    CROSS JOIN LATERAL (
        SELECT count(*) AS n
        FROM public.ride_members m
        WHERE m.ride_id = r.id AND m.status = 'active'
    ) filled
    CROSS JOIN LATERAL (
        SELECT CASE
            WHEN r.status <> 'open' THEN r.status
            WHEN r.departure_time <= now() THEN 'departed'
            WHEN filled.n >= r.seats_limit THEN 'full'
            ELSE 'open'
        END AS availability
    ) state
    CROSS JOIN LATERAL (
        SELECT coalesce(array_agg(c.name ORDER BY c.name, c.id), '{}') AS names
        FROM public.ride_communities a
        JOIN public.communities c ON c.id = a.community_id
        WHERE a.ride_id = r.id
          AND c.status = 'active'
          AND (
              v_role = 'creator'
              OR EXISTS (
                  SELECT 1 FROM public.community_members cm
                  WHERE cm.community_id = c.id AND cm.user_id = v_user_id AND cm.status = 'active'
              )
          )
    ) audience
    WHERE r.id = p_ride_id;
END;
$$;

REVOKE ALL ON FUNCTION public.list_community_rides(uuid, text, timestamptz, timestamptz, text, integer, timestamptz, uuid, integer) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.get_ride(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.list_community_rides(uuid, text, timestamptz, timestamptz, text, integer, timestamptz, uuid, integer) TO authenticated;
GRANT EXECUTE ON FUNCTION public.get_ride(uuid) TO authenticated;
--rollback DROP FUNCTION public.get_ride(uuid);
--rollback DROP FUNCTION public.list_community_rides(uuid, text, timestamptz, timestamptz, text, integer, timestamptz, uuid, integer);
