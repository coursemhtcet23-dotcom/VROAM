--liquibase formatted sql

-- Task 08: creator-entered actual fare and deterministic fare allocation.
--
--   * The creator paid the driver in full. After the ride has started (status in_progress)
--     the creator enters the actual fare in paise (integer minor units; no binary floating
--     point anywhere). finalize_ride_fare then, in one transaction under the ride row lock:
--       - writes one ride_fares row (unique per ride),
--       - writes one fare_shares snapshot per active ride member (everyone who travelled,
--         the creator included),
--       - moves the ride in_progress -> awaiting_settlement,
--       - notifies every non-creator participant.
--     A retry with the same amount returns 'already_finalized' and writes nothing; a
--     different amount is refused (VRF03). Concurrent calls serialize on the ride lock, so
--     at most one fare and one set of shares can ever exist for a ride.
--   * Allocation (calculation version fare-v1), shared by preview and finalize so the
--     review screen shows exactly what will be stored:
--       weight      equal split: 1 per participant
--                   distance split: recorded ride_members.distance_km in hundredths of a km
--                   (numeric(8,2), so exact). Every participant needs a recorded distance
--                   above zero, otherwise distance split is refused (VRF04); distances are
--                   never estimated.
--       exact share fare_paise * weight / total_weight (a rational number)
--       rounding    each participant first gets the whole-paise floor of the exact share; the
--                   paise left over (always fewer than the number of participants) go one
--                   each to the largest fractional remainders, ties broken by participant
--                   order (joined_at, then member id; the creator joined first). Shares
--                   therefore always sum exactly to the fare.
--     Every input is kept in fare_shares.calculation_input (version, method, fare, weight,
--     total weight, floor, remainder and the extra paisa) together with distance_km, so a
--     share can be re-derived and explained later.
--   * Fare snapshots are immutable: a trigger refuses UPDATE, DELETE and TRUNCATE on
--     ride_fares and fare_shares for every role, so settlement (Task 09) can never see a
--     silently changed amount. Corrections need a later, audited adjustment design.
--   * Clients can't read or write ride_fares/fare_shares directly. preview_ride_fare
--     (creator, before finalizing) and get_ride_fare (creator and the riders who travelled)
--     return the breakdown with public profile fields only; a rider gets every amount and
--     distance but only the creator's and their own name and photo.
--
-- Error codes:
--   VRF01 invalid fare amount (must be 1 to 9,999,999,999 paise)
--   VRF02 the fare can only be entered while the ride is in progress
--   VRF03 the fare for this ride is already finalized (with a different amount)
--   VRF04 distance split needs a recorded distance above zero for every participant
--   VRF05 fare snapshots can't be changed or deleted
--   VRR10 ride not found or not yours

--changeset vroam:030-fare-table-privileges
--comment: Clients never touch ride_fares or fare_shares directly; reads and writes go through the functions in changeset 032.
REVOKE ALL ON public.ride_fares FROM anon, authenticated;
REVOKE ALL ON public.fare_shares FROM anon, authenticated;
--rollback GRANT ALL ON public.ride_fares TO anon, authenticated;
--rollback GRANT ALL ON public.fare_shares TO anon, authenticated;

--changeset vroam:031-fare-snapshot-immutability splitStatements:false
--comment: ride_fares and fare_shares rows can be inserted once and never updated, deleted or truncated.
CREATE FUNCTION public.prevent_fare_snapshot_change()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
    RAISE EXCEPTION 'Fare snapshots on % can''t be changed or deleted', TG_TABLE_NAME
        USING ERRCODE = 'VRF05';
END;
$$;

CREATE TRIGGER ride_fares_immutable
BEFORE UPDATE OR DELETE ON public.ride_fares
FOR EACH ROW EXECUTE FUNCTION public.prevent_fare_snapshot_change();

CREATE TRIGGER ride_fares_no_truncate
BEFORE TRUNCATE ON public.ride_fares
FOR EACH STATEMENT EXECUTE FUNCTION public.prevent_fare_snapshot_change();

CREATE TRIGGER fare_shares_immutable
BEFORE UPDATE OR DELETE ON public.fare_shares
FOR EACH ROW EXECUTE FUNCTION public.prevent_fare_snapshot_change();

CREATE TRIGGER fare_shares_no_truncate
BEFORE TRUNCATE ON public.fare_shares
FOR EACH STATEMENT EXECUTE FUNCTION public.prevent_fare_snapshot_change();

