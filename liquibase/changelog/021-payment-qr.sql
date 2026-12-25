--liquibase formatted sql

-- VROAM-20 follow-up: the ride's creator shows a standard UPI payment QR on their own phone,
-- and each rider scans it with their UPI app's own scanner (docs/UPI_VALIDATION.md,
-- decision log #23).
--
--   073  get_payment_qr: for the ride's creator only, while the ride is awaiting settlement:
--        the creator's own UPI ID and name, and one row per rider who still has to pay, with
--        that rider's exact amount. The app turns each row into a `upi://pay` QR shown on the
--        creator's screen. It reads only: showing a QR never creates, reports or confirms a
--        payment. The rider still reports paying and only the creator confirms, as before.
--
-- The creator's UPI ID goes only to the creator. Riders never receive it from this function;
-- a rider learns it only by scanning the creator's QR, as when paying anyone by UPI.

--changeset vroam:073-get-payment-qr splitStatements:false
--comment: For the ride's creator while the ride is awaiting settlement: their own UPI ID and name and each unpaid rider's exact amount, for a payment QR on the creator's screen. Read only.

-- Rows, one per rider whose payment is unpaid, pending, cancelled or disputed, in the fare
-- split's order (riders who reported paying, or whose payment is confirmed, are left out):
--   fare_share_id the rider's share
--   rider_name    the rider's display name, shown above the QR
--   payee_upi_id  the creator's own UPI ID (format check only, docs/UPI_VALIDATION.md)
--   payee_name    the creator's display name
--   amount        the rider's exact share with two decimals, as start_upi_payment returns it
--   note          a fixed short note ('VROAM ride share'), letters and spaces only
-- Errors: not signed in 28000; not the creator, or no such ride VRR10; ride not awaiting
-- settlement VRP02; the creator has no usable UPI ID VRP03.
CREATE FUNCTION public.get_payment_qr(p_ride_id uuid)
RETURNS TABLE (
    fare_share_id uuid,
    rider_name text,
    payee_upi_id text,
    payee_name text,
    amount text,
    note text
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
    v_upi text;
    v_name text;
BEGIN
    IF v_user_id IS NULL THEN
        RAISE EXCEPTION 'Not signed in' USING ERRCODE = '28000';
    END IF;
    SELECT * INTO v_ride FROM public.rides r WHERE r.id = p_ride_id AND r.creator_id = v_user_id;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'Ride not found' USING ERRCODE = 'VRR10';
    END IF;
    IF v_ride.status <> 'awaiting_settlement' THEN
        RAISE EXCEPTION 'This ride isn''t awaiting settlement' USING ERRCODE = 'VRP02';
    END IF;
    SELECT d.upi_id INTO v_upi FROM public.user_private_details d WHERE d.user_id = v_user_id;
    -- Same basic shape check as start_upi_payment (changeset 010): a format check only, never
    -- account or payment verification.
    IF v_upi IS NULL OR v_upi !~ '^[a-zA-Z0-9._-]+@[a-zA-Z0-9.-]+$'
       OR length(split_part(v_upi, '@', 1)) NOT BETWEEN 2 AND 256 THEN
        RAISE EXCEPTION 'You have no usable UPI ID' USING ERRCODE = 'VRP03';
    END IF;
    SELECT pr.display_name INTO v_name FROM public.profiles pr WHERE pr.id = v_user_id;

    RETURN QUERY
    SELECT s.id,
           rp.display_name,
           v_upi,
           v_name,
           to_char(s.amount, 'FM9999999990.00'),
           'VROAM ride share'::text
    FROM public.ride_fares f
    JOIN public.fare_shares s ON s.fare_id = f.id
    JOIN public.ride_members m ON m.id = s.ride_member_id
    JOIN public.profiles rp ON rp.id = m.user_id
    LEFT JOIN public.payments p ON p.fare_share_id = s.id
    WHERE f.ride_id = v_ride.id
      AND m.user_id <> v_ride.creator_id
      AND s.amount > 0
      AND COALESCE(p.status, 'unpaid') IN ('unpaid', 'pending', 'cancelled', 'disputed')
    ORDER BY (s.calculation_input ->> 'position')::integer, s.id;
END;
$$;
REVOKE ALL ON FUNCTION public.get_payment_qr(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_payment_qr(uuid) TO authenticated;
--rollback DROP FUNCTION public.get_payment_qr(uuid);
