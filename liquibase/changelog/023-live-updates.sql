--liquibase formatted sql

-- VROAM-25 part 4: live updates while the app is open (docs/NOTIFICATIONS.md#live-updates).
--
-- The database sends small signals on each person's own private Realtime channel, the one the
-- ride chat already uses ('ride-chat-user:<user id>', changesets 060 and 062). A signal says
-- only what changed; the app then loads the data through the usual functions, which check
-- access again. Signals never carry names, phone numbers, UPI IDs, amounts, places,
-- coordinates or message text.
--
--   079  live_viewing: which ride screen or community ride list each person has open, kept
--        fresh by a heartbeat every minute and ignored after 2 minutes.
--   080  live_can_see_ride, live_signal, live_ride_changed and set_live_viewing.
--   081  Triggers that send the signals:
--          notification {id}        to the person a notification was added for
--          ride         {rideId}    when a ride, its requests, seats, fare, shares or payments
--                                   change: to its creator, riders with an active seat,
--                                   people with a pending request and anyone viewing it,
--                                   each only while they can still see the ride
--          feed         {communityId} when a ride or its seats change: to active members of
--                                   its communities who have that community's list open
--        Recipients are worked out when the change is saved, so someone removed from a ride
--        or a community gets no further signals for it. Each ride or community is signalled
--        at most once per transaction.
--   082  Account deletion clears the person's live_viewing rows.
--
-- Older app versions already ignore events they don't know on this channel.

--changeset vroam:079-live-viewing
--comment: Which ride screen or community ride list each person has open (heartbeat), so live-update signals go only to people looking at them.
CREATE TABLE public.live_viewing (
    user_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
    kind text NOT NULL CHECK (kind IN ('ride', 'feed')),
    target_id uuid NOT NULL,
    seen_at timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (user_id, kind, target_id)
);
CREATE INDEX live_viewing_target_idx ON public.live_viewing (kind, target_id, seen_at);
ALTER TABLE public.live_viewing ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.live_viewing FROM PUBLIC, anon, authenticated;
--rollback DROP TABLE public.live_viewing;

--changeset vroam:080-live-signal-functions splitStatements:false
--comment: Visibility check for a given person, the signal sender with once-per-transaction de-duplication, and the viewing heartbeat.

-- Whether a person can see a ride now, with the same rule as get_ride (changeset 006):
-- its creator, a rider with an active or completed seat, or an active member of one of its
-- active communities when the ride is open to everyone.
CREATE FUNCTION public.live_can_see_ride(p_ride_id uuid, p_user_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
    SELECT EXISTS (
        SELECT 1 FROM public.rides r
        WHERE r.id = p_ride_id
          AND (
              r.creator_id = p_user_id
              OR EXISTS (
                  SELECT 1 FROM public.ride_members m
                  WHERE m.ride_id = r.id AND m.user_id = p_user_id
                    AND m.status IN ('active', 'completed')
              )
              OR (r.gender_preference = 'everyone' AND EXISTS (
                  SELECT 1 FROM public.ride_communities a
                  JOIN public.communities c ON c.id = a.community_id
                  JOIN public.community_members cm ON cm.community_id = c.id
                  WHERE a.ride_id = r.id AND c.status = 'active'
                    AND cm.user_id = p_user_id AND cm.status = 'active'
              ))
          )
    );
$$;

-- One signal on the person's own channel. The payload is ids only.
CREATE FUNCTION public.live_signal(p_user_id uuid, p_event text, p_payload jsonb)
RETURNS void
LANGUAGE sql
SET search_path = ''
AS $$
    SELECT realtime.send(p_payload, p_event, 'ride-chat-user:' || p_user_id::text, true);
$$;

-- True the first time it is called for this key in the current transaction.
CREATE FUNCTION public.live_first_in_transaction(p_key text)
RETURNS boolean
LANGUAGE plpgsql
SET search_path = ''
AS $$
DECLARE
    v_name text := 'vroam_live.' || p_key;
BEGIN
    IF COALESCE(current_setting(v_name, true), '') = '1' THEN
        RETURN false;
    END IF;
    PERFORM set_config(v_name, '1', true);
    RETURN true;
END;
$$;

-- Signals that a ride changed: 'ride' to the people involved and its viewers, and with
-- p_feed, 'feed' to members viewing the lists of its communities.
CREATE FUNCTION public.live_ride_changed(p_ride_id uuid, p_feed boolean)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_user_id uuid;
    v_community_id uuid;
BEGIN
    IF p_ride_id IS NULL THEN
        RETURN;
    END IF;

    IF public.live_first_in_transaction('r' || replace(p_ride_id::text, '-', '')) THEN
        FOR v_user_id IN
            SELECT r.creator_id FROM public.rides r WHERE r.id = p_ride_id
            UNION
            SELECT m.user_id FROM public.ride_members m
            WHERE m.ride_id = p_ride_id AND m.status = 'active'
            UNION
            SELECT q.user_id FROM public.ride_requests q
            WHERE q.ride_id = p_ride_id AND q.status = 'pending'
            UNION
            SELECT v.user_id FROM public.live_viewing v
            WHERE v.kind = 'ride' AND v.target_id = p_ride_id
              AND v.seen_at > now() - interval '2 minutes'
        LOOP
            IF public.live_can_see_ride(p_ride_id, v_user_id) THEN
                PERFORM public.live_signal(v_user_id, 'ride', jsonb_build_object('rideId', p_ride_id));
            END IF;
        END LOOP;
    END IF;

    IF p_feed THEN
        FOR v_community_id IN
            SELECT a.community_id FROM public.ride_communities a WHERE a.ride_id = p_ride_id
        LOOP
            CONTINUE WHEN NOT public.live_first_in_transaction(
                'c' || replace(v_community_id::text, '-', ''));
            FOR v_user_id IN
                SELECT v.user_id FROM public.live_viewing v
                JOIN public.communities c ON c.id = v.target_id AND c.status = 'active'
                JOIN public.community_members cm
                  ON cm.community_id = v.target_id AND cm.user_id = v.user_id AND cm.status = 'active'
                WHERE v.kind = 'feed' AND v.target_id = v_community_id
                  AND v.seen_at > now() - interval '2 minutes'
            LOOP
                PERFORM public.live_signal(v_user_id, 'feed',
                    jsonb_build_object('communityId', v_community_id));
            END LOOP;
        END LOOP;
    END IF;
END;
$$;

-- The open screen's heartbeat (every minute). 'ride': a ride the caller can see (VRR10
-- otherwise); 'feed': a community the caller is an active member of (42501 otherwise).
-- Stopping removes the row. Each call also drops the caller's rows older than 2 minutes.
CREATE FUNCTION public.set_live_viewing(p_kind text, p_target_id uuid, p_viewing boolean)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_user_id uuid := auth.uid();
BEGIN
    IF v_user_id IS NULL THEN
        RAISE EXCEPTION 'Not signed in' USING ERRCODE = '28000';
    END IF;
    IF p_kind IS NULL OR p_kind NOT IN ('ride', 'feed') OR p_target_id IS NULL THEN
        RAISE EXCEPTION 'Unknown screen' USING ERRCODE = '22023';
    END IF;

    DELETE FROM public.live_viewing v
    WHERE v.user_id = v_user_id AND v.seen_at <= now() - interval '2 minutes';

    IF NOT COALESCE(p_viewing, false) THEN
        DELETE FROM public.live_viewing v
        WHERE v.user_id = v_user_id AND v.kind = p_kind AND v.target_id = p_target_id;
        RETURN;
    END IF;

    IF p_kind = 'ride' AND NOT public.live_can_see_ride(p_target_id, v_user_id) THEN
        RAISE EXCEPTION 'Ride not found' USING ERRCODE = 'VRR10';
    END IF;
    IF p_kind = 'feed' AND NOT EXISTS (
        SELECT 1 FROM public.community_members cm
        JOIN public.communities c ON c.id = cm.community_id
        WHERE cm.community_id = p_target_id AND cm.user_id = v_user_id
          AND cm.status = 'active' AND c.status = 'active'
    ) THEN
        RAISE EXCEPTION 'Not a member of this community' USING ERRCODE = '42501';
    END IF;

    INSERT INTO public.live_viewing AS v (user_id, kind, target_id)
    VALUES (v_user_id, p_kind, p_target_id)
    ON CONFLICT (user_id, kind, target_id) DO UPDATE SET seen_at = now();
END;
$$;

REVOKE ALL ON FUNCTION public.live_can_see_ride(uuid, uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.live_signal(uuid, text, jsonb) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.live_first_in_transaction(text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.live_ride_changed(uuid, boolean) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.set_live_viewing(text, uuid, boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.set_live_viewing(text, uuid, boolean) TO authenticated;
--rollback DROP FUNCTION public.set_live_viewing(text, uuid, boolean);
--rollback DROP FUNCTION public.live_ride_changed(uuid, boolean);
--rollback DROP FUNCTION public.live_first_in_transaction(text);
--rollback DROP FUNCTION public.live_signal(uuid, text, jsonb);
--rollback DROP FUNCTION public.live_can_see_ride(uuid, uuid);

--changeset vroam:081-live-signal-triggers splitStatements:false
--comment: Send live-update signals when notifications are added and when rides, requests, seats, fares, shares or payments change.

CREATE FUNCTION public.live_signal_ride_change()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_ride_id uuid;
BEGIN
    IF TG_TABLE_NAME = 'rides' THEN
        v_ride_id := NEW.id;
    ELSIF TG_TABLE_NAME = 'payments' THEN
        SELECT s.ride_id INTO v_ride_id FROM public.fare_shares s WHERE s.id = NEW.fare_share_id;
    ELSE
        v_ride_id := NEW.ride_id;
    END IF;
    -- Seats and ride details show in community lists; requests, fares and payments don't.
    PERFORM public.live_ride_changed(v_ride_id, TG_TABLE_NAME IN ('rides', 'ride_members'));
    RETURN NULL;
END;
$$;

CREATE FUNCTION public.live_signal_notification()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
    PERFORM public.live_signal(NEW.user_id, 'notification', jsonb_build_object('id', NEW.id));
    RETURN NULL;
END;
$$;

CREATE TRIGGER rides_live_signal AFTER INSERT OR UPDATE ON public.rides
FOR EACH ROW EXECUTE FUNCTION public.live_signal_ride_change();
CREATE TRIGGER ride_requests_live_signal AFTER INSERT OR UPDATE ON public.ride_requests
FOR EACH ROW EXECUTE FUNCTION public.live_signal_ride_change();
CREATE TRIGGER ride_members_live_signal AFTER INSERT OR UPDATE ON public.ride_members
FOR EACH ROW EXECUTE FUNCTION public.live_signal_ride_change();
CREATE TRIGGER ride_fares_live_signal AFTER INSERT OR UPDATE ON public.ride_fares
FOR EACH ROW EXECUTE FUNCTION public.live_signal_ride_change();
CREATE TRIGGER fare_shares_live_signal AFTER INSERT OR UPDATE ON public.fare_shares
FOR EACH ROW EXECUTE FUNCTION public.live_signal_ride_change();
CREATE TRIGGER payments_live_signal AFTER INSERT OR UPDATE ON public.payments
FOR EACH ROW EXECUTE FUNCTION public.live_signal_ride_change();
CREATE TRIGGER notifications_live_signal AFTER INSERT ON public.notifications
FOR EACH ROW EXECUTE FUNCTION public.live_signal_notification();

REVOKE ALL ON FUNCTION public.live_signal_ride_change() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.live_signal_notification() FROM PUBLIC, anon, authenticated;
--rollback DROP TRIGGER notifications_live_signal ON public.notifications;
--rollback DROP TRIGGER payments_live_signal ON public.payments;
--rollback DROP TRIGGER fare_shares_live_signal ON public.fare_shares;
--rollback DROP TRIGGER ride_fares_live_signal ON public.ride_fares;
--rollback DROP TRIGGER ride_members_live_signal ON public.ride_members;
--rollback DROP TRIGGER ride_requests_live_signal ON public.ride_requests;
--rollback DROP TRIGGER rides_live_signal ON public.rides;
--rollback DROP FUNCTION public.live_signal_notification();
--rollback DROP FUNCTION public.live_signal_ride_change();

--changeset vroam:082-live-account-deletion splitStatements:false
--comment: Account deletion clears the person's live_viewing rows.
CREATE FUNCTION public.clear_deleted_account_live_viewing()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
    DELETE FROM public.live_viewing v WHERE v.user_id = NEW.user_id;
    RETURN NULL;
END;
$$;
CREATE TRIGGER account_deletions_clear_live_viewing
AFTER INSERT ON public.account_deletions
FOR EACH ROW EXECUTE FUNCTION public.clear_deleted_account_live_viewing();
REVOKE ALL ON FUNCTION public.clear_deleted_account_live_viewing() FROM PUBLIC, anon, authenticated;
--rollback DROP TRIGGER account_deletions_clear_live_viewing ON public.account_deletions;
--rollback DROP FUNCTION public.clear_deleted_account_live_viewing();