REVOKE ALL ON FUNCTION public.prevent_fare_snapshot_change() FROM PUBLIC, anon, authenticated;
--rollback DROP TRIGGER fare_shares_no_truncate ON public.fare_shares;
--rollback DROP TRIGGER fare_shares_immutable ON public.fare_shares;
--rollback DROP TRIGGER ride_fares_no_truncate ON public.ride_fares;
--rollback DROP TRIGGER ride_fares_immutable ON public.ride_fares;
--rollback DROP FUNCTION public.prevent_fare_snapshot_change();

--changeset vroam:032-fare-functions splitStatements:false
--comment: allocate_ride_fare (internal, exact paise allocation), preview_ride_fare, finalize_ride_fare (atomic, idempotent) and get_ride_fare.
CREATE FUNCTION public.allocate_ride_fare(p_ride_id uuid, p_fare_paise bigint)
RETURNS TABLE (
    ride_member_id uuid,
    member_user_id uuid,
    is_creator boolean,
    share_position integer,
    distance_km numeric,
    weight bigint,
    total_weight bigint,
    amount_paise bigint,
    calculation_input jsonb
)
LANGUAGE plpgsql
STABLE
SET search_path = ''
AS $$
#variable_conflict use_column
DECLARE
    v_ride public.rides%ROWTYPE;
    v_people integer;
    v_missing integer;
BEGIN
    IF p_fare_paise IS NULL OR p_fare_paise < 1 OR p_fare_paise > 9999999999 THEN
        RAISE EXCEPTION 'The fare must be between 1 and 9,999,999,999 paise'
            USING ERRCODE = 'VRF01';
    END IF;
    SELECT * INTO v_ride FROM public.rides r WHERE r.id = p_ride_id;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'Ride not found' USING ERRCODE = 'VRR10';
    END IF;

    SELECT count(*), count(*) FILTER (WHERE m.distance_km IS NULL OR m.distance_km <= 0)
    INTO v_people, v_missing
    FROM public.ride_members m
    WHERE m.ride_id = v_ride.id AND m.status = 'active';
    IF v_people = 0 THEN
        RAISE EXCEPTION 'This ride has no participants' USING ERRCODE = 'VRF02';
    END IF;
    IF v_ride.split_method = 'distance' AND v_missing > 0 THEN
        RAISE EXCEPTION '% of % participants have no recorded distance', v_missing, v_people
            USING ERRCODE = 'VRF04';
    END IF;

    RETURN QUERY
    WITH participants AS (
        SELECT m.id AS member_id,
               m.user_id AS user_id,
               m.user_id = v_ride.creator_id AS creator,
               m.distance_km AS km,
               (row_number() OVER (ORDER BY m.joined_at, m.id))::integer AS pos,
               CASE WHEN v_ride.split_method = 'distance'
                    THEN (m.distance_km * 100)::bigint
                    ELSE 1::bigint END AS w
        FROM public.ride_members m
        WHERE m.ride_id = v_ride.id AND m.status = 'active'
    ),
    floored AS (
        SELECT p.*,
               t.tw,
               div(p_fare_paise::numeric * p.w, t.tw)::bigint AS base,
               mod(p_fare_paise::numeric * p.w, t.tw)::bigint AS rem
        FROM participants p
        CROSS JOIN (SELECT sum(w)::bigint AS tw FROM participants) t
    ),
    ranked AS (
        SELECT f.*,
               row_number() OVER (ORDER BY f.rem DESC, f.pos) AS rk,
               p_fare_paise - sum(f.base) OVER () AS leftover
        FROM floored f
    )
    SELECT r.member_id,
           r.user_id,
           r.creator,
           r.pos,
           r.km,
           r.w,
           r.tw,
           r.base + CASE WHEN r.rk <= r.leftover THEN 1 ELSE 0 END,
           jsonb_build_object(
               'calculation_version', 'fare-v1',
               'split_method', v_ride.split_method,
               'fare_paise', p_fare_paise,
               'participants', v_people,
               'position', r.pos,
               'weight', r.w,
               'weight_unit', CASE WHEN v_ride.split_method = 'distance'
                                   THEN 'distance_km_hundredths' ELSE 'equal' END,
               'total_weight', r.tw,
               'distance_km', r.km,
               'base_paise', r.base,
               'remainder', r.rem,
               'remainder_paise', CASE WHEN r.rk <= r.leftover THEN 1 ELSE 0 END,
               'amount_paise', r.base + CASE WHEN r.rk <= r.leftover THEN 1 ELSE 0 END,
               'rounding', 'floor to paise; leftover paise to largest remainders, ties by participant order'
           )
    FROM ranked r
    ORDER BY r.pos;
