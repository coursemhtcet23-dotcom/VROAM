--liquibase formatted sql

-- Task 09: direct UPI/cash settlement and creator confirmation.
--
--   * VROAM holds no money and has no payment-provider confirmation. A payments row tracks
--     one non-creator rider's fare share (changelog 009) owed to the ride creator, who paid
--     the driver. The creator's own share is never collectible.
--   * Status meaning (one row per fare share, unique fare_share_id from changelog 001):
--       pending         the rider chose a method / started a UPI handoff, not yet reported
--       payer_reported  the rider says they paid (UPI or cash); not proof that money moved
--       confirmed       the creator checked and confirmed receipt; final
--       disputed        the creator says the money hasn't arrived; not collected
--       cancelled       the rider withdrew a pending payment or an unconfirmed report
--     No status exists for a share without a row; it reads as unpaid.
--   * Who may do what (each one SECURITY DEFINER function acting as auth.uid(), under the
--     ride row lock, only while the ride is awaiting_settlement):
--       start_upi_payment  rider (payer): returns the creator's private UPI ID, name and the
--                          exact amount for an external UPI handoff, and records a pending
--                          UPI payment. Refused (VRP03) when the creator has no UPI ID or it
--                          fails the documented shape check, so no malformed handoff is made.
--                          This is the only function that returns a UPI ID.
--       report_payment     rider: payer_reported with method upi or cash
--       cancel_payment     rider: pending or payer_reported -> cancelled
--       confirm_payment    creator (receiver): payer_reported or disputed -> confirmed
--       dispute_payment    creator (receiver): payer_reported -> disputed
--       complete_ride      creator: awaiting_settlement -> completed, only when every
--                          non-creator share is creator-confirmed (VRP06 otherwise; Figma
--                          2:70/2:74). Whether a ride may end with unpaid or disputed
--                          balances is undecided (decision log #3), so it is not allowed.
--     A UPI handoff, an app return or any client callback never confirms anything, and
--     nothing here reads or writes user_private_details.upi_verified_at.
--   * Integrity (triggers, so they hold for every role, including direct table writes):
--       - payer_id must be the share's ride member and receiver_id the ride's creator; the
--         share, payer and receiver can never change (VRP07);
--       - only the transitions listed in payment_transition_allowed are possible (VRP05);
--       - payments are never deleted, and every insert and status/method change is appended
--         to payment_events (actor, from, to, method), which can't be changed (VRP08).
--   * Reads: get_my_payment (the rider's own share and payment, with whether a UPI handoff is
--     possible but never the UPI ID) and get_settlement (creator dashboard: per-rider status
--     and totals computed in one query). Collected counts only creator-confirmed shares.
--
-- Error codes:
--   VRP01 not a paying rider on this ride      VRP02 the ride isn't awaiting settlement
--   VRP03 the creator's UPI ID is missing or malformed (pay in cash instead)
--   VRP04 unknown payment method               VRP05 that payment change isn't allowed
--   VRP06 every rider payment must be confirmed before the ride can end
--   VRP07 payer, receiver or share mismatch    VRP08 payment history can't be changed
--   VRR10 ride or payment not found, or not yours

--changeset vroam:033-payment-events-table
--comment: Append-only history of every payment status/method change.
CREATE TABLE public.payment_events (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    payment_id uuid NOT NULL REFERENCES public.payments(id) ON DELETE RESTRICT,
    actor_id uuid REFERENCES public.profiles(id) ON DELETE RESTRICT,
    from_status text CHECK (from_status IN ('pending', 'payer_reported', 'confirmed', 'disputed', 'cancelled')),
    to_status text NOT NULL CHECK (to_status IN ('pending', 'payer_reported', 'confirmed', 'disputed', 'cancelled')),
    method text NOT NULL CHECK (method IN ('upi', 'cash')),
    created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX payment_events_payment_created_idx ON public.payment_events (payment_id, created_at);

ALTER TABLE public.payment_events ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.payment_events FROM anon, authenticated;
--rollback DROP TABLE public.payment_events;

--changeset vroam:034-payment-integrity splitStatements:false
--comment: Clients lose direct access to payments; triggers enforce payer/receiver identity, allowed transitions, no deletes, and append-only history.
REVOKE ALL ON public.payments FROM anon, authenticated;

CREATE FUNCTION public.payment_transition_allowed(p_from text, p_to text)
RETURNS boolean
LANGUAGE sql
IMMUTABLE
SET search_path = ''
AS $$
    SELECT CASE
        WHEN p_from IS NULL THEN p_to IN ('pending', 'payer_reported')
        WHEN p_from = 'pending' THEN p_to IN ('pending', 'payer_reported', 'cancelled')
        WHEN p_from = 'payer_reported' THEN p_to IN ('payer_reported', 'confirmed', 'disputed', 'cancelled')
        WHEN p_from = 'disputed' THEN p_to IN ('payer_reported', 'confirmed')
        WHEN p_from = 'cancelled' THEN p_to IN ('pending', 'payer_reported')
        ELSE false
    END
$$;

CREATE FUNCTION public.check_payment_integrity()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
DECLARE
    v_member_user uuid;
    v_creator uuid;
BEGIN
    IF TG_OP = 'DELETE' THEN
        RAISE EXCEPTION 'Payments can''t be deleted' USING ERRCODE = 'VRP08';
    END IF;
    IF TG_OP = 'UPDATE' AND (NEW.fare_share_id IS DISTINCT FROM OLD.fare_share_id
                             OR NEW.payer_id IS DISTINCT FROM OLD.payer_id
                             OR NEW.receiver_id IS DISTINCT FROM OLD.receiver_id) THEN
        RAISE EXCEPTION 'A payment''s share, payer and receiver can''t change' USING ERRCODE = 'VRP07';
    END IF;
    IF TG_OP = 'INSERT' THEN
        SELECT m.user_id, r.creator_id INTO v_member_user, v_creator
        FROM public.fare_shares s
        JOIN public.ride_members m ON m.id = s.ride_member_id
        JOIN public.rides r ON r.id = s.ride_id
        WHERE s.id = NEW.fare_share_id;
        IF NOT FOUND OR NEW.payer_id IS DISTINCT FROM v_member_user
           OR NEW.receiver_id IS DISTINCT FROM v_creator OR v_member_user = v_creator THEN
            RAISE EXCEPTION 'The payer must be the share''s rider and the receiver the ride''s creator'
                USING ERRCODE = 'VRP07';
        END IF;
    END IF;
    IF NOT public.payment_transition_allowed(
        CASE WHEN TG_OP = 'INSERT' THEN NULL ELSE OLD.status END, NEW.status) THEN
        RAISE EXCEPTION 'A payment can''t go from % to %',
            CASE WHEN TG_OP = 'INSERT' THEN 'nothing' ELSE OLD.status END, NEW.status
            USING ERRCODE = 'VRP05';
    END IF;
    RETURN NEW;
END;
$$;

CREATE TRIGGER payments_integrity
BEFORE INSERT OR UPDATE OR DELETE ON public.payments
FOR EACH ROW EXECUTE FUNCTION public.check_payment_integrity();

CREATE FUNCTION public.record_payment_event()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
    IF TG_OP = 'INSERT' OR NEW.status IS DISTINCT FROM OLD.status OR NEW.method IS DISTINCT FROM OLD.method THEN
        INSERT INTO public.payment_events (payment_id, actor_id, from_status, to_status, method)
        VALUES (NEW.id, auth.uid(), CASE WHEN TG_OP = 'INSERT' THEN NULL ELSE OLD.status END,
                NEW.status, NEW.method);
    END IF;
    RETURN NULL;
END;
$$;

CREATE TRIGGER payments_history
AFTER INSERT OR UPDATE ON public.payments
FOR EACH ROW EXECUTE FUNCTION public.record_payment_event();

CREATE FUNCTION public.prevent_payment_event_change()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
    RAISE EXCEPTION 'Payment history can''t be changed or deleted' USING ERRCODE = 'VRP08';
END;
$$;

CREATE TRIGGER payment_events_immutable
BEFORE UPDATE OR DELETE ON public.payment_events
FOR EACH ROW EXECUTE FUNCTION public.prevent_payment_event_change();

CREATE TRIGGER payment_events_no_truncate
BEFORE TRUNCATE ON public.payment_events
FOR EACH STATEMENT EXECUTE FUNCTION public.prevent_payment_event_change();

CREATE TRIGGER payments_no_truncate
BEFORE TRUNCATE ON public.payments
FOR EACH STATEMENT EXECUTE FUNCTION public.prevent_payment_event_change();

REVOKE ALL ON FUNCTION public.payment_transition_allowed(text, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.check_payment_integrity() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.record_payment_event() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.prevent_payment_event_change() FROM PUBLIC, anon, authenticated;
--rollback DROP TRIGGER payments_no_truncate ON public.payments;
--rollback DROP TRIGGER payment_events_no_truncate ON public.payment_events;
--rollback DROP TRIGGER payment_events_immutable ON public.payment_events;
--rollback DROP FUNCTION public.prevent_payment_event_change();
--rollback DROP TRIGGER payments_history ON public.payments;
--rollback DROP FUNCTION public.record_payment_event();
--rollback DROP TRIGGER payments_integrity ON public.payments;
--rollback DROP FUNCTION public.check_payment_integrity();
--rollback DROP FUNCTION public.payment_transition_allowed(text, text);
--rollback GRANT ALL ON public.payments TO anon, authenticated;

--changeset vroam:035-settlement-functions splitStatements:false
--comment: Rider payment reads and actions, creator confirmation/dispute and dashboard, and gated ride completion.

-- The caller's own non-creator share on a ride, with the ride locked (writers) or not.
CREATE FUNCTION public.payer_share(p_ride_id uuid, p_lock boolean)
RETURNS TABLE (
    fare_share_id uuid,
    amount numeric,
    ride_status text,
    creator_id uuid,
    destination text
)
LANGUAGE plpgsql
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
    IF p_lock THEN
        SELECT * INTO v_ride FROM public.rides r WHERE r.id = p_ride_id FOR UPDATE;
    ELSE
        SELECT * INTO v_ride FROM public.rides r WHERE r.id = p_ride_id;
    END IF;
    RETURN QUERY
    SELECT s.id, s.amount, v_ride.status, v_ride.creator_id, v_ride.destination
    FROM public.fare_shares s
    JOIN public.ride_members m ON m.id = s.ride_member_id
    WHERE s.ride_id = v_ride.id AND m.user_id = v_user_id AND m.user_id <> v_ride.creator_id;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'You don''t owe a share on this ride' USING ERRCODE = 'VRP01';
    END IF;
END;
$$;

CREATE FUNCTION public.get_my_payment(p_ride_id uuid)
RETURNS TABLE (
    fare_share_id uuid,
    amount_paise bigint,
    fare_paise bigint,
    owed_to_creator_paise bigint,
    creator_name text,
    creator_photo_url text,
    payment_id uuid,
    status text,
    method text,
    reported_at timestamptz,
    confirmed_at timestamptz,
    payee_upi_available boolean,
    ride_status text
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
#variable_conflict use_column
DECLARE
    v_user_id uuid := auth.uid();
BEGIN
    IF v_user_id IS NULL THEN
        RAISE EXCEPTION 'Not signed in' USING ERRCODE = '28000';
    END IF;
    RETURN QUERY
    SELECT s.id,
           (s.amount * 100)::bigint,
           (f.actual_fare * 100)::bigint,
           (SELECT (sum(o.amount) * 100)::bigint FROM public.fare_shares o
            JOIN public.ride_members om ON om.id = o.ride_member_id
            WHERE o.fare_id = f.id AND om.user_id <> r.creator_id),
           cp.display_name,
           cp.profile_photo_url,
           p.id,
           COALESCE(p.status, 'unpaid'),
           p.method,
           p.reported_at,
           p.confirmed_at,
           COALESCE(d.upi_id IS NOT NULL
                    AND d.upi_id ~ '^[a-zA-Z0-9._-]+@[a-zA-Z0-9.-]+$'
                    AND length(split_part(d.upi_id, '@', 1)) BETWEEN 2 AND 256, false),
           r.status
    FROM public.rides r
    JOIN public.ride_fares f ON f.ride_id = r.id
    JOIN public.fare_shares s ON s.fare_id = f.id
    JOIN public.ride_members m ON m.id = s.ride_member_id
    JOIN public.profiles cp ON cp.id = r.creator_id
    LEFT JOIN public.user_private_details d ON d.user_id = r.creator_id
    LEFT JOIN public.payments p ON p.fare_share_id = s.id
    WHERE r.id = p_ride_id AND m.user_id = v_user_id AND m.user_id <> r.creator_id;
END;
$$;

CREATE FUNCTION public.start_upi_payment(p_ride_id uuid)
RETURNS TABLE (
    payment_id uuid,
    payee_upi_id text,
    payee_name text,
    amount text,
    note text
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
#variable_conflict use_column
DECLARE
    v_user_id uuid := auth.uid();
    v_share record;
    v_payment public.payments%ROWTYPE;
    v_upi text;
    v_name text;
BEGIN
    SELECT * INTO v_share FROM public.payer_share(p_ride_id, true);
    IF v_share.ride_status <> 'awaiting_settlement' THEN
        RAISE EXCEPTION 'This ride isn''t awaiting settlement' USING ERRCODE = 'VRP02';
    END IF;
    SELECT d.upi_id INTO v_upi FROM public.user_private_details d WHERE d.user_id = v_share.creator_id;
    -- Same basic shape check as the changeset 011 constraint (docs/UPI_VALIDATION.md): a
    -- format check only, never account or payment verification.
    IF v_upi IS NULL OR v_upi !~ '^[a-zA-Z0-9._-]+@[a-zA-Z0-9.-]+$'
       OR length(split_part(v_upi, '@', 1)) NOT BETWEEN 2 AND 256 THEN
        RAISE EXCEPTION 'The creator has no usable UPI ID' USING ERRCODE = 'VRP03';
    END IF;

    SELECT * INTO v_payment FROM public.payments p WHERE p.fare_share_id = v_share.fare_share_id FOR UPDATE;
    IF NOT FOUND THEN
        INSERT INTO public.payments (fare_share_id, payer_id, receiver_id, method, status)
        VALUES (v_share.fare_share_id, v_user_id, v_share.creator_id, 'upi', 'pending')
        RETURNING * INTO v_payment;
    ELSIF v_payment.status = 'confirmed' THEN
        RAISE EXCEPTION 'This payment is already confirmed' USING ERRCODE = 'VRP05';
    ELSIF v_payment.status IN ('pending', 'cancelled') THEN
        UPDATE public.payments SET status = 'pending', method = 'upi' WHERE id = v_payment.id;
    END IF;
    -- A reported or disputed payment keeps its status: paying again through UPI is reported
    -- separately by the rider.

    SELECT pr.display_name INTO v_name FROM public.profiles pr WHERE pr.id = v_share.creator_id;
    RETURN QUERY SELECT v_payment.id, v_upi, v_name, to_char(v_share.amount, 'FM9999999990.00'),
                        'VROAM ride to ' || left(v_share.destination, 40);
END;
$$;

CREATE FUNCTION public.report_payment(p_ride_id uuid, p_method text)
RETURNS text
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_user_id uuid := auth.uid();
    v_share record;
    v_payment public.payments%ROWTYPE;
    v_name text;
BEGIN
    IF p_method IS NULL OR p_method NOT IN ('upi', 'cash') THEN
        RAISE EXCEPTION 'Choose UPI or cash' USING ERRCODE = 'VRP04';
    END IF;
    SELECT * INTO v_share FROM public.payer_share(p_ride_id, true);
    IF v_share.ride_status <> 'awaiting_settlement' THEN
        RAISE EXCEPTION 'This ride isn''t awaiting settlement' USING ERRCODE = 'VRP02';
    END IF;

    SELECT * INTO v_payment FROM public.payments p WHERE p.fare_share_id = v_share.fare_share_id FOR UPDATE;
    IF FOUND AND v_payment.status = 'confirmed' THEN
        RETURN 'confirmed';
    END IF;
    IF FOUND AND v_payment.status = 'payer_reported' AND v_payment.method = p_method THEN
        RETURN 'payer_reported';
    END IF;
    IF NOT FOUND THEN
        INSERT INTO public.payments (fare_share_id, payer_id, receiver_id, method, status, reported_at)
        VALUES (v_share.fare_share_id, v_user_id, v_share.creator_id, p_method, 'payer_reported', now());
    ELSE
        UPDATE public.payments SET status = 'payer_reported', method = p_method, reported_at = now()
        WHERE id = v_payment.id;
    END IF;

    SELECT pr.display_name INTO v_name FROM public.profiles pr WHERE pr.id = v_user_id;
    INSERT INTO public.notifications (user_id, type, title, message, entity_type, entity_id)
    VALUES (v_share.creator_id, 'payment_reported', 'Payment reported',
            v_name || ' reported paying their share by ' || CASE p_method WHEN 'upi' THEN 'UPI' ELSE 'cash' END
                || '. Check that you received it before confirming.',
            'ride', p_ride_id);
    RETURN 'payer_reported';
END;
$$;

CREATE FUNCTION public.cancel_payment(p_ride_id uuid)
RETURNS text
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_share record;
    v_payment public.payments%ROWTYPE;
BEGIN
    SELECT * INTO v_share FROM public.payer_share(p_ride_id, true);
    IF v_share.ride_status <> 'awaiting_settlement' THEN
        RAISE EXCEPTION 'This ride isn''t awaiting settlement' USING ERRCODE = 'VRP02';
    END IF;
    SELECT * INTO v_payment FROM public.payments p WHERE p.fare_share_id = v_share.fare_share_id FOR UPDATE;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'There is no payment to cancel' USING ERRCODE = 'VRP05';
    END IF;
    IF v_payment.status = 'cancelled' THEN
        RETURN 'cancelled';
    END IF;
    IF v_payment.status NOT IN ('pending', 'payer_reported') THEN
        RAISE EXCEPTION 'A % payment can''t be cancelled', v_payment.status USING ERRCODE = 'VRP05';
    END IF;
    UPDATE public.payments SET status = 'cancelled' WHERE id = v_payment.id;
    RETURN 'cancelled';
END;
$$;

-- The receiver's payment, with its ride locked; VRR10 unless the caller is the ride creator.
CREATE FUNCTION public.receiver_payment(p_payment_id uuid)
RETURNS TABLE (payment_id uuid, status text, payer_id uuid, ride_id uuid, ride_status text, amount numeric)
LANGUAGE plpgsql
SET search_path = ''
AS $$
#variable_conflict use_column
DECLARE
    v_user_id uuid := auth.uid();
    v_ride_id uuid;
    v_ride_status text;
BEGIN
    IF v_user_id IS NULL THEN
        RAISE EXCEPTION 'Not signed in' USING ERRCODE = '28000';
    END IF;
    SELECT s.ride_id INTO v_ride_id
    FROM public.payments p JOIN public.fare_shares s ON s.id = p.fare_share_id
    WHERE p.id = p_payment_id AND p.receiver_id = v_user_id;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'Payment not found' USING ERRCODE = 'VRR10';
    END IF;
    SELECT r.status INTO v_ride_status FROM public.rides r
    WHERE r.id = v_ride_id AND r.creator_id = v_user_id FOR UPDATE;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'Payment not found' USING ERRCODE = 'VRR10';
    END IF;
    RETURN QUERY
    SELECT p.id, p.status, p.payer_id, v_ride_id, v_ride_status, s.amount
    FROM public.payments p JOIN public.fare_shares s ON s.id = p.fare_share_id
    WHERE p.id = p_payment_id
    FOR UPDATE OF p;
END;
$$;

CREATE FUNCTION public.confirm_payment(p_payment_id uuid)
RETURNS text
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_payment record;
    v_name text;
BEGIN
    SELECT * INTO v_payment FROM public.receiver_payment(p_payment_id);
    IF v_payment.status = 'confirmed' THEN
        RETURN 'confirmed';
    END IF;
    IF v_payment.ride_status <> 'awaiting_settlement' THEN
        RAISE EXCEPTION 'This ride isn''t awaiting settlement' USING ERRCODE = 'VRP02';
    END IF;
    IF v_payment.status NOT IN ('payer_reported', 'disputed') THEN
        RAISE EXCEPTION 'Only a reported or disputed payment can be confirmed (this one is %)',
            v_payment.status USING ERRCODE = 'VRP05';
    END IF;
    UPDATE public.payments SET status = 'confirmed', confirmed_at = now() WHERE id = v_payment.payment_id;

    SELECT pr.display_name INTO v_name FROM public.profiles pr WHERE pr.id = auth.uid();
    INSERT INTO public.notifications (user_id, type, title, message, entity_type, entity_id)
    VALUES (v_payment.payer_id, 'payment_confirmed', 'Payment confirmed',
            v_name || ' confirmed receiving your share.', 'ride', v_payment.ride_id);
    RETURN 'confirmed';
END;
$$;

CREATE FUNCTION public.dispute_payment(p_payment_id uuid)
RETURNS text
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_payment record;
    v_name text;
BEGIN
    SELECT * INTO v_payment FROM public.receiver_payment(p_payment_id);
    IF v_payment.status = 'disputed' THEN
        RETURN 'disputed';
    END IF;
    IF v_payment.ride_status <> 'awaiting_settlement' THEN
        RAISE EXCEPTION 'This ride isn''t awaiting settlement' USING ERRCODE = 'VRP02';
    END IF;
    IF v_payment.status <> 'payer_reported' THEN
        RAISE EXCEPTION 'Only a reported payment can be disputed (this one is %)',
            v_payment.status USING ERRCODE = 'VRP05';
    END IF;
    UPDATE public.payments SET status = 'disputed' WHERE id = v_payment.payment_id;

    SELECT pr.display_name INTO v_name FROM public.profiles pr WHERE pr.id = auth.uid();
    INSERT INTO public.notifications (user_id, type, title, message, entity_type, entity_id)
    VALUES (v_payment.payer_id, 'payment_disputed', 'Payment disputed',
            v_name || ' hasn''t received your share yet. Check your payment and report it again once it''s sorted.',
            'ride', v_payment.ride_id);
    RETURN 'disputed';
END;
$$;

CREATE FUNCTION public.get_settlement(p_ride_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_user_id uuid := auth.uid();
    v_ride public.rides%ROWTYPE;
    v_result jsonb;
BEGIN
    IF v_user_id IS NULL THEN
        RAISE EXCEPTION 'Not signed in' USING ERRCODE = '28000';
    END IF;
    SELECT * INTO v_ride FROM public.rides r WHERE r.id = p_ride_id AND r.creator_id = v_user_id;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'Ride not found' USING ERRCODE = 'VRR10';
    END IF;

    WITH shares AS (
        SELECT s.id AS fare_share_id,
               (s.amount * 100)::bigint AS amount_paise,
               m.user_id = v_ride.creator_id AS is_creator,
               (s.calculation_input ->> 'position')::integer AS position,
               pr.display_name,
               pr.profile_photo_url,
               p.id AS payment_id,
               COALESCE(p.status, 'unpaid') AS status,
               p.method,
               p.reported_at,
               p.confirmed_at,
               f.actual_fare
        FROM public.ride_fares f
        JOIN public.fare_shares s ON s.fare_id = f.id
        JOIN public.ride_members m ON m.id = s.ride_member_id
        JOIN public.profiles pr ON pr.id = m.user_id
        LEFT JOIN public.payments p ON p.fare_share_id = s.id
        WHERE f.ride_id = v_ride.id
    ),
    riders AS (SELECT * FROM shares WHERE NOT is_creator)
    SELECT jsonb_build_object(
        'ride_status', v_ride.status,
        'fare_entered', EXISTS (SELECT 1 FROM shares),
        'fare_paise', COALESCE((SELECT (max(actual_fare) * 100)::bigint FROM shares), 0),
        'creator_share_paise', COALESCE((SELECT sum(amount_paise) FROM shares WHERE is_creator), 0),
        'owed_paise', COALESCE((SELECT sum(amount_paise) FROM riders), 0),
        'reported_paise', COALESCE((SELECT sum(amount_paise) FROM riders WHERE status = 'payer_reported'), 0),
        'collected_paise', COALESCE((SELECT sum(amount_paise) FROM riders WHERE status = 'confirmed'), 0),
        'disputed_paise', COALESCE((SELECT sum(amount_paise) FROM riders WHERE status = 'disputed'), 0),
        'remaining_paise', COALESCE((SELECT sum(amount_paise) FROM riders WHERE status <> 'confirmed'), 0),
        'can_complete', v_ride.status = 'awaiting_settlement'
                        AND NOT EXISTS (SELECT 1 FROM riders WHERE status <> 'confirmed'),
        'payments', COALESCE((
            SELECT jsonb_agg(jsonb_build_object(
                       'fare_share_id', fare_share_id,
                       'payment_id', payment_id,
                       'rider_name', display_name,
                       'rider_photo_url', profile_photo_url,
                       'amount_paise', amount_paise,
                       'status', status,
                       'method', method,
                       'reported_at', reported_at,
                       'confirmed_at', confirmed_at)
                   ORDER BY position)
            FROM riders), '[]'::jsonb)
    ) INTO v_result;
    RETURN v_result;
END;
$$;

CREATE FUNCTION public.complete_ride(p_ride_id uuid)
RETURNS text
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_user_id uuid := auth.uid();
    v_ride public.rides%ROWTYPE;
    v_outstanding integer;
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
    IF v_ride.status = 'completed' THEN
        RETURN 'completed';
    END IF;
    IF v_ride.status <> 'awaiting_settlement' THEN
        RAISE EXCEPTION 'This ride isn''t awaiting settlement' USING ERRCODE = 'VRP02';
    END IF;
    -- Product gate (decision log #3 is unresolved): every non-creator share must be
    -- creator-confirmed. Unpaid, reported, disputed and cancelled shares all block ending.
    SELECT count(*) INTO v_outstanding
    FROM public.fare_shares s
    JOIN public.ride_members m ON m.id = s.ride_member_id
    LEFT JOIN public.payments p ON p.fare_share_id = s.id
    WHERE s.ride_id = v_ride.id AND m.user_id <> v_ride.creator_id
      AND (p.status IS NULL OR p.status <> 'confirmed');
    IF v_outstanding > 0 THEN
        RAISE EXCEPTION '% rider payment(s) still need your confirmation', v_outstanding
            USING ERRCODE = 'VRP06';
    END IF;

    UPDATE public.rides SET status = 'completed', completed_at = now() WHERE id = v_ride.id;

    SELECT p.display_name INTO v_creator_name FROM public.profiles p WHERE p.id = v_user_id;
    INSERT INTO public.notifications (user_id, type, title, message, entity_type, entity_id)
    SELECT m.user_id, 'ride_completed', 'Ride completed',
           v_creator_name || ' ended the ride to ' || v_ride.destination || '. Every payment is settled.',
           'ride', v_ride.id
    FROM public.ride_members m
    WHERE m.ride_id = v_ride.id AND m.status = 'active' AND m.user_id <> v_ride.creator_id;
    RETURN 'completed';
END;
$$;

REVOKE ALL ON FUNCTION public.payer_share(uuid, boolean) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.receiver_payment(uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.get_my_payment(uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.start_upi_payment(uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.report_payment(uuid, text) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.cancel_payment(uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.confirm_payment(uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.dispute_payment(uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.get_settlement(uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.complete_ride(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_my_payment(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.start_upi_payment(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.report_payment(uuid, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.cancel_payment(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.confirm_payment(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.dispute_payment(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.get_settlement(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.complete_ride(uuid) TO authenticated;
--rollback DROP FUNCTION public.complete_ride(uuid);
--rollback DROP FUNCTION public.get_settlement(uuid);
--rollback DROP FUNCTION public.dispute_payment(uuid);
--rollback DROP FUNCTION public.confirm_payment(uuid);
--rollback DROP FUNCTION public.receiver_payment(uuid);
--rollback DROP FUNCTION public.cancel_payment(uuid);
--rollback DROP FUNCTION public.report_payment(uuid, text);
--rollback DROP FUNCTION public.start_upi_payment(uuid);
--rollback DROP FUNCTION public.get_my_payment(uuid);
--rollback DROP FUNCTION public.payer_share(uuid, boolean);
