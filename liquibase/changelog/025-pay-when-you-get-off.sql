--liquibase formatted sql

-- Pay when you get off (docs/METER_SPLIT_SPEC.md; no Jira key yet).
--
-- On an auto or taxi with a meter, each person pays for the part they travelled, when they get
-- off, to the person who will pay the driver (the collector). The collector starts as the
-- ride's creator and can change; a collector who gets off passes on their own share plus the
-- money they received. Rides booked in Uber or with one fixed fare keep changelogs 009/010.
--
--   086  Tables. Clients have no direct access; every read and write is a function below.
--          meter_rides        one row per ride that may use this flow: whether the creator's app
--                             supports it, when Uber was opened (a hint, never proof of a
--                             booking), the chosen flow, the collector and the final fare
--          meter_stops        the amount payable when someone got on or off
--          meter_stop_people  who got on ('on'), off ('off') or wasn't in yet ('later')
--          meter_dues         what one person owes the collector: share + money passed on
--          meter_shares       everyone's final share, written once at the end of the ride
--          meter_events       append-only history of every stop, due and collector change
--   087  Triggers: allowed status changes, no deletes, append-only history, no total fare on a
--        ride that is using this flow, no completion while anything is open, live signals.
--   088  Internal helpers (never callable by clients).
--   089  Client functions.
--   090  Account deletion: an open meter due blocks deleting, like an open payment.
--
-- Meter fares never go into ride_fares, fare_shares or payments: those always mean "owed to
-- the ride's creator", and released app versions read them that way.
--
-- VROAM holds no money. Only the person owed can confirm receiving it. Amounts are whole
-- paise. Each stretch between two stops is split equally between the people in the auto;
-- leftover paise go one each in joining order, so shares always add up to the fare.
--
-- Error codes:
--   VRX01 this ride isn't using this flow now    VRX02 only the person paying the driver
--   VRX03 the ride changed since it was loaded   VRX04 the amount is invalid or too low
--   VRX05 those people can't get on or off       VRX06 that stop can't be corrected any more
--   VRX07 that person can't pay the driver yet   VRX08 that payment change isn't allowed
--   VRX09 the way of splitting can't change now  VRX10 meter history can't be changed
--   VRP03/VRP04/VRP06 and VRR10 as in changelog 010.

--changeset vroam:086-meter-tables
--comment: Tables for paying when you get off; RLS on and no client privileges.
CREATE TABLE public.meter_rides (
    ride_id uuid PRIMARY KEY REFERENCES public.rides(id) ON DELETE RESTRICT,
    supported boolean NOT NULL DEFAULT false,
    uber_opened_at timestamptz,
    chosen_flow text CHECK (chosen_flow IN ('meter', 'total')),
    collector_id uuid REFERENCES public.profiles(id) ON DELETE RESTRICT,
    proposed_collector_id uuid REFERENCES public.profiles(id) ON DELETE RESTRICT,
    proposal_accepted boolean NOT NULL DEFAULT false,
    last_seq integer CHECK (last_seq >= 0),
    version integer NOT NULL DEFAULT 0,
    fare_paise bigint CHECK (fare_paise BETWEEN 1 AND 9999999999),
    finished_at timestamptz,
    created_at timestamptz NOT NULL DEFAULT now(),
    CHECK ((fare_paise IS NULL) = (finished_at IS NULL)),
    CHECK ((collector_id IS NULL) = (last_seq IS NULL)),
    CHECK (proposed_collector_id IS NOT NULL OR NOT proposal_accepted)
);

CREATE TABLE public.meter_stops (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    ride_id uuid NOT NULL REFERENCES public.meter_rides(ride_id) ON DELETE RESTRICT,
    seq integer NOT NULL CHECK (seq >= 0),
    amount_paise bigint NOT NULL CHECK (amount_paise BETWEEN 0 AND 9999999999),
    estimated boolean NOT NULL DEFAULT false,
    final boolean NOT NULL DEFAULT false,
    handover boolean NOT NULL DEFAULT false,
    recorded_by uuid NOT NULL REFERENCES public.profiles(id) ON DELETE RESTRICT,
    client_id uuid,
    replaced_at timestamptz,
    created_at timestamptz NOT NULL DEFAULT now(),
    UNIQUE (ride_id, client_id)
);
CREATE UNIQUE INDEX meter_stops_current_seq_idx ON public.meter_stops (ride_id, seq) WHERE replaced_at IS NULL;

CREATE TABLE public.meter_stop_people (
    stop_id uuid NOT NULL REFERENCES public.meter_stops(id) ON DELETE RESTRICT,
    ride_member_id uuid NOT NULL REFERENCES public.ride_members(id) ON DELETE RESTRICT,
    change text NOT NULL CHECK (change IN ('on', 'off', 'later')),
    PRIMARY KEY (stop_id, ride_member_id)
);

CREATE TABLE public.meter_dues (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    ride_id uuid NOT NULL REFERENCES public.meter_rides(ride_id) ON DELETE RESTRICT,
    stop_id uuid NOT NULL REFERENCES public.meter_stops(id) ON DELETE RESTRICT,
    kind text NOT NULL CHECK (kind IN ('exit', 'pass_on')),
    from_user_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE RESTRICT,
    to_user_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE RESTRICT,
    share_paise bigint NOT NULL CHECK (share_paise >= 0),
    passed_on_paise bigint NOT NULL CHECK (passed_on_paise >= 0),
    status text NOT NULL DEFAULT 'unpaid'
        CHECK (status IN ('unpaid', 'payer_reported', 'confirmed', 'disputed', 'replaced')),
    method text CHECK (method IN ('upi', 'cash')),
    reported_at timestamptz,
    confirmed_at timestamptz,
    replaced_by uuid REFERENCES public.meter_dues(id) ON DELETE RESTRICT,
    created_at timestamptz NOT NULL DEFAULT now(),
    CHECK (from_user_id <> to_user_id),
    CHECK (share_paise + passed_on_paise > 0),
    CHECK ((status = 'confirmed') = (confirmed_at IS NOT NULL)),
    CHECK (status <> 'payer_reported' OR (reported_at IS NOT NULL AND method IS NOT NULL))
);
CREATE INDEX meter_dues_ride_idx ON public.meter_dues (ride_id, status);
CREATE INDEX meter_dues_from_idx ON public.meter_dues (from_user_id, status);
CREATE INDEX meter_dues_to_idx ON public.meter_dues (to_user_id, status);

CREATE TABLE public.meter_shares (
    ride_id uuid NOT NULL REFERENCES public.meter_rides(ride_id) ON DELETE RESTRICT,
    ride_member_id uuid NOT NULL REFERENCES public.ride_members(id) ON DELETE RESTRICT,
    amount_paise bigint NOT NULL CHECK (amount_paise >= 0),
    calculation_version text NOT NULL,
    calculation_input jsonb NOT NULL,
    created_at timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (ride_id, ride_member_id)
);