END;
$$;

CREATE FUNCTION public.preview_ride_fare(p_ride_id uuid, p_fare_paise bigint)
RETURNS TABLE (
    member_id uuid,
    display_name text,
    photo_url text,
    is_creator boolean,
    is_viewer boolean,
    share_position integer,
    distance_hundredths bigint,
    total_distance_hundredths bigint,
    amount_paise bigint,
    fare_paise bigint,
    split_method text,
    calculation_version text,
    finalized boolean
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
    SELECT * INTO v_ride FROM public.rides r
    WHERE r.id = p_ride_id AND r.creator_id = v_user_id;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'Ride not found' USING ERRCODE = 'VRR10';
    END IF;
    IF EXISTS (SELECT 1 FROM public.ride_fares f WHERE f.ride_id = v_ride.id) THEN
        RAISE EXCEPTION 'The fare for this ride is already finalized' USING ERRCODE = 'VRF03';
    END IF;
    IF v_ride.status <> 'in_progress' THEN
        RAISE EXCEPTION 'The fare can only be entered while the ride is in progress (it is %)',
            v_ride.status USING ERRCODE = 'VRF02';
    END IF;

    RETURN QUERY
    SELECT a.ride_member_id,
           p.display_name,
           p.profile_photo_url,
           a.is_creator,
           a.member_user_id = v_user_id,
           a.share_position,
           CASE WHEN v_ride.split_method = 'distance' THEN a.weight END,
           CASE WHEN v_ride.split_method = 'distance' THEN a.total_weight END,
           a.amount_paise,
           p_fare_paise,
           v_ride.split_method,
           'fare-v1'::text,
           false
    FROM public.allocate_ride_fare(v_ride.id, p_fare_paise) a
    JOIN public.profiles p ON p.id = a.member_user_id
    ORDER BY a.share_position;
END;
$$;

CREATE FUNCTION public.finalize_ride_fare(p_ride_id uuid, p_fare_paise bigint)
RETURNS text
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_user_id uuid := auth.uid();
    v_ride public.rides%ROWTYPE;
    v_existing public.ride_fares%ROWTYPE;
    v_fare_id uuid;
    v_creator_name text;
    v_allocated bigint;
BEGIN
    IF v_user_id IS NULL THEN
        RAISE EXCEPTION 'Not signed in' USING ERRCODE = '28000';
    END IF;
    -- The same row lock start_ride and the join functions take: concurrent finalizations
    -- (and any lifecycle change) wait here, then see the committed result.
    SELECT * INTO v_ride FROM public.rides r
    WHERE r.id = p_ride_id AND r.creator_id = v_user_id
    FOR UPDATE;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'Ride not found' USING ERRCODE = 'VRR10';
    END IF;

    SELECT * INTO v_existing FROM public.ride_fares f WHERE f.ride_id = v_ride.id;
    IF FOUND THEN
        IF p_fare_paise IS NOT NULL AND v_existing.actual_fare * 100 = p_fare_paise THEN
            RETURN 'already_finalized';
        END IF;
        RAISE EXCEPTION 'The fare for this ride is already finalized' USING ERRCODE = 'VRF03';
    END IF;
    IF v_ride.status <> 'in_progress' THEN
        RAISE EXCEPTION 'The fare can only be entered while the ride is in progress (it is %)',
            v_ride.status USING ERRCODE = 'VRF02';
    END IF;
    IF p_fare_paise IS NULL OR p_fare_paise < 1 OR p_fare_paise > 9999999999 THEN
        RAISE EXCEPTION 'The fare must be between 1 and 9,999,999,999 paise'
            USING ERRCODE = 'VRF01';
    END IF;

    -- One transaction: if the distances are invalid (raised by allocate_ride_fare)
    -- or any statement below fails, the fare row inserted here is rolled back with it.
    INSERT INTO public.ride_fares (ride_id, actual_fare, split_method, calculation_version, created_by)
    VALUES (v_ride.id, p_fare_paise / 100.0, v_ride.split_method, 'fare-v1', v_user_id)
    RETURNING id INTO v_fare_id;

    INSERT INTO public.fare_shares (fare_id, ride_id, ride_member_id, amount, distance_km, calculation_input)
    SELECT v_fare_id, v_ride.id, a.ride_member_id, a.amount_paise / 100.0, a.distance_km,
           a.calculation_input
    FROM public.allocate_ride_fare(v_ride.id, p_fare_paise) a
    ORDER BY a.share_position;

    SELECT sum(s.amount * 100)::bigint INTO v_allocated
    FROM public.fare_shares s WHERE s.fare_id = v_fare_id;
    IF v_allocated IS DISTINCT FROM p_fare_paise THEN
        RAISE EXCEPTION 'Allocated % paise for a fare of % paise', v_allocated, p_fare_paise;
    END IF;

    UPDATE public.rides SET status = 'awaiting_settlement' WHERE id = v_ride.id;

    SELECT p.display_name INTO v_creator_name FROM public.profiles p WHERE p.id = v_user_id;
    INSERT INTO public.notifications (user_id, type, title, message, entity_type, entity_id)
    SELECT m.user_id, 'fare_finalized', 'Fare split ready',
           v_creator_name || ' entered the fare for the ride to ' || v_ride.destination
               || '. Open the ride to see your share.',
           'ride', v_ride.id
    FROM public.fare_shares s
    JOIN public.ride_members m ON m.id = s.ride_member_id
    WHERE s.fare_id = v_fare_id AND m.user_id <> v_ride.creator_id;

    RETURN 'finalized';
END;
$$;

CREATE FUNCTION public.get_ride_fare(p_ride_id uuid)
RETURNS TABLE (
    member_id uuid,
    display_name text,
    photo_url text,
    is_creator boolean,
    is_viewer boolean,
    share_position integer,
    distance_hundredths bigint,
    total_distance_hundredths bigint,
    amount_paise bigint,
    fare_paise bigint,
    split_method text,
    calculation_version text,
    finalized boolean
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
    -- The creator, or a rider who travelled (an active member; nobody can leave after start).
    SELECT * INTO v_ride FROM public.rides r
    WHERE r.id = p_ride_id
      AND (r.creator_id = v_user_id
           OR EXISTS (SELECT 1 FROM public.ride_members m
                      WHERE m.ride_id = r.id AND m.user_id = v_user_id AND m.status = 'active'));
    IF NOT FOUND THEN
        RAISE EXCEPTION 'Ride not found' USING ERRCODE = 'VRR10';
    END IF;

    -- No rows until the creator has finalized the fare. Riders see every amount and distance
    -- (so the split can be checked) but other riders' names and photos only reach the
    -- creator, as co-riders' profiles aren't shared with riders yet (decision log #7, #12).
    RETURN QUERY
    SELECT s.ride_member_id,
           CASE WHEN v_user_id = v_ride.creator_id OR m.user_id IN (v_user_id, v_ride.creator_id)
                THEN p.display_name END,
           CASE WHEN v_user_id = v_ride.creator_id OR m.user_id IN (v_user_id, v_ride.creator_id)
                THEN p.profile_photo_url END,
           m.user_id = v_ride.creator_id,
           m.user_id = v_user_id,
           (s.calculation_input ->> 'position')::integer,
           CASE WHEN f.split_method = 'distance' THEN (s.distance_km * 100)::bigint END,
           CASE WHEN f.split_method = 'distance'
                THEN (s.calculation_input ->> 'total_weight')::bigint END,
           (s.amount * 100)::bigint,
           (f.actual_fare * 100)::bigint,
           f.split_method,
           f.calculation_version,
           true
    FROM public.ride_fares f
    JOIN public.fare_shares s ON s.fare_id = f.id
    JOIN public.ride_members m ON m.id = s.ride_member_id
    JOIN public.profiles p ON p.id = m.user_id
    WHERE f.ride_id = v_ride.id
    ORDER BY (s.calculation_input ->> 'position')::integer;
END;
$$;

REVOKE ALL ON FUNCTION public.allocate_ride_fare(uuid, bigint) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.preview_ride_fare(uuid, bigint) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.finalize_ride_fare(uuid, bigint) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.get_ride_fare(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.preview_ride_fare(uuid, bigint) TO authenticated;
GRANT EXECUTE ON FUNCTION public.finalize_ride_fare(uuid, bigint) TO authenticated;
GRANT EXECUTE ON FUNCTION public.get_ride_fare(uuid) TO authenticated;
--rollback DROP FUNCTION public.get_ride_fare(uuid);
--rollback DROP FUNCTION public.finalize_ride_fare(uuid, bigint);
--rollback DROP FUNCTION public.preview_ride_fare(uuid, bigint);
--rollback DROP FUNCTION public.allocate_ride_fare(uuid, bigint);
