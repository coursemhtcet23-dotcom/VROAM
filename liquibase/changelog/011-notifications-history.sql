--liquibase formatted sql

-- Task 10: in-app notification inbox and ride/payment history.
--
--   * Notifications are written by the workflow functions of changelogs 007–010 inside the
--     same transaction as the change they describe, so a refused or rolled-back change leaves
--     no notification, and those functions return early on a repeat, so retries add none.
--     This changelog adds the one missing event: "amount due", written by a trigger on
--     fare_shares in the fare finalization transaction (one per non-creator share).
--   * Clients get no table privileges on notifications. A signed-in user reads and marks
--     only their own rows through the functions below (recipient only). Messages contain
--     display names, the ride's own route and amounts, never a phone number, UPI ID or
--     another applicant's pickup/drop-off.
--   * History is read from the persisted rides, ride_members, fare_shares and payments rows;
--     amounts use the same paise conversion as get_settlement, so they reconcile.
--   * Error codes: VRN01 notification not found (or not the caller's); VRH01 invalid
--     history arguments. 28000 when not signed in.

--changeset vroam:036-notification-privileges
REVOKE ALL ON public.notifications FROM anon, authenticated;
CREATE INDEX notifications_user_created_idx ON public.notifications (user_id, created_at DESC, id DESC);
--rollback DROP INDEX public.notifications_user_created_idx;
--rollback GRANT ALL ON public.notifications TO anon, authenticated;

--changeset vroam:037-payment-due-notification splitStatements:false
-- Exact rupee text for notification messages: 26805 → '₹268.05', 68400 → '₹684',
-- 12345600 → '₹1,23,456' (Indian digit grouping, as in the app).
CREATE FUNCTION public.format_inr_paise(p_paise bigint)
RETURNS text
LANGUAGE plpgsql
IMMUTABLE
SET search_path = ''
AS $$
DECLARE
    v_whole bigint := p_paise / 100;
    v_rest integer := (p_paise % 100)::integer;
    v_digits text := v_whole::text;
    v_grouped text;
BEGIN
    IF length(v_digits) > 3 THEN
        v_grouped := right(v_digits, 3);
        v_digits := left(v_digits, length(v_digits) - 3);
        WHILE length(v_digits) > 2 LOOP
            v_grouped := right(v_digits, 2) || ',' || v_grouped;
            v_digits := left(v_digits, length(v_digits) - 2);
        END LOOP;
        v_grouped := v_digits || ',' || v_grouped;
    ELSE
        v_grouped := v_digits;
    END IF;
    RETURN '₹' || v_grouped || CASE WHEN v_rest = 0 THEN '' ELSE '.' || lpad(v_rest::text, 2, '0') END;
END;
$$;

-- "Amount due": runs inside finalize_ride_fare's transaction for each share it inserts, so
-- it exists only if the fare is committed, and a retried finalization (which inserts no
-- shares) adds nothing. The creator's own share is not owed to anyone.
CREATE FUNCTION public.notify_payment_due()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_rider_id uuid;
    v_ride public.rides%ROWTYPE;
    v_creator_name text;
BEGIN
    SELECT m.user_id INTO v_rider_id FROM public.ride_members m WHERE m.id = NEW.ride_member_id;
    SELECT * INTO v_ride FROM public.rides r WHERE r.id = NEW.ride_id;
    IF v_rider_id IS NULL OR v_rider_id = v_ride.creator_id THEN
        RETURN NULL;
    END IF;
    SELECT p.display_name INTO v_creator_name FROM public.profiles p WHERE p.id = v_ride.creator_id;
    INSERT INTO public.notifications (user_id, type, title, message, entity_type, entity_id)
    VALUES (
        v_rider_id, 'payment_due', 'Amount due',
        'You owe ' || COALESCE(v_creator_name, 'the ride creator') || ' '
            || public.format_inr_paise((NEW.amount * 100)::bigint) || ' for the ride to '
            || v_ride.destination || '. Pay them directly, then report it in VROAM.',
        'ride', v_ride.id
    );
    RETURN NULL;
END;
$$;

CREATE TRIGGER fare_shares_payment_due
AFTER INSERT ON public.fare_shares
FOR EACH ROW EXECUTE FUNCTION public.notify_payment_due();

REVOKE ALL ON FUNCTION public.format_inr_paise(bigint) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.notify_payment_due() FROM PUBLIC, anon, authenticated;
--rollback DROP TRIGGER fare_shares_payment_due ON public.fare_shares;
--rollback DROP FUNCTION public.notify_payment_due();
--rollback DROP FUNCTION public.format_inr_paise(bigint);

--changeset vroam:038-notification-history-functions splitStatements:false
-- The caller's notifications, newest first, keyset-paginated by (created_at, id).
-- ride_id is resolved for deep links (directly, or through the join request) and is null
-- when the linked row no longer exists; the app then shows the notification without a link.
CREATE FUNCTION public.list_my_notifications(
    p_limit integer DEFAULT 20,
    p_before_created_at timestamptz DEFAULT NULL,
    p_before_id uuid DEFAULT NULL
)
RETURNS TABLE (
    id uuid,
    type text,
    title text,
    message text,
    entity_type text,
    entity_id uuid,
    ride_id uuid,
    read_at timestamptz,
    created_at timestamptz
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_user_id uuid := auth.uid();
    v_limit integer := LEAST(GREATEST(COALESCE(p_limit, 20), 1), 50);
BEGIN
    IF v_user_id IS NULL THEN
        RAISE EXCEPTION 'Not signed in' USING ERRCODE = '28000';
    END IF;
    IF (p_before_created_at IS NULL) <> (p_before_id IS NULL) THEN
        RAISE EXCEPTION 'Both cursor values are required' USING ERRCODE = 'VRH01';
    END IF;
    RETURN QUERY
    SELECT n.id, n.type, n.title, n.message, n.entity_type, n.entity_id,
           CASE n.entity_type
               WHEN 'ride' THEN (SELECT r.id FROM public.rides r WHERE r.id = n.entity_id)
               WHEN 'ride_request' THEN (SELECT q.ride_id FROM public.ride_requests q WHERE q.id = n.entity_id)
           END,
           n.read_at, n.created_at
    FROM public.notifications n
    WHERE n.user_id = v_user_id
      AND (p_before_created_at IS NULL OR (n.created_at, n.id) < (p_before_created_at, p_before_id))
    ORDER BY n.created_at DESC, n.id DESC
    LIMIT v_limit;
END;
$$;

CREATE FUNCTION public.count_my_unread_notifications()
RETURNS integer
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
    RETURN (SELECT count(*)::integer FROM public.notifications n
            WHERE n.user_id = v_user_id AND n.read_at IS NULL);
END;
$$;

-- Marks one of the caller's notifications read; repeating keeps the first read time.
-- Another user's notification is indistinguishable from a missing one (VRN01).
CREATE FUNCTION public.mark_notification_read(p_notification_id uuid)
RETURNS timestamptz
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_user_id uuid := auth.uid();
    v_read_at timestamptz;
BEGIN
    IF v_user_id IS NULL THEN
        RAISE EXCEPTION 'Not signed in' USING ERRCODE = '28000';
    END IF;
    UPDATE public.notifications n
    SET read_at = COALESCE(n.read_at, now())
    WHERE n.id = p_notification_id AND n.user_id = v_user_id
    RETURNING n.read_at INTO v_read_at;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'Notification not found' USING ERRCODE = 'VRN01';
    END IF;
    RETURN v_read_at;
END;
$$;

-- Marks all of the caller's unread notifications read; returns how many changed.
CREATE FUNCTION public.mark_all_notifications_read()
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_user_id uuid := auth.uid();
    v_count integer;
BEGIN
    IF v_user_id IS NULL THEN
        RAISE EXCEPTION 'Not signed in' USING ERRCODE = '28000';
    END IF;
    UPDATE public.notifications n SET read_at = now()
    WHERE n.user_id = v_user_id AND n.read_at IS NULL;
    GET DIAGNOSTICS v_count = ROW_COUNT;
    RETURN v_count;
END;
$$;

-- Rides the caller created or had a seat on, newest departure first, keyset-paginated by
-- (departure_time, id). 'active': rides still under way (open, locked, in_progress,
-- awaiting_settlement) where the caller is the creator or still holds a seat. 'past':
-- everything else (completed or cancelled rides, and seats the caller left or lost).
-- A rider sees their own latest seat, share and payment; the creator sees what riders owe
-- and what they confirmed (null until the fare is entered). Never phone numbers, UPI IDs or other riders' details.
CREATE FUNCTION public.list_my_rides(
    p_scope text,
    p_limit integer DEFAULT 20,
    p_before_departure timestamptz DEFAULT NULL,
    p_before_id uuid DEFAULT NULL
)
RETURNS TABLE (
    ride_id uuid,
    origin text,
    destination text,
    departure_time timestamptz,
    ride_status text,
    role text,
    seat_status text,
    creator_name text,
    seats_limit integer,
    filled_seats integer,
    fare_paise bigint,
    my_share_paise bigint,
    payment_status text,
    owed_paise bigint,
    collected_paise bigint
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_user_id uuid := auth.uid();
    v_limit integer := LEAST(GREATEST(COALESCE(p_limit, 20), 1), 50);
BEGIN
    IF v_user_id IS NULL THEN
        RAISE EXCEPTION 'Not signed in' USING ERRCODE = '28000';
    END IF;
    IF p_scope IS NULL OR p_scope NOT IN ('active', 'past')
       OR (p_before_departure IS NULL) <> (p_before_id IS NULL) THEN
        RAISE EXCEPTION 'Invalid history arguments' USING ERRCODE = 'VRH01';
    END IF;
    RETURN QUERY
    WITH seats AS (
        SELECT DISTINCT ON (m.ride_id) m.ride_id, m.status
        FROM public.ride_members m
        JOIN public.rides r ON r.id = m.ride_id
        WHERE m.user_id = v_user_id AND r.creator_id <> v_user_id
        ORDER BY m.ride_id, m.joined_at DESC, m.id DESC
    ),
    mine AS (
        SELECT r.*, 'creator'::text AS my_role, 'active'::text AS my_seat
        FROM public.rides r WHERE r.creator_id = v_user_id
        UNION ALL
        SELECT r.*, 'rider'::text, s.status
        FROM seats s JOIN public.rides r ON r.id = s.ride_id
    ),
    scoped AS (
        SELECT * FROM mine x
        WHERE (x.status IN ('open', 'locked', 'in_progress', 'awaiting_settlement')
               AND x.my_seat = 'active') = (p_scope = 'active')
          AND (p_before_departure IS NULL
               OR (x.departure_time, x.id) < (p_before_departure, p_before_id))
        ORDER BY x.departure_time DESC, x.id DESC
        LIMIT v_limit
    )
    SELECT x.id, x.origin, x.destination, x.departure_time, x.status, x.my_role, x.my_seat,
           cp.display_name,
           x.seats_limit::integer,
           (SELECT count(*)::integer FROM public.ride_members a
            WHERE a.ride_id = x.id AND a.status = 'active'),
           (f.actual_fare * 100)::bigint,
           own.amount_paise,
           CASE WHEN x.my_role = 'rider' AND own.share_id IS NOT NULL
                THEN COALESCE(own.payment_status, 'unpaid') END,
           CASE WHEN x.my_role = 'creator' AND f.id IS NOT NULL THEN owed.total END,
           CASE WHEN x.my_role = 'creator' AND f.id IS NOT NULL THEN owed.confirmed END
    FROM scoped x
    JOIN public.profiles cp ON cp.id = x.creator_id
    LEFT JOIN public.ride_fares f ON f.ride_id = x.id
    LEFT JOIN LATERAL (
        SELECT s.id AS share_id, (s.amount * 100)::bigint AS amount_paise, p.status AS payment_status
        FROM public.fare_shares s
        JOIN public.ride_members m ON m.id = s.ride_member_id
        LEFT JOIN public.payments p ON p.fare_share_id = s.id
        WHERE s.ride_id = x.id AND m.user_id = v_user_id
        LIMIT 1
    ) own ON true
    LEFT JOIN LATERAL (
        SELECT COALESCE(sum((s.amount * 100)::bigint), 0)::bigint AS total,
               COALESCE(sum((s.amount * 100)::bigint) FILTER (WHERE p.status = 'confirmed'), 0)::bigint AS confirmed
        FROM public.fare_shares s
        JOIN public.ride_members m ON m.id = s.ride_member_id
        LEFT JOIN public.payments p ON p.fare_share_id = s.id
        WHERE s.ride_id = x.id AND m.user_id <> x.creator_id
    ) owed ON true
    ORDER BY x.departure_time DESC, x.id DESC;
END;
$$;

-- Every non-creator fare share the caller owes (you_owe) or is owed as creator
-- (owed_to_you), newest departure first, keyset-paginated by (departure_time, share id).
-- Amounts and statuses come from fare_shares and payments, as in get_settlement.
CREATE FUNCTION public.list_my_payment_history(
    p_limit integer DEFAULT 20,
    p_before_departure timestamptz DEFAULT NULL,
    p_before_id uuid DEFAULT NULL
)
RETURNS TABLE (
    fare_share_id uuid,
    ride_id uuid,
    origin text,
    destination text,
    departure_time timestamptz,
    ride_status text,
    direction text,
    counterparty_name text,
    amount_paise bigint,
    status text,
    method text,
    reported_at timestamptz,
    confirmed_at timestamptz
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_user_id uuid := auth.uid();
    v_limit integer := LEAST(GREATEST(COALESCE(p_limit, 20), 1), 50);
BEGIN
    IF v_user_id IS NULL THEN
        RAISE EXCEPTION 'Not signed in' USING ERRCODE = '28000';
    END IF;
    IF (p_before_departure IS NULL) <> (p_before_id IS NULL) THEN
        RAISE EXCEPTION 'Invalid history arguments' USING ERRCODE = 'VRH01';
    END IF;
    RETURN QUERY
    SELECT s.id, r.id, r.origin, r.destination, r.departure_time, r.status,
           CASE WHEN m.user_id = v_user_id THEN 'you_owe' ELSE 'owed_to_you' END,
           CASE WHEN m.user_id = v_user_id THEN cp.display_name ELSE rp.display_name END,
           (s.amount * 100)::bigint,
           COALESCE(p.status, 'unpaid'),
           p.method, p.reported_at, p.confirmed_at
    FROM public.fare_shares s
    JOIN public.ride_members m ON m.id = s.ride_member_id
    JOIN public.rides r ON r.id = s.ride_id
    JOIN public.profiles cp ON cp.id = r.creator_id
    JOIN public.profiles rp ON rp.id = m.user_id
    LEFT JOIN public.payments p ON p.fare_share_id = s.id
    WHERE m.user_id <> r.creator_id
      AND (m.user_id = v_user_id OR r.creator_id = v_user_id)
      AND (p_before_departure IS NULL OR (r.departure_time, s.id) < (p_before_departure, p_before_id))
    ORDER BY r.departure_time DESC, s.id DESC
    LIMIT v_limit;
END;
$$;

-- Completed rides the caller created or travelled on (still seated when it ended).
CREATE FUNCTION public.count_my_completed_rides()
RETURNS integer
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
    RETURN (
        SELECT count(*)::integer FROM public.rides r
        WHERE r.status = 'completed'
          AND (r.creator_id = v_user_id
               OR EXISTS (SELECT 1 FROM public.ride_members m
                          WHERE m.ride_id = r.id AND m.user_id = v_user_id AND m.status = 'active'))
    );
END;
$$;

REVOKE ALL ON FUNCTION public.list_my_notifications(integer, timestamptz, uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.count_my_unread_notifications() FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.mark_notification_read(uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.mark_all_notifications_read() FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.list_my_rides(text, integer, timestamptz, uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.list_my_payment_history(integer, timestamptz, uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.count_my_completed_rides() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.list_my_notifications(integer, timestamptz, uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.count_my_unread_notifications() TO authenticated;
GRANT EXECUTE ON FUNCTION public.mark_notification_read(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.mark_all_notifications_read() TO authenticated;
GRANT EXECUTE ON FUNCTION public.list_my_rides(text, integer, timestamptz, uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.list_my_payment_history(integer, timestamptz, uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.count_my_completed_rides() TO authenticated;
--rollback DROP FUNCTION public.count_my_completed_rides();
--rollback DROP FUNCTION public.list_my_payment_history(integer, timestamptz, uuid);
--rollback DROP FUNCTION public.list_my_rides(text, integer, timestamptz, uuid);
--rollback DROP FUNCTION public.mark_all_notifications_read();
--rollback DROP FUNCTION public.mark_notification_read(uuid);
--rollback DROP FUNCTION public.count_my_unread_notifications();
--rollback DROP FUNCTION public.list_my_notifications(integer, timestamptz, uuid);