CREATE TABLE public.meter_events (
    id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    ride_id uuid NOT NULL REFERENCES public.meter_rides(ride_id) ON DELETE RESTRICT,
    actor_id uuid REFERENCES public.profiles(id) ON DELETE RESTRICT,
    type text NOT NULL,
    stop_id uuid REFERENCES public.meter_stops(id) ON DELETE RESTRICT,
    due_id uuid REFERENCES public.meter_dues(id) ON DELETE RESTRICT,
    details jsonb NOT NULL DEFAULT '{}'::jsonb,
    created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX meter_events_ride_idx ON public.meter_events (ride_id, id);

ALTER TABLE public.meter_rides ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.meter_stops ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.meter_stop_people ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.meter_dues ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.meter_shares ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.meter_events ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.meter_rides, public.meter_stops, public.meter_stop_people, public.meter_dues, public.meter_shares, public.meter_events FROM PUBLIC, anon, authenticated;
--rollback DROP TABLE public.meter_events;
--rollback DROP TABLE public.meter_shares;
--rollback DROP TABLE public.meter_dues;
--rollback DROP TABLE public.meter_stop_people;
--rollback DROP TABLE public.meter_stops;
--rollback DROP TABLE public.meter_rides;

--changeset vroam:087-meter-integrity splitStatements:false rollbackSplitStatements:false
--comment: Allowed due status changes, no deletes, append-only history, guards on the ride's fare and status, and live signals.
CREATE FUNCTION public.meter_refuse_change()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
    RAISE EXCEPTION 'Meter history on % can''t be changed or deleted', TG_TABLE_NAME
        USING ERRCODE = 'VRX10';
END;
$$;

CREATE FUNCTION public.meter_check_due()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
    IF TG_OP = 'INSERT' THEN
        IF NEW.status <> 'unpaid' OR NEW.replaced_by IS NOT NULL THEN
            RAISE EXCEPTION 'A new amount starts unpaid' USING ERRCODE = 'VRX08';
        END IF;
        RETURN NEW;
    END IF;
    IF ROW (NEW.id, NEW.ride_id, NEW.stop_id, NEW.kind, NEW.from_user_id, NEW.to_user_id,
            NEW.share_paise, NEW.passed_on_paise, NEW.created_at)
       IS DISTINCT FROM
       ROW (OLD.id, OLD.ride_id, OLD.stop_id, OLD.kind, OLD.from_user_id, OLD.to_user_id,
            OLD.share_paise, OLD.passed_on_paise, OLD.created_at) THEN
        RAISE EXCEPTION 'The people and amount of a payment can''t change' USING ERRCODE = 'VRX10';
    END IF;
    IF NOT (CASE OLD.status
                WHEN 'unpaid' THEN NEW.status IN ('unpaid', 'payer_reported', 'confirmed', 'replaced')
                WHEN 'payer_reported' THEN NEW.status IN ('payer_reported', 'unpaid', 'confirmed', 'disputed', 'replaced')
                WHEN 'disputed' THEN NEW.status IN ('payer_reported', 'confirmed', 'replaced')
                WHEN 'replaced' THEN NEW.status = 'replaced' AND OLD.replaced_by IS NULL
                ELSE false END) THEN
        RAISE EXCEPTION 'A payment can''t go from % to %', OLD.status, NEW.status USING ERRCODE = 'VRX08';
    END IF;
    RETURN NEW;
END;
$$;

CREATE FUNCTION public.meter_check_stop()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
    -- The only change a stop allows is being replaced, once.
    IF OLD.replaced_at IS NOT NULL OR NEW.replaced_at IS NULL
       OR to_jsonb(NEW) - 'replaced_at' IS DISTINCT FROM to_jsonb(OLD) - 'replaced_at' THEN
        RAISE EXCEPTION 'A recorded stop can''t be changed' USING ERRCODE = 'VRX10';
    END IF;
    RETURN NEW;
END;
$$;

CREATE FUNCTION public.meter_check_stop_person()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
    -- Only "in the auto" and "not in yet" can be swapped, and only on the start (stop 0).
    IF NEW.stop_id <> OLD.stop_id OR NEW.ride_member_id <> OLD.ride_member_id
       OR NEW.change NOT IN ('on', 'later') OR OLD.change NOT IN ('on', 'later')
       OR NOT EXISTS (SELECT 1 FROM public.meter_stops s
                      JOIN public.meter_rides mr ON mr.ride_id = s.ride_id
                      WHERE s.id = NEW.stop_id AND s.seq = 0 AND mr.last_seq = 0) THEN
        RAISE EXCEPTION 'A recorded stop can''t be changed' USING ERRCODE = 'VRX10';
    END IF;
    RETURN NEW;
END;
$$;

CREATE TRIGGER meter_dues_check BEFORE INSERT OR UPDATE ON public.meter_dues
FOR EACH ROW EXECUTE FUNCTION public.meter_check_due();
CREATE TRIGGER meter_dues_keep BEFORE DELETE ON public.meter_dues
FOR EACH ROW EXECUTE FUNCTION public.meter_refuse_change();
CREATE TRIGGER meter_dues_no_truncate BEFORE TRUNCATE ON public.meter_dues
FOR EACH STATEMENT EXECUTE FUNCTION public.meter_refuse_change();
CREATE TRIGGER meter_stops_check BEFORE UPDATE ON public.meter_stops
FOR EACH ROW EXECUTE FUNCTION public.meter_check_stop();
CREATE TRIGGER meter_stops_keep BEFORE DELETE ON public.meter_stops
FOR EACH ROW EXECUTE FUNCTION public.meter_refuse_change();
CREATE TRIGGER meter_stop_people_check BEFORE UPDATE ON public.meter_stop_people
FOR EACH ROW EXECUTE FUNCTION public.meter_check_stop_person();
CREATE TRIGGER meter_stop_people_keep BEFORE DELETE ON public.meter_stop_people
FOR EACH ROW EXECUTE FUNCTION public.meter_refuse_change();
CREATE TRIGGER meter_shares_keep BEFORE UPDATE OR DELETE ON public.meter_shares
FOR EACH ROW EXECUTE FUNCTION public.meter_refuse_change();
CREATE TRIGGER meter_shares_no_truncate BEFORE TRUNCATE ON public.meter_shares
FOR EACH STATEMENT EXECUTE FUNCTION public.meter_refuse_change();
CREATE TRIGGER meter_events_keep BEFORE UPDATE OR DELETE ON public.meter_events
FOR EACH ROW EXECUTE FUNCTION public.meter_refuse_change();
CREATE TRIGGER meter_events_no_truncate BEFORE TRUNCATE ON public.meter_events
FOR EACH STATEMENT EXECUTE FUNCTION public.meter_refuse_change();

CREATE FUNCTION public.meter_record_due_event()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
    IF TG_OP = 'UPDATE' AND NEW.status = OLD.status AND NEW.method IS NOT DISTINCT FROM OLD.method THEN
        RETURN NULL;
    END IF;
    INSERT INTO public.meter_events (ride_id, actor_id, type, stop_id, due_id, details)
    VALUES (NEW.ride_id, auth.uid(), 'due', NEW.stop_id, NEW.id, jsonb_build_object(
        'from', CASE WHEN TG_OP = 'UPDATE' THEN OLD.status END, 'to', NEW.status, 'method', NEW.method));
    RETURN NULL;
END;
$$;
CREATE TRIGGER meter_dues_history AFTER INSERT OR UPDATE ON public.meter_dues
FOR EACH ROW EXECUTE FUNCTION public.meter_record_due_event();

-- One total fare can't be entered once someone has got on or off in this flow. Older app
-- versions reach this through finalize_ride_fare and say the fare can't be entered now.
CREATE FUNCTION public.meter_guard_total_fare()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
    IF EXISTS (SELECT 1 FROM public.meter_rides mr WHERE mr.ride_id = NEW.ride_id AND mr.last_seq >= 1) THEN
        RAISE EXCEPTION 'This ride is being paid for as people get off' USING ERRCODE = 'VRF02';
    END IF;
    RETURN NEW;
END;
$$;
CREATE TRIGGER meter_total_guard BEFORE INSERT ON public.ride_fares
FOR EACH ROW EXECUTE FUNCTION public.meter_guard_total_fare();

-- A ride in this flow can't be settled before its final amount, or completed while anyone
-- still owes anything. complete_ride (changelog 010) sees no fare shares, so it needs this.
CREATE FUNCTION public.meter_guard_ride_status()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_meter public.meter_rides%ROWTYPE;
BEGIN
    SELECT * INTO v_meter FROM public.meter_rides mr WHERE mr.ride_id = NEW.id AND mr.last_seq >= 1;
    IF NOT FOUND THEN
        RETURN NEW;
    END IF;
    IF v_meter.finished_at IS NULL
       OR (NEW.status = 'completed' AND EXISTS (
               SELECT 1 FROM public.meter_dues d
               WHERE d.ride_id = NEW.id AND d.status IN ('unpaid', 'payer_reported', 'disputed'))) THEN
        RAISE EXCEPTION 'Every payment must be confirmed before the ride can end' USING ERRCODE = 'VRP06';
    END IF;
    RETURN NEW;
END;
$$;
CREATE TRIGGER rides_meter_guard BEFORE UPDATE OF status ON public.rides
FOR EACH ROW WHEN (NEW.status IN ('awaiting_settlement', 'completed') AND OLD.status IS DISTINCT FROM NEW.status)
EXECUTE FUNCTION public.meter_guard_ride_status();

-- Id-only 'ride' signal, as for payments (changeset 081).
CREATE FUNCTION public.meter_signal_change()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
    PERFORM public.live_ride_changed(NEW.ride_id, false);
    RETURN NULL;
END;
$$;
CREATE TRIGGER meter_rides_signal AFTER INSERT OR UPDATE ON public.meter_rides
FOR EACH ROW EXECUTE FUNCTION public.meter_signal_change();
CREATE TRIGGER meter_dues_signal AFTER INSERT OR UPDATE ON public.meter_dues
FOR EACH ROW EXECUTE FUNCTION public.meter_signal_change();

REVOKE ALL ON FUNCTION public.meter_refuse_change() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.meter_check_due() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.meter_check_stop() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.meter_check_stop_person() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.meter_record_due_event() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.meter_guard_total_fare() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.meter_guard_ride_status() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.meter_signal_change() FROM PUBLIC, anon, authenticated;
--rollback DROP TRIGGER meter_dues_signal ON public.meter_dues;
--rollback DROP TRIGGER meter_rides_signal ON public.meter_rides;
--rollback DROP FUNCTION public.meter_signal_change();
--rollback DROP TRIGGER rides_meter_guard ON public.rides;
--rollback DROP FUNCTION public.meter_guard_ride_status();
--rollback DROP TRIGGER meter_total_guard ON public.ride_fares;
--rollback DROP FUNCTION public.meter_guard_total_fare();
--rollback DROP TRIGGER meter_dues_history ON public.meter_dues;
--rollback DROP FUNCTION public.meter_record_due_event();
--rollback DROP TRIGGER meter_events_no_truncate ON public.meter_events;
--rollback DROP TRIGGER meter_events_keep ON public.meter_events;
--rollback DROP TRIGGER meter_shares_no_truncate ON public.meter_shares;
--rollback DROP TRIGGER meter_shares_keep ON public.meter_shares;
--rollback DROP TRIGGER meter_stop_people_keep ON public.meter_stop_people;
--rollback DROP TRIGGER meter_stop_people_check ON public.meter_stop_people;
--rollback DROP TRIGGER meter_stops_keep ON public.meter_stops;
--rollback DROP TRIGGER meter_stops_check ON public.meter_stops;
--rollback DROP TRIGGER meter_dues_no_truncate ON public.meter_dues;
--rollback DROP TRIGGER meter_dues_keep ON public.meter_dues;
--rollback DROP TRIGGER meter_dues_check ON public.meter_dues;
--rollback DROP FUNCTION public.meter_check_stop_person();
--rollback DROP FUNCTION public.meter_check_stop();
--rollback DROP FUNCTION public.meter_check_due();
--rollback DROP FUNCTION public.meter_refuse_change();

--changeset vroam:088-meter-helpers splitStatements:false rollbackSplitStatements:false
--comment: Internal helpers: flow, people in the auto, shares, dues, collector changes and completion. Not callable by clients.

-- 'meter' or 'total' for a ride. Once someone has got on or off it stays 'meter'; once a total
-- fare is entered it stays 'total'. Before that the creator's choice wins, then Uber.
CREATE FUNCTION public.meter_flow(p_ride_id uuid)
RETURNS text
LANGUAGE sql
STABLE
SET search_path = ''
AS $$
    SELECT COALESCE((
        SELECT CASE
            WHEN mr.last_seq >= 1 THEN 'meter'
            WHEN NOT mr.supported OR EXISTS (SELECT 1 FROM public.ride_fares f WHERE f.ride_id = mr.ride_id) THEN 'total'
            WHEN mr.chosen_flow IS NOT NULL THEN mr.chosen_flow
            WHEN mr.uber_opened_at IS NOT NULL THEN 'total'
            ELSE 'meter' END
        FROM public.meter_rides mr WHERE mr.ride_id = p_ride_id), 'total');
$$;

-- Each travelling member's latest state: 'on', 'off' or 'later'.
CREATE FUNCTION public.meter_people(p_ride_id uuid)
RETURNS TABLE (ride_member_id uuid, user_id uuid, place bigint, state text)
LANGUAGE sql
STABLE
SET search_path = ''
AS $$
    SELECT m.id, m.user_id, row_number() OVER (ORDER BY m.joined_at, m.id),
           COALESCE((SELECT sp.change FROM public.meter_stop_people sp
                     JOIN public.meter_stops s ON s.id = sp.stop_id
                     WHERE sp.ride_member_id = m.id AND s.ride_id = p_ride_id AND s.replaced_at IS NULL
                     ORDER BY s.seq DESC LIMIT 1), 'on')
    FROM public.ride_members m
    WHERE m.ride_id = p_ride_id AND m.status = 'active';
$$;

-- Every stretch between two stops, split equally between the people in the auto. The floor
-- goes to each, and leftover paise one each in joining order.
CREATE FUNCTION public.meter_stretches(p_ride_id uuid)
RETURNS TABLE (ride_member_id uuid, seq integer, added_paise bigint, people bigint, amount_paise bigint)
LANGUAGE sql
STABLE
SET search_path = ''
AS $$
    WITH stops AS (
        SELECT s.id, s.seq, s.amount_paise,
               s.amount_paise - lag(s.amount_paise) OVER (ORDER BY s.seq) AS added
        FROM public.meter_stops s WHERE s.ride_id = p_ride_id AND s.replaced_at IS NULL
    ), aboard AS (
        SELECT t.seq, t.added, m.id AS member_id,
               row_number() OVER (PARTITION BY t.seq ORDER BY m.joined_at, m.id) AS n,
               count(*) OVER (PARTITION BY t.seq) AS c
        FROM stops t
        JOIN public.ride_members m ON m.ride_id = p_ride_id AND m.status = 'active'
        WHERE t.seq >= 1
          AND (SELECT sp.change FROM public.meter_stop_people sp
               JOIN stops b ON b.id = sp.stop_id
               WHERE sp.ride_member_id = m.id AND b.seq < t.seq
               ORDER BY b.seq DESC LIMIT 1) = 'on'
    )
    SELECT a.member_id, a.seq, a.added, a.c,
           a.added / a.c + CASE WHEN a.n <= a.added % a.c THEN 1 ELSE 0 END
    FROM aboard a;
$$;

CREATE FUNCTION public.meter_share(p_ride_id uuid, p_member_id uuid)
RETURNS bigint
LANGUAGE sql
STABLE
SET search_path = ''
AS $$
    SELECT COALESCE(sum(x.amount_paise), 0)::bigint FROM public.meter_stretches(p_ride_id) x
    WHERE x.ride_member_id = p_member_id;
$$;

-- Other people's money a person is holding: received, minus what they already have to pass on.
CREATE FUNCTION public.meter_held(p_ride_id uuid, p_user_id uuid)
RETURNS bigint
LANGUAGE sql
STABLE
SET search_path = ''
AS $$
    SELECT (COALESCE((SELECT sum(d.share_paise + d.passed_on_paise) FROM public.meter_dues d
                      WHERE d.ride_id = p_ride_id AND d.to_user_id = p_user_id AND d.status = 'confirmed'), 0)
          - COALESCE((SELECT sum(d.passed_on_paise) FROM public.meter_dues d
                      WHERE d.ride_id = p_ride_id AND d.from_user_id = p_user_id AND d.status <> 'replaced'), 0))::bigint;
$$;

CREATE FUNCTION public.meter_notify(p_user_id uuid, p_ride_id uuid, p_type text, p_title text, p_message text)
RETURNS void
LANGUAGE sql
SET search_path = ''
AS $$
    INSERT INTO public.notifications (user_id, type, title, message, entity_type, entity_id)
    SELECT p_user_id, p_type, p_title, p_message, 'ride', p_ride_id
    WHERE p_user_id IS DISTINCT FROM auth.uid();
$$;

CREATE FUNCTION public.meter_name(p_user_id uuid)
RETURNS text
LANGUAGE sql
STABLE
SET search_path = ''
AS $$
    SELECT p.display_name FROM public.profiles p WHERE p.id = p_user_id;
$$;

-- Locks a ride the caller travels on and returns it; VRR10 for anyone else.
CREATE FUNCTION public.meter_lock_ride(p_ride_id uuid)
RETURNS public.rides
LANGUAGE plpgsql
SET search_path = ''
AS $$
DECLARE
    v_ride public.rides%ROWTYPE;
BEGIN
    IF auth.uid() IS NULL THEN
        RAISE EXCEPTION 'Not signed in' USING ERRCODE = '28000';
    END IF;
    SELECT * INTO v_ride FROM public.rides r WHERE r.id = p_ride_id FOR UPDATE;
    IF NOT FOUND OR NOT EXISTS (
        SELECT 1 FROM public.ride_members m
        WHERE m.ride_id = p_ride_id AND m.user_id = auth.uid() AND m.status = 'active') THEN
        RAISE EXCEPTION 'Ride not found' USING ERRCODE = 'VRR10';
    END IF;
    RETURN v_ride;
END;
$$;

-- Locks the ride for a change while it is under way in this flow. The first change writes the
-- start: amount 0, everyone accepted in the auto, the creator paying the driver.
CREATE FUNCTION public.meter_open(p_ride_id uuid)
RETURNS public.meter_rides
LANGUAGE plpgsql
SET search_path = ''
AS $$
DECLARE
    v_ride public.rides%ROWTYPE;
    v_meter public.meter_rides%ROWTYPE;
    v_stop_id uuid;
BEGIN
    v_ride := public.meter_lock_ride(p_ride_id);
    IF v_ride.status <> 'in_progress' OR public.meter_flow(p_ride_id) <> 'meter' THEN
        RAISE EXCEPTION 'This ride isn''t being paid for as people get off' USING ERRCODE = 'VRX01';
    END IF;
    SELECT * INTO v_meter FROM public.meter_rides mr WHERE mr.ride_id = p_ride_id;
    IF v_meter.last_seq IS NULL THEN
        INSERT INTO public.meter_stops (ride_id, seq, amount_paise, recorded_by)
        VALUES (p_ride_id, 0, 0, auth.uid()) RETURNING id INTO v_stop_id;
        INSERT INTO public.meter_stop_people (stop_id, ride_member_id, change)
        SELECT v_stop_id, m.id, 'on' FROM public.ride_members m
        WHERE m.ride_id = p_ride_id AND m.status = 'active';
        UPDATE public.meter_rides mr SET last_seq = 0, collector_id = v_ride.creator_id
        WHERE mr.ride_id = p_ride_id RETURNING * INTO v_meter;
    END IF;
    RETURN v_meter;
END;
$$;

CREATE FUNCTION public.meter_require_version(p_meter public.meter_rides, p_version integer)
RETURNS void
LANGUAGE plpgsql
IMMUTABLE
SET search_path = ''
AS $$
BEGIN
    IF p_version IS DISTINCT FROM p_meter.version THEN
        RAISE EXCEPTION 'The ride changed since it was loaded' USING ERRCODE = 'VRX03';
    END IF;
END;
$$;

-- Adds a stop after the latest one and returns its id.
CREATE FUNCTION public.meter_add_stop(
    p_meter public.meter_rides, p_client_id uuid, p_amount_paise bigint, p_off uuid[], p_on uuid[],
    p_estimated boolean, p_final boolean, p_handover boolean
)
RETURNS uuid
LANGUAGE plpgsql
SET search_path = ''
AS $$
DECLARE
    v_off uuid[] := COALESCE(p_off, '{}');
    v_on uuid[] := COALESCE(p_on, '{}');
    v_last bigint;
    v_stop_id uuid;
BEGIN
    IF p_client_id IS NULL THEN
        RAISE EXCEPTION 'A request key is required' USING ERRCODE = '22023';
    END IF;
    SELECT s.amount_paise INTO v_last FROM public.meter_stops s
    WHERE s.ride_id = p_meter.ride_id AND s.seq = p_meter.last_seq AND s.replaced_at IS NULL;
    IF p_amount_paise IS NULL OR p_amount_paise < v_last OR p_amount_paise < 1 OR p_amount_paise > 9999999999 THEN
        RAISE EXCEPTION 'The amount can''t be lower than the last one' USING ERRCODE = 'VRX04';
    END IF;
    -- Everyone named once, those getting off in the auto, those getting on not in yet.
    IF cardinality(v_off) + cardinality(v_on) = 0
       OR (SELECT count(*) <> count(DISTINCT x) OR count(x) <> count(*) FROM unnest(v_off || v_on) x)
       OR EXISTS (SELECT 1 FROM unnest(v_off) x
                  WHERE x NOT IN (SELECT p.ride_member_id FROM public.meter_people(p_meter.ride_id) p WHERE p.state = 'on'))
       OR EXISTS (SELECT 1 FROM unnest(v_on) x
                  WHERE x NOT IN (SELECT p.ride_member_id FROM public.meter_people(p_meter.ride_id) p WHERE p.state = 'later')) THEN
        RAISE EXCEPTION 'Those people can''t get on or off now' USING ERRCODE = 'VRX05';
    END IF;
    INSERT INTO public.meter_stops (ride_id, seq, amount_paise, estimated, final, handover, recorded_by, client_id)
    VALUES (p_meter.ride_id, p_meter.last_seq + 1, p_amount_paise, COALESCE(p_estimated, false), p_final, p_handover, auth.uid(), p_client_id)
    RETURNING id INTO v_stop_id;
    INSERT INTO public.meter_stop_people (stop_id, ride_member_id, change)
    SELECT v_stop_id, x, 'off' FROM unnest(v_off) x
    UNION ALL SELECT v_stop_id, x, 'on' FROM unnest(v_on) x;
    UPDATE public.meter_rides mr SET last_seq = mr.last_seq + 1, version = mr.version + 1
    WHERE mr.ride_id = p_meter.ride_id;
    INSERT INTO public.meter_events (ride_id, actor_id, type, stop_id, details)
    VALUES (p_meter.ride_id, auth.uid(), 'stop', v_stop_id, jsonb_build_object(
        'amount_paise', p_amount_paise, 'off', to_jsonb(v_off), 'on', to_jsonb(v_on),
        'estimated', COALESCE(p_estimated, false), 'final', p_final));
    RETURN v_stop_id;
END;
$$;

-- One amount to pay. Nothing is created for ₹0 or from a person to themselves.
CREATE FUNCTION public.meter_add_due(
    p_ride_id uuid, p_stop_id uuid, p_kind text, p_from uuid, p_to uuid, p_share bigint, p_passed_on bigint
)
RETURNS uuid
LANGUAGE plpgsql
SET search_path = ''
AS $$
DECLARE
    v_id uuid;
BEGIN
    IF p_from = p_to OR p_share + p_passed_on = 0 THEN
        RETURN NULL;
    END IF;
    INSERT INTO public.meter_dues (ride_id, stop_id, kind, from_user_id, to_user_id, share_paise, passed_on_paise)
    VALUES (p_ride_id, p_stop_id, p_kind, p_from, p_to, p_share, p_passed_on)
    RETURNING id INTO v_id;
    PERFORM public.meter_notify(p_from, p_ride_id, 'meter_due', 'Amount due',
        'Pay ' || public.meter_name(p_to) || ' ' || public.format_inr_paise(p_share + p_passed_on)
            || CASE WHEN p_passed_on = 0 THEN ' for your part of the ride.'
                    WHEN p_share = 0 THEN ', the money you received for them.'
                    ELSE ': your part of the ride and the money you received.' END);
    RETURN v_id;
END;
$$;

-- Moves one open due to the current collector. Owed by the collector, it simply ends.
CREATE FUNCTION public.meter_move_due(p_due_id uuid, p_to uuid)
RETURNS void
LANGUAGE plpgsql
SET search_path = ''
AS $$
DECLARE
    v_due public.meter_dues%ROWTYPE;
    v_new uuid;
BEGIN
    UPDATE public.meter_dues d SET status = 'replaced' WHERE d.id = p_due_id RETURNING * INTO v_due;
    v_new := public.meter_add_due(v_due.ride_id, v_due.stop_id, v_due.kind, v_due.from_user_id, p_to,
                                  v_due.share_paise, v_due.passed_on_paise);
    IF v_new IS NOT NULL THEN
        UPDATE public.meter_dues d SET replaced_by = v_new WHERE d.id = p_due_id;
    END IF;
END;
$$;

-- Makes someone the collector: unpaid and disputed dues follow the role, while reported ones
-- stay with the old collector, who may already have that money and must answer.
CREATE FUNCTION public.meter_set_collector(p_ride_id uuid, p_new uuid)
RETURNS void
LANGUAGE plpgsql
SET search_path = ''
AS $$
DECLARE
    v_old uuid;
    v_due_id uuid;
BEGIN
    SELECT mr.collector_id INTO v_old FROM public.meter_rides mr WHERE mr.ride_id = p_ride_id;
    UPDATE public.meter_rides mr
    SET collector_id = p_new, proposed_collector_id = NULL, proposal_accepted = false, version = mr.version + 1
    WHERE mr.ride_id = p_ride_id;
    FOR v_due_id IN
        SELECT d.id FROM public.meter_dues d
        WHERE d.ride_id = p_ride_id AND d.to_user_id = v_old AND d.status IN ('unpaid', 'disputed')
        ORDER BY d.created_at, d.id
    LOOP
        PERFORM public.meter_move_due(v_due_id, p_new);
    END LOOP;
    INSERT INTO public.meter_events (ride_id, actor_id, type, details)
    VALUES (p_ride_id, auth.uid(), 'collector', jsonb_build_object('from', v_old, 'to', p_new));
    PERFORM public.meter_notify(p_new, p_ride_id, 'meter_collector', 'You’re paying the driver',
        'Riders pay you as they get off. Enter the final amount when the ride ends.');
END;
$$;

-- Everything after the collector gets off at a stop: everyone else's dues, the role, and one
-- amount from the old collector with their share and the money they received.
CREATE FUNCTION public.meter_pass_on(p_ride_id uuid, p_stop_id uuid, p_old uuid, p_new uuid)
RETURNS void
LANGUAGE plpgsql
SET search_path = ''
AS $$
DECLARE
    v_member_id uuid;
    v_held bigint;
BEGIN
    SELECT m.id INTO v_member_id FROM public.ride_members m
    WHERE m.ride_id = p_ride_id AND m.user_id = p_old AND m.status = 'active';
    PERFORM public.meter_set_collector(p_ride_id, p_new);
    v_held := GREATEST(public.meter_held(p_ride_id, p_old), 0);
    PERFORM public.meter_add_due(p_ride_id, p_stop_id, 'exit', p_old, p_new,
                                 public.meter_share(p_ride_id, v_member_id), v_held);
    PERFORM public.meter_exit_dues(p_ride_id, p_stop_id, p_old);
END;
$$;

-- A due to the collector for everyone who got off at a stop, except p_skip.
CREATE FUNCTION public.meter_exit_dues(p_ride_id uuid, p_stop_id uuid, p_skip uuid)
RETURNS void
LANGUAGE plpgsql
SET search_path = ''
AS $$
DECLARE
    v_collector uuid;
    v_person record;
    v_due_id uuid;
BEGIN
    SELECT mr.collector_id INTO v_collector FROM public.meter_rides mr WHERE mr.ride_id = p_ride_id;
    FOR v_person IN
        SELECT m.id, m.user_id FROM public.meter_stop_people sp
        JOIN public.ride_members m ON m.id = sp.ride_member_id
        WHERE sp.stop_id = p_stop_id AND sp.change = 'off'
          AND m.user_id <> v_collector AND m.user_id IS DISTINCT FROM p_skip
        ORDER BY m.joined_at, m.id
    LOOP
        v_due_id := public.meter_add_due(p_ride_id, p_stop_id, 'exit', v_person.user_id, v_collector,
                                         public.meter_share(p_ride_id, v_person.id), 0);
        IF v_due_id IS NOT NULL THEN
            PERFORM public.meter_notify(v_collector, p_ride_id, 'meter_got_off',
                public.meter_name(v_person.user_id) || ' got off',
                'They owe you ' || public.format_inr_paise(
                    (SELECT d.share_paise + d.passed_on_paise FROM public.meter_dues d WHERE d.id = v_due_id))
                || '. Show your QR, or tap Received once you have it.');
        END IF;
    END LOOP;
END;
$$;

-- Completes a finished ride once nothing is open. True if it did.
CREATE FUNCTION public.meter_complete_if_settled(p_ride_id uuid)
RETURNS boolean
LANGUAGE plpgsql
SET search_path = ''
AS $$
DECLARE
    v_destination text;
BEGIN
    IF EXISTS (SELECT 1 FROM public.meter_dues d
               WHERE d.ride_id = p_ride_id AND d.status IN ('unpaid', 'payer_reported', 'disputed')) THEN
        RETURN false;
    END IF;
    UPDATE public.rides r SET status = 'completed', completed_at = now()
    WHERE r.id = p_ride_id AND r.status = 'awaiting_settlement'
    RETURNING r.destination INTO v_destination;
    IF NOT FOUND THEN
        RETURN false;
    END IF;
    PERFORM public.meter_notify(m.user_id, p_ride_id, 'ride_completed', 'Ride completed',
        'The ride to ' || v_destination || ' has ended. Every payment is settled.')
    FROM public.ride_members m WHERE m.ride_id = p_ride_id AND m.status = 'active';
    RETURN true;
END;
$$;

-- Locks a due's ride, then the due. p_side is the caller's side: 'from' or 'to'.
CREATE FUNCTION public.meter_lock_due(p_due_id uuid, p_side text)
RETURNS public.meter_dues
LANGUAGE plpgsql
SET search_path = ''
AS $$
DECLARE
    v_due public.meter_dues%ROWTYPE;
    v_status text;
BEGIN
    IF auth.uid() IS NULL THEN
        RAISE EXCEPTION 'Not signed in' USING ERRCODE = '28000';
    END IF;
    SELECT r.status INTO v_status FROM public.rides r
    WHERE r.id = (SELECT d.ride_id FROM public.meter_dues d WHERE d.id = p_due_id
                  AND auth.uid() = CASE p_side WHEN 'from' THEN d.from_user_id ELSE d.to_user_id END)
    FOR UPDATE;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'Payment not found' USING ERRCODE = 'VRR10';
    END IF;
    SELECT * INTO v_due FROM public.meter_dues d WHERE d.id = p_due_id FOR UPDATE;
    RETURN v_due;
END;
$$;

CREATE FUNCTION public.meter_upi_of(p_user_id uuid)
RETURNS text
LANGUAGE sql
STABLE
SET search_path = ''
AS $$
    -- The same basic shape check as start_upi_payment: format only, never verification.
    SELECT d.upi_id FROM public.user_private_details d
    WHERE d.user_id = p_user_id AND d.upi_id ~ '^[a-zA-Z0-9._-]+@[a-zA-Z0-9.-]+$'
      AND length(split_part(d.upi_id, '@', 1)) BETWEEN 2 AND 256;
$$;

DO $$
DECLARE
    v_function regprocedure;
BEGIN
    FOR v_function IN
        SELECT p.oid::regprocedure FROM pg_proc p
        WHERE p.pronamespace = 'public'::regnamespace AND p.proname = ANY (ARRAY[
            'meter_flow', 'meter_people', 'meter_stretches', 'meter_share', 'meter_held', 'meter_notify',
            'meter_name', 'meter_lock_ride', 'meter_open', 'meter_require_version', 'meter_add_stop',
            'meter_add_due', 'meter_move_due', 'meter_set_collector', 'meter_pass_on', 'meter_exit_dues',
            'meter_complete_if_settled', 'meter_lock_due', 'meter_upi_of'])
    LOOP
        EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC, anon, authenticated', v_function);
    END LOOP;
END;
$$;
--rollback DROP FUNCTION public.meter_upi_of(uuid);
--rollback DROP FUNCTION public.meter_lock_due(uuid, text);
--rollback DROP FUNCTION public.meter_complete_if_settled(uuid);
--rollback DROP FUNCTION public.meter_exit_dues(uuid, uuid, uuid);
--rollback DROP FUNCTION public.meter_pass_on(uuid, uuid, uuid, uuid);
--rollback DROP FUNCTION public.meter_set_collector(uuid, uuid);
--rollback DROP FUNCTION public.meter_move_due(uuid, uuid);
--rollback DROP FUNCTION public.meter_add_due(uuid, uuid, text, uuid, uuid, bigint, bigint);
--rollback DROP FUNCTION public.meter_add_stop(public.meter_rides, uuid, bigint, uuid[], uuid[], boolean, boolean, boolean);
--rollback DROP FUNCTION public.meter_require_version(public.meter_rides, integer);
--rollback DROP FUNCTION public.meter_open(uuid);
--rollback DROP FUNCTION public.meter_lock_ride(uuid);
--rollback DROP FUNCTION public.meter_name(uuid);
--rollback DROP FUNCTION public.meter_notify(uuid, uuid, text, text, text);
--rollback DROP FUNCTION public.meter_held(uuid, uuid);
--rollback DROP FUNCTION public.meter_share(uuid, uuid);
--rollback DROP FUNCTION public.meter_stretches(uuid);
--rollback DROP FUNCTION public.meter_people(uuid);
--rollback DROP FUNCTION public.meter_flow(uuid);

--changeset vroam:089-meter-client-functions splitStatements:false rollbackSplitStatements:false
--comment: Everything the app calls: start, Uber hint, switching, stops, corrections, collector, finish, payments and reads.

-- start_ride from an app version that has this flow. One tap, same result.
CREATE FUNCTION public.start_ride_with_meter(p_ride_id uuid)
RETURNS text
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_before text;
    v_result text;
BEGIN
    SELECT r.status INTO v_before FROM public.rides r
    WHERE r.id = p_ride_id AND r.creator_id = auth.uid() FOR UPDATE;
    v_result := public.start_ride(p_ride_id);
    IF v_before IN ('open', 'locked') THEN
        INSERT INTO public.meter_rides AS mr (ride_id, supported) VALUES (p_ride_id, true)
        ON CONFLICT (ride_id) DO UPDATE SET supported = true;
    END IF;
    RETURN v_result;
END;
$$;

-- The creator tapped Open in Uber. Only a time is kept, and it proves no booking.
CREATE FUNCTION public.note_uber_opened(p_ride_id uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
    IF auth.uid() IS NULL THEN
        RAISE EXCEPTION 'Not signed in' USING ERRCODE = '28000';
    END IF;
    PERFORM 1 FROM public.rides r WHERE r.id = p_ride_id AND r.creator_id = auth.uid()
        AND r.status IN ('open', 'locked', 'in_progress') FOR UPDATE;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'Ride not found' USING ERRCODE = 'VRR10';
    END IF;
    INSERT INTO public.meter_rides AS mr (ride_id, uber_opened_at) VALUES (p_ride_id, now())
    ON CONFLICT (ride_id) DO UPDATE SET uber_opened_at = now();
END;
$$;

-- The creator switches between paying as people get off and one total fare.
CREATE FUNCTION public.set_fare_flow(p_ride_id uuid, p_flow text)
RETURNS text
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_ride public.rides%ROWTYPE;
    v_meter public.meter_rides%ROWTYPE;
BEGIN
    IF p_flow IS NULL OR p_flow NOT IN ('meter', 'total') THEN
        RAISE EXCEPTION 'Unknown way of splitting' USING ERRCODE = '22023';
    END IF;
    v_ride := public.meter_lock_ride(p_ride_id);
    IF v_ride.creator_id <> auth.uid() THEN
        RAISE EXCEPTION 'Ride not found' USING ERRCODE = 'VRR10';
    END IF;
    SELECT * INTO v_meter FROM public.meter_rides mr WHERE mr.ride_id = p_ride_id;
    IF NOT FOUND OR NOT v_meter.supported OR v_ride.status <> 'in_progress' OR v_meter.last_seq >= 1 THEN
        RAISE EXCEPTION 'The way of splitting can''t change now' USING ERRCODE = 'VRX09';
    END IF;
    -- Nobody got on or off yet, so the start is dropped and written again if needed.
    UPDATE public.meter_stops s SET replaced_at = now() WHERE s.ride_id = p_ride_id AND s.replaced_at IS NULL;
    UPDATE public.meter_rides mr
    SET chosen_flow = p_flow, last_seq = NULL, collector_id = NULL, proposed_collector_id = NULL,
        proposal_accepted = false, version = mr.version + 1
    WHERE mr.ride_id = p_ride_id;
    INSERT INTO public.meter_events (ride_id, actor_id, type, details)
    VALUES (p_ride_id, auth.uid(), 'flow', jsonb_build_object('to', p_flow));
    RETURN p_flow;
END;
$$;

-- Before the first stop: someone accepted hasn't got in yet (or has after all).
CREATE FUNCTION public.set_in_auto(p_ride_id uuid, p_version integer, p_member_id uuid, p_in_auto boolean)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_meter public.meter_rides%ROWTYPE;
BEGIN
    v_meter := public.meter_open(p_ride_id);
    IF v_meter.collector_id <> auth.uid() THEN
        RAISE EXCEPTION 'Only the person paying the driver can do this' USING ERRCODE = 'VRX02';
    END IF;
    PERFORM public.meter_require_version(v_meter, p_version);
    IF v_meter.last_seq <> 0 OR NOT EXISTS (
        SELECT 1 FROM public.ride_members m WHERE m.id = p_member_id AND m.ride_id = p_ride_id
          AND m.status = 'active' AND m.user_id <> v_meter.collector_id) THEN
        RAISE EXCEPTION 'That can''t change now' USING ERRCODE = 'VRX05';
    END IF;
    UPDATE public.meter_stop_people sp SET change = CASE WHEN p_in_auto THEN 'on' ELSE 'later' END
    FROM public.meter_stops s
    WHERE s.id = sp.stop_id AND s.ride_id = p_ride_id AND s.seq = 0 AND s.replaced_at IS NULL
      AND sp.ride_member_id = p_member_id;
    -- Someone who isn't in the auto can't be about to pay the driver.
    UPDATE public.meter_rides mr SET version = mr.version + 1,
        proposal_accepted = mr.proposal_accepted AND mr.proposed_collector_id <> m.user_id,
        proposed_collector_id = NULLIF(mr.proposed_collector_id, m.user_id)
    FROM public.ride_members m WHERE m.id = p_member_id AND mr.ride_id = p_ride_id;
    INSERT INTO public.meter_events (ride_id, actor_id, type, details)
    VALUES (p_ride_id, auth.uid(), 'in_auto', jsonb_build_object('member', p_member_id, 'in', p_in_auto));
END;
$$;

-- Someone gets off (or on) while the collector stays. People record only themselves getting
-- off; the collector records anyone else. A repeated request key changes nothing.
CREATE FUNCTION public.record_meter_stop(
    p_ride_id uuid, p_client_id uuid, p_version integer, p_amount_paise bigint,
    p_off uuid[], p_on uuid[], p_estimated boolean
)
RETURNS text
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_meter public.meter_rides%ROWTYPE;
    v_me uuid;
    v_stop_id uuid;
BEGIN
    PERFORM public.meter_lock_ride(p_ride_id);
    IF EXISTS (SELECT 1 FROM public.meter_stops s WHERE s.ride_id = p_ride_id AND s.client_id = p_client_id) THEN
        RETURN 'recorded';
    END IF;
    v_meter := public.meter_open(p_ride_id);
    PERFORM public.meter_require_version(v_meter, p_version);
    SELECT m.id INTO v_me FROM public.ride_members m
    WHERE m.ride_id = p_ride_id AND m.user_id = auth.uid() AND m.status = 'active';
    IF v_meter.collector_id = auth.uid() THEN
        IF v_me = ANY (COALESCE(p_off, '{}')) THEN
            RAISE EXCEPTION 'Choose who pays the driver next' USING ERRCODE = 'VRX07';
        END IF;
    ELSIF COALESCE(p_off, '{}') <> ARRAY[v_me] OR cardinality(COALESCE(p_on, '{}')) > 0 THEN
        RAISE EXCEPTION 'Only the person paying the driver can record other people' USING ERRCODE = 'VRX02';
    END IF;
    v_stop_id := public.meter_add_stop(v_meter, p_client_id, p_amount_paise, p_off, p_on, p_estimated, false, false);
    UPDATE public.meter_rides mr SET proposed_collector_id = NULL, proposal_accepted = false
    FROM public.ride_members m
    WHERE mr.ride_id = p_ride_id AND m.id = ANY (COALESCE(p_off, '{}')) AND m.user_id = mr.proposed_collector_id;
    PERFORM public.meter_exit_dues(p_ride_id, v_stop_id, NULL);
    RETURN 'recorded';
END;
$$;

-- Corrects the latest stop's amount, or undoes it (null amount), until a payment from it is
-- confirmed. A stop where the collector changed can be corrected but not undone.
CREATE FUNCTION public.correct_meter_stop(p_ride_id uuid, p_version integer, p_amount_paise bigint)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_meter public.meter_rides%ROWTYPE;
    v_stop public.meter_stops%ROWTYPE;
    v_new_stop uuid;
    v_before bigint;
    v_person record;
    v_new uuid;
BEGIN
    v_meter := public.meter_open(p_ride_id);
    IF v_meter.collector_id <> auth.uid() THEN
        RAISE EXCEPTION 'Only the person paying the driver can do this' USING ERRCODE = 'VRX02';
    END IF;
    PERFORM public.meter_require_version(v_meter, p_version);
    SELECT * INTO v_stop FROM public.meter_stops s
    WHERE s.ride_id = p_ride_id AND s.seq = v_meter.last_seq AND s.seq >= 1 AND s.replaced_at IS NULL;
    IF NOT FOUND OR (p_amount_paise IS NULL AND v_stop.handover)
       OR EXISTS (SELECT 1 FROM public.meter_dues d WHERE d.stop_id = v_stop.id AND d.status = 'confirmed') THEN
        RAISE EXCEPTION 'This stop can''t be corrected any more' USING ERRCODE = 'VRX06';
    END IF;
    SELECT s.amount_paise INTO v_before FROM public.meter_stops s
    WHERE s.ride_id = p_ride_id AND s.seq = v_stop.seq - 1 AND s.replaced_at IS NULL;
    IF p_amount_paise IS NOT NULL AND (p_amount_paise < v_before OR p_amount_paise < 1 OR p_amount_paise > 9999999999) THEN
        RAISE EXCEPTION 'The amount can''t be lower than the last one' USING ERRCODE = 'VRX04';
    END IF;

    UPDATE public.meter_stops s SET replaced_at = now() WHERE s.id = v_stop.id;
    INSERT INTO public.meter_events (ride_id, actor_id, type, stop_id, details)
    VALUES (p_ride_id, auth.uid(), CASE WHEN p_amount_paise IS NULL THEN 'undo' ELSE 'correct' END, v_stop.id,
            jsonb_build_object('from_paise', v_stop.amount_paise, 'to_paise', p_amount_paise));
    IF p_amount_paise IS NULL THEN
        UPDATE public.meter_dues d SET status = 'replaced' WHERE d.stop_id = v_stop.id AND d.status <> 'replaced';
        UPDATE public.meter_rides mr SET last_seq = mr.last_seq - 1, version = mr.version + 1
        WHERE mr.ride_id = p_ride_id;
        PERFORM public.meter_notify(m.user_id, p_ride_id, 'meter_corrected', 'Stop undone',
            public.meter_name(auth.uid()) || ' undid your last stop, so you don’t owe that amount.')
        FROM public.meter_stop_people sp JOIN public.ride_members m ON m.id = sp.ride_member_id
        WHERE sp.stop_id = v_stop.id AND sp.change = 'off';
        RETURN;
    END IF;

    INSERT INTO public.meter_stops (ride_id, seq, amount_paise, estimated, handover, recorded_by)
    VALUES (p_ride_id, v_stop.seq, p_amount_paise, v_stop.estimated, v_stop.handover, auth.uid())
    RETURNING id INTO v_new_stop;
    INSERT INTO public.meter_stop_people (stop_id, ride_member_id, change)
    SELECT v_new_stop, sp.ride_member_id, sp.change FROM public.meter_stop_people sp WHERE sp.stop_id = v_stop.id;
    FOR v_person IN
        SELECT m.id, m.user_id, d.id AS due_id, COALESCE(d.passed_on_paise, 0) AS passed_on
        FROM public.meter_stop_people sp
        JOIN public.ride_members m ON m.id = sp.ride_member_id
        LEFT JOIN public.meter_dues d ON d.stop_id = v_stop.id AND d.from_user_id = m.user_id
             AND d.kind = 'exit' AND d.status <> 'replaced'
        WHERE sp.stop_id = v_stop.id AND sp.change = 'off'
        ORDER BY m.joined_at, m.id
    LOOP
        IF v_person.due_id IS NOT NULL THEN
            UPDATE public.meter_dues d SET status = 'replaced' WHERE d.id = v_person.due_id;
        END IF;
        v_new := public.meter_add_due(p_ride_id, v_new_stop, 'exit', v_person.user_id, v_meter.collector_id,
                                      public.meter_share(p_ride_id, v_person.id), v_person.passed_on);
        IF v_person.due_id IS NOT NULL AND v_new IS NOT NULL THEN
            UPDATE public.meter_dues d SET replaced_by = v_new WHERE d.id = v_person.due_id;
        END IF;
    END LOOP;
    UPDATE public.meter_rides mr SET version = mr.version + 1 WHERE mr.ride_id = p_ride_id;
END;
$$;

-- The collector asks someone in the auto to pay the driver, or records that they agreed in
-- person. The role moves at once if the collector holds no money yet; otherwise when they get
-- off. Returns 'asked', 'agreed' or 'moved'.
CREATE FUNCTION public.propose_collector(p_ride_id uuid, p_member_id uuid, p_agreed_in_person boolean)
RETURNS text
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_meter public.meter_rides%ROWTYPE;
    v_user_id uuid;
BEGIN
    v_meter := public.meter_open(p_ride_id);
    IF v_meter.collector_id <> auth.uid() THEN
        RAISE EXCEPTION 'Only the person paying the driver can do this' USING ERRCODE = 'VRX02';
    END IF;
    SELECT p.user_id INTO v_user_id FROM public.meter_people(p_ride_id) p
    WHERE p.ride_member_id = p_member_id AND p.state = 'on' AND p.user_id <> v_meter.collector_id;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'Choose someone who is in the auto' USING ERRCODE = 'VRX07';
    END IF;
    IF COALESCE(p_agreed_in_person, false) AND public.meter_held(p_ride_id, v_meter.collector_id) = 0 THEN
        PERFORM public.meter_set_collector(p_ride_id, v_user_id);
        RETURN 'moved';
    END IF;
    UPDATE public.meter_rides mr
    SET proposed_collector_id = v_user_id, proposal_accepted = COALESCE(p_agreed_in_person, false)
    WHERE mr.ride_id = p_ride_id;
    IF COALESCE(p_agreed_in_person, false) THEN
        RETURN 'agreed';
    END IF;
    PERFORM public.meter_notify(v_user_id, p_ride_id, 'meter_asked', 'Will you pay the driver?',
        public.meter_name(auth.uid()) || ' asks you to pay the driver. Riders will pay you as they get off.');
    RETURN 'asked';
END;
$$;

CREATE FUNCTION public.respond_to_collector_role(p_ride_id uuid, p_accept boolean)
RETURNS text
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_meter public.meter_rides%ROWTYPE;
BEGIN
    v_meter := public.meter_open(p_ride_id);
    IF v_meter.collector_id = auth.uid() AND p_accept THEN
        RETURN 'moved';
    END IF;
    IF v_meter.proposed_collector_id IS DISTINCT FROM auth.uid() THEN
        RAISE EXCEPTION 'You aren''t being asked to pay the driver now' USING ERRCODE = 'VRX07';
    END IF;
    IF NOT COALESCE(p_accept, false) THEN
        UPDATE public.meter_rides mr SET proposed_collector_id = NULL, proposal_accepted = false
        WHERE mr.ride_id = p_ride_id;
        PERFORM public.meter_notify(v_meter.collector_id, p_ride_id, 'meter_answered', 'Ask someone else',
            public.meter_name(auth.uid()) || ' can’t pay the driver.');
        RETURN 'declined';
    END IF;
    IF public.meter_held(p_ride_id, v_meter.collector_id) = 0 THEN
        PERFORM public.meter_set_collector(p_ride_id, auth.uid());
        PERFORM public.meter_notify(v_meter.collector_id, p_ride_id, 'meter_answered', 'Someone else is paying the driver',
            public.meter_name(auth.uid()) || ' is now paying the driver.');
        RETURN 'moved';
    END IF;
    UPDATE public.meter_rides mr SET proposal_accepted = true WHERE mr.ride_id = p_ride_id;
    PERFORM public.meter_notify(v_meter.collector_id, p_ride_id, 'meter_answered', 'They’ll pay the driver',
        public.meter_name(auth.uid()) || ' will pay the driver when you get off.');
    RETURN 'agreed';
END;
$$;

-- The collector gets off, with anyone else getting off there, and someone still in the auto
-- takes over: the only one left, or someone who agreed (in the app, or in person).
CREATE FUNCTION public.hand_over_collector(
    p_ride_id uuid, p_client_id uuid, p_version integer, p_amount_paise bigint,
    p_also_off uuid[], p_next_member_id uuid, p_agreed_in_person boolean
)
RETURNS text
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_meter public.meter_rides%ROWTYPE;
    v_me uuid;
    v_next uuid;
    v_left integer;
    v_stop_id uuid;
BEGIN
    PERFORM public.meter_lock_ride(p_ride_id);
    IF EXISTS (SELECT 1 FROM public.meter_stops s WHERE s.ride_id = p_ride_id AND s.client_id = p_client_id) THEN
        RETURN 'recorded';
    END IF;
    v_meter := public.meter_open(p_ride_id);
    IF v_meter.collector_id <> auth.uid() THEN
        RAISE EXCEPTION 'Only the person paying the driver can do this' USING ERRCODE = 'VRX02';
    END IF;
    PERFORM public.meter_require_version(v_meter, p_version);
    SELECT p.ride_member_id INTO v_me FROM public.meter_people(p_ride_id) p WHERE p.user_id = auth.uid();
    SELECT count(*), max(p.user_id::text) FILTER (WHERE p.ride_member_id = p_next_member_id)
    INTO v_left, v_next
    FROM public.meter_people(p_ride_id) p
    WHERE p.state = 'on' AND p.ride_member_id <> v_me AND p.ride_member_id <> ALL (COALESCE(p_also_off, '{}'));
    IF v_next IS NULL OR NOT (v_left = 1 OR COALESCE(p_agreed_in_person, false)
                              OR (v_meter.proposed_collector_id = v_next AND v_meter.proposal_accepted)) THEN
        RAISE EXCEPTION 'Choose someone in the auto who agreed to pay the driver' USING ERRCODE = 'VRX07';
    END IF;
    v_stop_id := public.meter_add_stop(v_meter, p_client_id, p_amount_paise,
                                       ARRAY[v_me] || COALESCE(p_also_off, '{}'), NULL, false, false, true);
    PERFORM public.meter_pass_on(p_ride_id, v_stop_id, auth.uid(), v_next);
    RETURN 'recorded';
END;
$$;

-- The collector left without recording it: someone still in the auto takes over.
CREATE FUNCTION public.take_over_collector(
    p_ride_id uuid, p_client_id uuid, p_version integer, p_amount_paise bigint
)
RETURNS text
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_meter public.meter_rides%ROWTYPE;
    v_old_member uuid;
    v_stop_id uuid;
BEGIN
    PERFORM public.meter_lock_ride(p_ride_id);
    IF EXISTS (SELECT 1 FROM public.meter_stops s WHERE s.ride_id = p_ride_id AND s.client_id = p_client_id) THEN
        RETURN 'recorded';
    END IF;
    v_meter := public.meter_open(p_ride_id);
    PERFORM public.meter_require_version(v_meter, p_version);
    IF v_meter.collector_id = auth.uid() OR NOT EXISTS (
        SELECT 1 FROM public.meter_people(p_ride_id) p WHERE p.user_id = auth.uid() AND p.state = 'on') THEN
        RAISE EXCEPTION 'Only someone else in the auto can take over' USING ERRCODE = 'VRX07';
    END IF;
    SELECT p.ride_member_id INTO v_old_member FROM public.meter_people(p_ride_id) p
    WHERE p.user_id = v_meter.collector_id;
    v_stop_id := public.meter_add_stop(v_meter, p_client_id, p_amount_paise, ARRAY[v_old_member], NULL, false, false, true);
    PERFORM public.meter_pass_on(p_ride_id, v_stop_id, v_meter.collector_id, auth.uid());
    RETURN 'recorded';
END;
$$;

-- The end of the ride: the final amount, everyone's share, and the last dues. The ride
-- completes now if nothing is owed. Returns the ride's status.
CREATE FUNCTION public.finish_meter_ride(p_ride_id uuid, p_client_id uuid, p_version integer, p_fare_paise bigint)
RETURNS text
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_ride public.rides%ROWTYPE;
    v_meter public.meter_rides%ROWTYPE;
    v_stop_id uuid;
BEGIN
    v_ride := public.meter_lock_ride(p_ride_id);
    IF EXISTS (SELECT 1 FROM public.meter_stops s WHERE s.ride_id = p_ride_id AND s.client_id = p_client_id AND s.final) THEN
        RETURN v_ride.status;
    END IF;
    v_meter := public.meter_open(p_ride_id);
    IF v_meter.collector_id <> auth.uid() THEN
        RAISE EXCEPTION 'Only the person paying the driver can do this' USING ERRCODE = 'VRX02';
    END IF;
    PERFORM public.meter_require_version(v_meter, p_version);
    v_stop_id := public.meter_add_stop(v_meter, p_client_id, p_fare_paise,
        ARRAY(SELECT p.ride_member_id FROM public.meter_people(p_ride_id) p WHERE p.state = 'on' ORDER BY p.place),
        NULL, false, true, false);
    INSERT INTO public.meter_shares (ride_id, ride_member_id, amount_paise, calculation_version, calculation_input)
    SELECT p_ride_id, x.ride_member_id, sum(x.amount_paise), 'fare-meter-v1',
           jsonb_build_object('fare_paise', p_fare_paise, 'rounding', 'floor to paise; leftover paise in joining order',
               'stretches', jsonb_agg(jsonb_build_object('stop', x.seq, 'added_paise', x.added_paise,
                   'people', x.people, 'amount_paise', x.amount_paise) ORDER BY x.seq))
    FROM public.meter_stretches(p_ride_id) x GROUP BY x.ride_member_id;
    IF (SELECT sum(s.amount_paise) FROM public.meter_shares s WHERE s.ride_id = p_ride_id) IS DISTINCT FROM p_fare_paise THEN
        RAISE EXCEPTION 'The shares don''t add up to the fare';
    END IF;
    UPDATE public.meter_rides mr SET fare_paise = p_fare_paise, finished_at = now(),
        proposed_collector_id = NULL, proposal_accepted = false
    WHERE mr.ride_id = p_ride_id;
    PERFORM public.meter_exit_dues(p_ride_id, v_stop_id, NULL);
    UPDATE public.rides r SET status = 'awaiting_settlement' WHERE r.id = p_ride_id;
    RETURN CASE WHEN public.meter_complete_if_settled(p_ride_id) THEN 'completed' ELSE 'awaiting_settlement' END;
END;
$$;

-- The person who owes says they paid. Not proof.
CREATE FUNCTION public.report_meter_due(p_due_id uuid, p_method text)
RETURNS text
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_due public.meter_dues%ROWTYPE;
BEGIN
    IF p_method IS NULL OR p_method NOT IN ('upi', 'cash') THEN
        RAISE EXCEPTION 'Choose UPI or cash' USING ERRCODE = 'VRP04';
    END IF;
    v_due := public.meter_lock_due(p_due_id, 'from');
    IF v_due.status = 'confirmed' OR (v_due.status = 'payer_reported' AND v_due.method = p_method) THEN
        RETURN v_due.status;
    END IF;
    UPDATE public.meter_dues d SET status = 'payer_reported', method = p_method, reported_at = now()
    WHERE d.id = p_due_id;
    PERFORM public.meter_notify(v_due.to_user_id, v_due.ride_id, 'meter_reported', 'Payment reported',
        public.meter_name(auth.uid()) || ' says they paid you '
            || public.format_inr_paise(v_due.share_paise + v_due.passed_on_paise) || ' by '
            || CASE p_method WHEN 'upi' THEN 'UPI' ELSE 'cash' END || '. Check that you received it before confirming.');
    RETURN 'payer_reported';
END;
$$;

CREATE FUNCTION public.withdraw_meter_report(p_due_id uuid)
RETURNS text
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_due public.meter_dues%ROWTYPE;
    v_collector uuid;
BEGIN
    v_due := public.meter_lock_due(p_due_id, 'from');
    IF v_due.status = 'unpaid' THEN
        RETURN 'unpaid';
    END IF;
    IF v_due.status <> 'payer_reported' THEN
        RAISE EXCEPTION 'This report can''t be withdrawn' USING ERRCODE = 'VRX08';
    END IF;
    UPDATE public.meter_dues d SET status = 'unpaid', method = NULL, reported_at = NULL WHERE d.id = p_due_id;
    -- Unpaid money is always owed to the person paying the driver now.
    SELECT mr.collector_id INTO v_collector FROM public.meter_rides mr WHERE mr.ride_id = v_due.ride_id;
    IF v_due.to_user_id <> v_collector THEN
        PERFORM public.meter_move_due(p_due_id, v_collector);
        PERFORM public.meter_complete_if_settled(v_due.ride_id);
    END IF;
    RETURN 'unpaid';
END;
$$;

-- The person owed received it in full, reported or not. Final. A former collector then has to
-- pass that money on.
CREATE FUNCTION public.confirm_meter_due(p_due_id uuid)
RETURNS text
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_due public.meter_dues%ROWTYPE;
    v_collector uuid;
BEGIN
    v_due := public.meter_lock_due(p_due_id, 'to');
    IF v_due.status = 'confirmed' THEN
        RETURN 'confirmed';
    END IF;
    UPDATE public.meter_dues d SET status = 'confirmed', confirmed_at = now() WHERE d.id = p_due_id;
    SELECT mr.collector_id INTO v_collector FROM public.meter_rides mr WHERE mr.ride_id = v_due.ride_id;
    IF v_due.to_user_id <> v_collector THEN
        PERFORM public.meter_add_due(v_due.ride_id, v_due.stop_id, 'pass_on', v_due.to_user_id, v_collector,
                                     0, v_due.share_paise + v_due.passed_on_paise);
    END IF;
    PERFORM public.meter_notify(v_due.from_user_id, v_due.ride_id, 'meter_confirmed', 'Payment confirmed',
        public.meter_name(auth.uid()) || ' confirmed receiving '
            || public.format_inr_paise(v_due.share_paise + v_due.passed_on_paise) || ' from you.');
    PERFORM public.meter_complete_if_settled(v_due.ride_id);
    RETURN 'confirmed';
END;
$$;

CREATE FUNCTION public.dispute_meter_due(p_due_id uuid)
RETURNS text
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_due public.meter_dues%ROWTYPE;
    v_collector uuid;
BEGIN
    v_due := public.meter_lock_due(p_due_id, 'to');
    IF v_due.status = 'disputed' THEN
        RETURN 'disputed';
    END IF;
    IF v_due.status <> 'payer_reported' THEN
        RAISE EXCEPTION 'Only a reported payment can be marked not received' USING ERRCODE = 'VRX08';
    END IF;
    UPDATE public.meter_dues d SET status = 'disputed' WHERE d.id = p_due_id;
    PERFORM public.meter_notify(v_due.from_user_id, v_due.ride_id, 'meter_disputed', 'Payment not received',
        public.meter_name(auth.uid()) || ' hasn’t received your payment. Check it, then report it again once it’s sorted.');
    SELECT mr.collector_id INTO v_collector FROM public.meter_rides mr WHERE mr.ride_id = v_due.ride_id;
    IF v_due.to_user_id <> v_collector THEN
        PERFORM public.meter_move_due(p_due_id, v_collector);
        PERFORM public.meter_complete_if_settled(v_due.ride_id);
    END IF;
    RETURN 'disputed';
END;
$$;

-- Who to pay by UPI, only for the person who owes and only while the amount is open. Changes
-- nothing. The UPI ID is never logged.
CREATE FUNCTION public.start_meter_upi_payment(p_due_id uuid)
RETURNS TABLE (payment_id uuid, payee_upi_id text, payee_name text, amount text, note text)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_due public.meter_dues%ROWTYPE;
    v_upi text;
BEGIN
    IF auth.uid() IS NULL THEN
        RAISE EXCEPTION 'Not signed in' USING ERRCODE = '28000';
    END IF;
    SELECT * INTO v_due FROM public.meter_dues d WHERE d.id = p_due_id AND d.from_user_id = auth.uid();
    IF NOT FOUND THEN
        RAISE EXCEPTION 'Payment not found' USING ERRCODE = 'VRR10';
    END IF;
    IF v_due.status NOT IN ('unpaid', 'disputed') THEN
        RAISE EXCEPTION 'There is nothing to pay now' USING ERRCODE = 'VRX08';
    END IF;
    v_upi := public.meter_upi_of(v_due.to_user_id);
    IF v_upi IS NULL THEN
        RAISE EXCEPTION 'They have no usable UPI ID' USING ERRCODE = 'VRP03';
    END IF;
    RETURN QUERY SELECT v_due.id, v_upi, public.meter_name(v_due.to_user_id),
        to_char((v_due.share_paise + v_due.passed_on_paise) / 100.0, 'FM9999999990.00'), 'VROAM ride share'::text;
END;
$$;

-- The collector's own UPI ID with each open amount, for a QR on their own phone. Read only.
CREATE FUNCTION public.get_meter_qr(p_ride_id uuid)
RETURNS TABLE (fare_share_id uuid, rider_name text, payee_upi_id text, payee_name text, amount text, note text)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_upi text;
BEGIN
    IF auth.uid() IS NULL THEN
        RAISE EXCEPTION 'Not signed in' USING ERRCODE = '28000';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM public.ride_members m
                   WHERE m.ride_id = p_ride_id AND m.user_id = auth.uid() AND m.status = 'active') THEN
        RAISE EXCEPTION 'Ride not found' USING ERRCODE = 'VRR10';
    END IF;
    v_upi := public.meter_upi_of(auth.uid());
    IF v_upi IS NULL THEN
        RAISE EXCEPTION 'You have no usable UPI ID' USING ERRCODE = 'VRP03';
    END IF;
    RETURN QUERY
    SELECT d.id, public.meter_name(d.from_user_id), v_upi, public.meter_name(auth.uid()),
           to_char((d.share_paise + d.passed_on_paise) / 100.0, 'FM9999999990.00'), 'VROAM ride share'::text
    FROM public.meter_dues d
    WHERE d.ride_id = p_ride_id AND d.to_user_id = auth.uid() AND d.status IN ('unpaid', 'disputed')
    ORDER BY d.created_at DESC, d.id;
END;
$$;

-- Everything the ride screen shows, for people on the ride. Amounts owed are returned only to
-- the two people involved; before the end, a person sees only their own share. Never a UPI ID.
CREATE FUNCTION public.get_meter_ride(p_ride_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_me uuid := auth.uid();
    v_ride public.rides%ROWTYPE;
    v_meter public.meter_rides%ROWTYPE;
    v_collector uuid;
BEGIN
    IF v_me IS NULL THEN
        RAISE EXCEPTION 'Not signed in' USING ERRCODE = '28000';
    END IF;
    SELECT * INTO v_ride FROM public.rides r WHERE r.id = p_ride_id AND EXISTS (
        SELECT 1 FROM public.ride_members m WHERE m.ride_id = r.id AND m.user_id = v_me AND m.status = 'active');
    IF NOT FOUND THEN
        RAISE EXCEPTION 'Ride not found' USING ERRCODE = 'VRR10';
    END IF;
    SELECT * INTO v_meter FROM public.meter_rides mr WHERE mr.ride_id = p_ride_id;
    v_collector := COALESCE(v_meter.collector_id, v_ride.creator_id);
    IF public.meter_flow(p_ride_id) = 'total' THEN
        RETURN jsonb_build_object('flow', 'total', 'ride_status', v_ride.status,
            'can_switch', COALESCE(v_meter.supported, false) AND v_ride.status = 'in_progress' AND v_ride.creator_id = v_me);
    END IF;
    RETURN jsonb_build_object(
        'flow', 'meter',
        'ride_status', v_ride.status,
        'can_switch', v_ride.status = 'in_progress' AND v_ride.creator_id = v_me AND COALESCE(v_meter.last_seq, 0) = 0,
        'version', v_meter.version,
        'last_paise', COALESCE((SELECT s.amount_paise FROM public.meter_stops s
                                WHERE s.ride_id = p_ride_id AND s.seq = v_meter.last_seq AND s.replaced_at IS NULL), 0),
        'previous_paise', COALESCE((SELECT s.amount_paise FROM public.meter_stops s
                                WHERE s.ride_id = p_ride_id AND s.seq = v_meter.last_seq - 1 AND s.replaced_at IS NULL), 0),
        'started', COALESCE(v_meter.last_seq, 0) >= 1,
        'fare_paise', v_meter.fare_paise,
        'held_paise', GREATEST(public.meter_held(p_ride_id, v_me), 0),
        'can_correct', v_collector = v_me AND v_ride.status = 'in_progress' AND v_meter.last_seq >= 1 AND NOT EXISTS (
            SELECT 1 FROM public.meter_dues d JOIN public.meter_stops s ON s.id = d.stop_id
            WHERE s.ride_id = p_ride_id AND s.seq = v_meter.last_seq AND s.replaced_at IS NULL AND d.status = 'confirmed'),
        'can_undo', COALESCE((SELECT NOT s.handover FROM public.meter_stops s
                              WHERE s.ride_id = p_ride_id AND s.seq = v_meter.last_seq AND s.replaced_at IS NULL), false),
        'proposal_accepted', COALESCE(v_meter.proposal_accepted, false),
        'people', (SELECT jsonb_agg(jsonb_build_object(
                'member_id', p.ride_member_id,
                'name', pr.display_name,
                'photo_url', pr.profile_photo_url,
                'state', p.state,
                'is_me', p.user_id = v_me,
                'is_creator', p.user_id = v_ride.creator_id,
                'is_collector', p.user_id = v_collector,
                'is_proposed', p.user_id IS NOT DISTINCT FROM v_meter.proposed_collector_id,
                'share_paise', CASE WHEN p.user_id = v_me OR v_meter.finished_at IS NOT NULL
                                    THEN public.meter_share(p_ride_id, p.ride_member_id) END)
                ORDER BY p.place)
            FROM public.meter_people(p_ride_id) p JOIN public.profiles pr ON pr.id = p.user_id),
        'stops', COALESCE((SELECT jsonb_agg(jsonb_build_object(
                'seq', s.seq, 'amount_paise', s.amount_paise, 'estimated', s.estimated, 'final', s.final,
                'off', (SELECT COALESCE(jsonb_agg(sp.ride_member_id), '[]'::jsonb) FROM public.meter_stop_people sp
                        WHERE sp.stop_id = s.id AND sp.change = 'off'),
                'on', (SELECT COALESCE(jsonb_agg(sp.ride_member_id), '[]'::jsonb) FROM public.meter_stop_people sp
                       WHERE sp.stop_id = s.id AND sp.change = 'on'))
                ORDER BY s.seq)
            FROM public.meter_stops s WHERE s.ride_id = p_ride_id AND s.replaced_at IS NULL AND s.seq >= 1), '[]'::jsonb),
        'dues', COALESCE((SELECT jsonb_agg(jsonb_build_object(
                'id', d.id,
                'direction', CASE WHEN d.from_user_id = v_me THEN 'you_owe' ELSE 'owed_to_you' END,
                'name', CASE WHEN d.from_user_id = v_me THEN public.meter_name(d.to_user_id)
                             ELSE public.meter_name(d.from_user_id) END,
                'share_paise', d.share_paise, 'passed_on_paise', d.passed_on_paise,
                'status', d.status, 'method', d.method,
                'upi_available', d.from_user_id = v_me AND public.meter_upi_of(d.to_user_id) IS NOT NULL)
                ORDER BY d.created_at DESC, d.id)
            FROM public.meter_dues d
            WHERE d.ride_id = p_ride_id AND v_me IN (d.from_user_id, d.to_user_id) AND d.status <> 'replaced'), '[]'::jsonb)
    );
END;
$$;

-- list_my_payment_history (changelog 011) plus meter dues, in one list. source says which.
CREATE FUNCTION public.list_my_ride_payments(
    p_limit integer DEFAULT 20, p_before_departure timestamptz DEFAULT NULL, p_before_id uuid DEFAULT NULL
)
RETURNS TABLE (
    fare_share_id uuid, ride_id uuid, origin text, destination text, departure_time timestamptz, ride_status text,
    direction text, counterparty_name text, amount_paise bigint, status text, method text,
    reported_at timestamptz, confirmed_at timestamptz, source text
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
#variable_conflict use_column
DECLARE
    v_me uuid := auth.uid();
    v_limit integer := LEAST(GREATEST(COALESCE(p_limit, 20), 1), 50);
BEGIN
    IF v_me IS NULL THEN
        RAISE EXCEPTION 'Not signed in' USING ERRCODE = '28000';
    END IF;
    RETURN QUERY
    SELECT * FROM (
        SELECT h.*, 'fare'::text AS source
        FROM public.list_my_payment_history(v_limit, p_before_departure, p_before_id) h
        UNION ALL
        (SELECT d.id, r.id, r.origin, r.destination, r.departure_time, r.status,
                CASE WHEN d.from_user_id = v_me THEN 'you_owe' ELSE 'owed_to_you' END,
                public.meter_name(CASE WHEN d.from_user_id = v_me THEN d.to_user_id ELSE d.from_user_id END),
                d.share_paise + d.passed_on_paise, d.status, d.method, d.reported_at, d.confirmed_at, 'meter'::text
         FROM public.meter_dues d JOIN public.rides r ON r.id = d.ride_id
         WHERE v_me IN (d.from_user_id, d.to_user_id) AND d.status <> 'replaced'
           AND (p_before_departure IS NULL OR (r.departure_time, d.id) < (p_before_departure, p_before_id))
         ORDER BY r.departure_time DESC, d.id DESC
         LIMIT v_limit)
    ) x
    ORDER BY x.departure_time DESC, x.fare_share_id DESC
    LIMIT v_limit;
END;
$$;

DO $$
DECLARE
    v_function regprocedure;
BEGIN
    FOR v_function IN
        SELECT p.oid::regprocedure FROM pg_proc p
        WHERE p.pronamespace = 'public'::regnamespace AND p.proname = ANY (ARRAY[
            'start_ride_with_meter', 'note_uber_opened', 'set_fare_flow', 'set_in_auto', 'record_meter_stop',
            'correct_meter_stop', 'propose_collector', 'respond_to_collector_role', 'hand_over_collector',
            'take_over_collector', 'finish_meter_ride', 'report_meter_due', 'withdraw_meter_report',
            'confirm_meter_due', 'dispute_meter_due', 'start_meter_upi_payment', 'get_meter_qr',
            'get_meter_ride', 'list_my_ride_payments'])
    LOOP
        EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC, anon', v_function);
        EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO authenticated', v_function);
    END LOOP;
END;
$$;
--rollback DROP FUNCTION public.list_my_ride_payments(integer, timestamptz, uuid);
--rollback DROP FUNCTION public.get_meter_ride(uuid);
--rollback DROP FUNCTION public.get_meter_qr(uuid);
--rollback DROP FUNCTION public.start_meter_upi_payment(uuid);
--rollback DROP FUNCTION public.dispute_meter_due(uuid);
--rollback DROP FUNCTION public.confirm_meter_due(uuid);
--rollback DROP FUNCTION public.withdraw_meter_report(uuid);
--rollback DROP FUNCTION public.report_meter_due(uuid, text);
--rollback DROP FUNCTION public.finish_meter_ride(uuid, uuid, integer, bigint);
--rollback DROP FUNCTION public.take_over_collector(uuid, uuid, integer, bigint);
--rollback DROP FUNCTION public.hand_over_collector(uuid, uuid, integer, bigint, uuid[], uuid, boolean);
--rollback DROP FUNCTION public.respond_to_collector_role(uuid, boolean);
--rollback DROP FUNCTION public.propose_collector(uuid, uuid, boolean);
--rollback DROP FUNCTION public.correct_meter_stop(uuid, integer, bigint);
--rollback DROP FUNCTION public.record_meter_stop(uuid, uuid, integer, bigint, uuid[], uuid[], boolean);
--rollback DROP FUNCTION public.set_in_auto(uuid, integer, uuid, boolean);
--rollback DROP FUNCTION public.set_fare_flow(uuid, text);
--rollback DROP FUNCTION public.note_uber_opened(uuid);
--rollback DROP FUNCTION public.start_ride_with_meter(uuid);

--changeset vroam:090-meter-account-deletion splitStatements:false rollbackSplitStatements:false
--comment: account_deletion_blockers also counts open meter dues; each blocker is listed once.
CREATE OR REPLACE FUNCTION public.account_deletion_blockers(p_user_id uuid)
RETURNS text[]
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
    SELECT ARRAY(SELECT b FROM unnest(ARRAY[
        CASE WHEN EXISTS (
            SELECT 1 FROM public.rides r
            WHERE r.creator_id = p_user_id
              AND r.status IN ('open', 'locked', 'in_progress', 'awaiting_settlement')
        ) THEN 'ride_creator' END,
        CASE WHEN EXISTS (
            SELECT 1 FROM public.ride_members m
            JOIN public.rides r ON r.id = m.ride_id
            WHERE m.user_id = p_user_id AND m.status = 'active' AND r.creator_id <> p_user_id
              AND r.status IN ('open', 'locked', 'in_progress')
        ) THEN 'ride_rider' END,
        CASE WHEN EXISTS (
            SELECT 1 FROM public.fare_shares s
            JOIN public.ride_members m ON m.id = s.ride_member_id
            JOIN public.rides r ON r.id = s.ride_id
            WHERE m.user_id = p_user_id AND r.creator_id <> p_user_id
              AND r.status = 'awaiting_settlement'
              AND NOT EXISTS (
                  SELECT 1 FROM public.payments p
                  WHERE p.fare_share_id = s.id AND p.status = 'confirmed'
              )
        ) THEN 'payment_payer' END,
        CASE WHEN EXISTS (
            SELECT 1 FROM public.fare_shares s
            JOIN public.ride_members m ON m.id = s.ride_member_id
            JOIN public.rides r ON r.id = s.ride_id
            WHERE r.creator_id = p_user_id AND m.user_id <> p_user_id
              AND r.status = 'awaiting_settlement'
              AND NOT EXISTS (
                  SELECT 1 FROM public.payments p
                  WHERE p.fare_share_id = s.id AND p.status = 'confirmed'
              )
        ) THEN 'payment_receiver' END,
        -- Pay when you get off (changelog 025): an open amount on either side, or still being
        -- the person who pays the driver.
        CASE WHEN EXISTS (
            SELECT 1 FROM public.meter_dues d
            WHERE d.from_user_id = p_user_id AND d.status IN ('unpaid', 'payer_reported', 'disputed')
        ) THEN 'payment_payer' END,
        CASE WHEN EXISTS (
            SELECT 1 FROM public.meter_dues d
            WHERE d.to_user_id = p_user_id AND d.status IN ('unpaid', 'payer_reported', 'disputed')
        ) THEN 'payment_receiver' END
    ]) WITH ORDINALITY AS x(b, n) WHERE b IS NOT NULL GROUP BY b ORDER BY min(n));
$$;
--rollback CREATE OR REPLACE FUNCTION public.account_deletion_blockers(p_user_id uuid)
--rollback RETURNS text[]
--rollback LANGUAGE sql
--rollback STABLE
--rollback SECURITY DEFINER
--rollback SET search_path = ''
--rollback AS $$
--rollback     SELECT array_remove(ARRAY[
--rollback         CASE WHEN EXISTS (
--rollback             SELECT 1 FROM public.rides r
--rollback             WHERE r.creator_id = p_user_id
--rollback               AND r.status IN ('open', 'locked', 'in_progress', 'awaiting_settlement')
--rollback         ) THEN 'ride_creator' END,
--rollback         CASE WHEN EXISTS (
--rollback             SELECT 1 FROM public.ride_members m
--rollback             JOIN public.rides r ON r.id = m.ride_id
--rollback             WHERE m.user_id = p_user_id AND m.status = 'active' AND r.creator_id <> p_user_id
--rollback               AND r.status IN ('open', 'locked', 'in_progress')
--rollback         ) THEN 'ride_rider' END,
--rollback         CASE WHEN EXISTS (
--rollback             SELECT 1 FROM public.fare_shares s
--rollback             JOIN public.ride_members m ON m.id = s.ride_member_id
--rollback             JOIN public.rides r ON r.id = s.ride_id
--rollback             WHERE m.user_id = p_user_id AND r.creator_id <> p_user_id
--rollback               AND r.status = 'awaiting_settlement'
--rollback               AND NOT EXISTS (
--rollback                   SELECT 1 FROM public.payments p
--rollback                   WHERE p.fare_share_id = s.id AND p.status = 'confirmed'
--rollback               )
--rollback         ) THEN 'payment_payer' END,
--rollback         CASE WHEN EXISTS (
--rollback             SELECT 1 FROM public.fare_shares s
--rollback             JOIN public.ride_members m ON m.id = s.ride_member_id
--rollback             JOIN public.rides r ON r.id = s.ride_id
--rollback             WHERE r.creator_id = p_user_id AND m.user_id <> p_user_id
--rollback               AND r.status = 'awaiting_settlement'
--rollback               AND NOT EXISTS (
--rollback                   SELECT 1 FROM public.payments p
--rollback                   WHERE p.fare_share_id = s.id AND p.status = 'confirmed'
--rollback               )
--rollback         ) THEN 'payment_receiver' END
--rollback     ], NULL);
--rollback $$;
