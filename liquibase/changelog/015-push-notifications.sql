--liquibase formatted sql

-- VROAM-16: Android push notifications alongside the in-app inbox (docs/NOTIFICATIONS.md).
--
--   * push_devices: one row per phone (Expo push token) for the user signed in on it.
--     Clients have no table privileges, so nobody can read tokens. A signed-in user manages
--     only their own phone through register_my_push_device, set_my_push_enabled and
--     unregister_my_push_device. Registering a token that another account used moves the
--     phone to the caller, so only the person signed in on a phone gets its pushes. At most
--     10 phones are kept per user (the least recently registered are removed).
--   * push_deliveries: a short-lived queue, one row per notification per phone, unique on
--     (notification_id, device_id) so a notification is never queued twice for a phone. A row
--     is written by a trigger on public.notifications in the same transaction as the ride or
--     payment change, so a rolled-back change queues nothing. Rows are deleted as soon as
--     they are finished (delivered, failed for good, unconfirmed, or turned off) and at the
--     latest after 24 hours; nothing is kept longer than needed to retry and check receipts.
--     Rows hold no message text and no token.
--   * request_push_dispatch asks the push-dispatch Edge Function to run, through pg_net, which
--     starts the HTTP request only after the transaction commits. It reads the function URL
--     and its dedicated secret key from Supabase Vault. When pg_net or Vault (or the two
--     Vault secrets) are missing, as on plain PostgreSQL, it does nothing and rows wait for
--     the next run. Any error is caught: a push problem never blocks or undoes the action.
--   * The Edge Function claims rows, sends them to Expo, and records the results through
--     functions only service_role may execute. Sending is at most once per phone: a row that
--     was handed to Expo but whose result is unknown (a lost run) is deleted, not resent.
--     Temporary failures are retried with backoff up to 5 attempts.
--   * Account deletion (changelog 014) removes the user's phones; their queued rows go with
--     them (and with the deleted inbox rows).
--   * Error codes: VRT01 not a valid Expo push token or platform; VRT02 this phone isn't
--     registered to the caller.

--changeset vroam:046-push-devices splitStatements:false
--comment: Phones registered for push, managed only by their own user; tokens unreadable by clients.
CREATE TABLE public.push_devices (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
    token text NOT NULL UNIQUE
        CHECK (length(token) <= 255 AND token ~ '^Expo(nent)?PushToken\[[^][[:space:]]+\]$'),
    -- Android only for now; widen this check to add iOS later.
    platform text NOT NULL CHECK (platform IN ('android')),
    enabled boolean NOT NULL DEFAULT true,
    disabled_reason text CHECK (disabled_reason IN ('user', 'not_registered')),
    last_registered_at timestamptz NOT NULL DEFAULT now(),
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now(),
    CHECK (enabled = (disabled_reason IS NULL))
);
CREATE INDEX push_devices_user_idx ON public.push_devices (user_id, last_registered_at DESC);
ALTER TABLE public.push_devices ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.push_devices FROM anon, authenticated;
CREATE TRIGGER push_devices_set_updated_at
BEFORE UPDATE ON public.push_devices
FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- Saves the caller's phone and returns whether push is on for it. A token last used by
-- another account moves to the caller and is switched on. For the same account, a phone the
-- user switched off stays off; one Expo reported as unregistered is switched back on,
-- because the app has just been given the token again.
CREATE FUNCTION public.register_my_push_device(p_token text, p_platform text)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_user_id uuid := auth.uid();
    v_enabled boolean;
BEGIN
    IF v_user_id IS NULL THEN
        RAISE EXCEPTION 'Not signed in' USING ERRCODE = '28000';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM public.profiles p WHERE p.id = v_user_id) THEN
        RAISE EXCEPTION 'No VROAM profile for this account' USING ERRCODE = 'VRD01';
    END IF;
    IF EXISTS (SELECT 1 FROM public.account_deletions d WHERE d.user_id = v_user_id) THEN
        RAISE EXCEPTION 'This account has been deleted' USING ERRCODE = 'VRD05';
    END IF;
    IF p_token IS NULL OR length(p_token) > 255
       OR p_token !~ '^Expo(nent)?PushToken\[[^][[:space:]]+\]$'
       OR p_platform IS DISTINCT FROM 'android' THEN
        RAISE EXCEPTION 'Not a valid push registration' USING ERRCODE = 'VRT01';
    END IF;

    INSERT INTO public.push_devices AS d (user_id, token, platform)
    VALUES (v_user_id, p_token, p_platform)
    ON CONFLICT (token) DO UPDATE SET
        user_id = EXCLUDED.user_id,
        platform = EXCLUDED.platform,
        last_registered_at = now(),
        enabled = CASE
            WHEN d.user_id <> EXCLUDED.user_id THEN true
            WHEN d.disabled_reason = 'user' THEN false
            ELSE true
        END,
        disabled_reason = CASE
            WHEN d.user_id <> EXCLUDED.user_id THEN NULL
            WHEN d.disabled_reason = 'user' THEN 'user'
            ELSE NULL
        END
    RETURNING d.enabled INTO v_enabled;

    -- Keep the 10 most recently registered phones per user.
    DELETE FROM public.push_devices d
    WHERE d.user_id = v_user_id
      AND d.id NOT IN (SELECT k.id FROM public.push_devices k WHERE k.user_id = v_user_id
                       ORDER BY k.last_registered_at DESC, k.id LIMIT 10);
    RETURN v_enabled;
END;
$$;

-- Switches push on or off for one of the caller's phones. Switching off drops its queue.
CREATE FUNCTION public.set_my_push_enabled(p_token text, p_enabled boolean)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_user_id uuid := auth.uid();
    v_device_id uuid;
BEGIN
    IF v_user_id IS NULL THEN
        RAISE EXCEPTION 'Not signed in' USING ERRCODE = '28000';
    END IF;
    IF p_enabled IS NULL THEN
        RAISE EXCEPTION 'Choose on or off' USING ERRCODE = 'VRT01';
    END IF;
    UPDATE public.push_devices d
    SET enabled = p_enabled, disabled_reason = CASE WHEN p_enabled THEN NULL ELSE 'user' END
    WHERE d.token = p_token AND d.user_id = v_user_id
    RETURNING d.id INTO v_device_id;
    IF v_device_id IS NULL THEN
        RAISE EXCEPTION 'This phone isn''t registered for push' USING ERRCODE = 'VRT02';
    END IF;
    IF NOT p_enabled THEN
        DELETE FROM public.push_deliveries q WHERE q.device_id = v_device_id AND q.status = 'queued';
    END IF;
    RETURN p_enabled;
END;
$$;

-- Removes one of the caller's phones (sign-out). Returns whether a row was removed; another
-- user's phone is never touched.
CREATE FUNCTION public.unregister_my_push_device(p_token text)
RETURNS boolean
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
    DELETE FROM public.push_devices d WHERE d.token = p_token AND d.user_id = v_user_id;
    RETURN FOUND;
END;
$$;

REVOKE ALL ON FUNCTION public.register_my_push_device(text, text) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.set_my_push_enabled(text, boolean) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.unregister_my_push_device(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.register_my_push_device(text, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.set_my_push_enabled(text, boolean) TO authenticated;
GRANT EXECUTE ON FUNCTION public.unregister_my_push_device(text) TO authenticated;
--rollback DROP FUNCTION public.unregister_my_push_device(text);
--rollback DROP FUNCTION public.set_my_push_enabled(text, boolean);
--rollback DROP FUNCTION public.register_my_push_device(text, text);
--rollback DROP TABLE public.push_devices;

--changeset vroam:047-push-delivery-queue splitStatements:false
--comment: Short-lived push queue filled in the notification's own transaction; dispatch requested after commit.
CREATE TABLE public.push_deliveries (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    notification_id uuid NOT NULL REFERENCES public.notifications(id) ON DELETE CASCADE,
    device_id uuid NOT NULL REFERENCES public.push_devices(id) ON DELETE CASCADE,
    -- queued: waiting (first try or retry); sending: handed to the Edge Function;
    -- sent: Expo accepted it, waiting for the receipt. Finished rows are deleted.
    status text NOT NULL DEFAULT 'queued' CHECK (status IN ('queued', 'sending', 'sent')),
    attempts integer NOT NULL DEFAULT 0 CHECK (attempts BETWEEN 0 AND 5),
    next_attempt_at timestamptz NOT NULL DEFAULT now(),
    lease_until timestamptz,
    ticket_id text CHECK (length(ticket_id) <= 255),
    sent_at timestamptz,
    -- An Expo error code (e.g. MessageRateExceeded), never message text or a token.
    last_error text CHECK (last_error ~ '^[A-Za-z_]{1,64}$'),
    created_at timestamptz NOT NULL DEFAULT now(),
    UNIQUE (notification_id, device_id),
    CHECK (status <> 'sent' OR (ticket_id IS NOT NULL AND sent_at IS NOT NULL))
);
CREATE INDEX push_deliveries_due_idx ON public.push_deliveries (status, next_attempt_at);
CREATE INDEX push_deliveries_device_idx ON public.push_deliveries (device_id);
ALTER TABLE public.push_deliveries ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.push_deliveries FROM anon, authenticated;

-- Asks the push-dispatch Edge Function to run. pg_net starts the request only after the
-- current transaction commits, and nothing waits for the response. Without pg_net, Vault or
-- the two Vault secrets (push_dispatch_url, push_dispatch_key) it does nothing. Errors are
-- reported as a warning without details and never raised.
CREATE FUNCTION public.request_push_dispatch(p_reason text DEFAULT 'new')
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_url text;
    v_key text;
BEGIN
    IF to_regprocedure('net.http_post(text, jsonb, jsonb, jsonb, integer)') IS NULL
       OR to_regclass('vault.decrypted_secrets') IS NULL THEN
        RETURN;
    END IF;
    EXECUTE 'SELECT max(s.decrypted_secret) FILTER (WHERE s.name = ''push_dispatch_url''),
                    max(s.decrypted_secret) FILTER (WHERE s.name = ''push_dispatch_key'')
             FROM vault.decrypted_secrets s
             WHERE s.name IN (''push_dispatch_url'', ''push_dispatch_key'')'
        INTO v_url, v_key;
    IF v_url IS NULL OR v_key IS NULL THEN
        RETURN;
    END IF;
    EXECUTE 'SELECT net.http_post(url => $1, body => $2, headers => $3, timeout_milliseconds => 5000)'
        USING v_url,
              jsonb_build_object('reason', CASE WHEN p_reason = 'sweep' THEN 'sweep' ELSE 'new' END),
              jsonb_build_object('Content-Type', 'application/json', 'apikey', v_key);
EXCEPTION WHEN OTHERS THEN
    RAISE WARNING 'Push dispatch was not requested (SQLSTATE %)', SQLSTATE;
END;
$$;

-- One queue row per enabled phone of the recipient, in the notification's transaction.
CREATE FUNCTION public.queue_push_deliveries()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
    INSERT INTO public.push_deliveries (notification_id, device_id)
    SELECT NEW.id, d.id FROM public.push_devices d
    WHERE d.user_id = NEW.user_id AND d.enabled
    ON CONFLICT (notification_id, device_id) DO NOTHING;
    RETURN NULL;
END;
$$;

-- Once per statement, so a ride change that notifies several people makes one request.
CREATE FUNCTION public.request_push_dispatch_for_new_notifications()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
    IF EXISTS (SELECT 1 FROM public.push_deliveries q JOIN new_notifications n ON n.id = q.notification_id) THEN
        PERFORM public.request_push_dispatch('new');
    END IF;
    RETURN NULL;
END;
$$;

CREATE TRIGGER notifications_queue_push
AFTER INSERT ON public.notifications
FOR EACH ROW EXECUTE FUNCTION public.queue_push_deliveries();
CREATE TRIGGER notifications_request_push_dispatch
AFTER INSERT ON public.notifications
REFERENCING NEW TABLE AS new_notifications
FOR EACH STATEMENT EXECUTE FUNCTION public.request_push_dispatch_for_new_notifications();

-- When a phone moves to another account, its queued pushes for the previous account are
-- dropped so they never reach the new user.
CREATE FUNCTION public.drop_push_queue_on_device_owner_change()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
    DELETE FROM public.push_deliveries q WHERE q.device_id = NEW.id;
    RETURN NULL;
END;
$$;
CREATE TRIGGER push_devices_drop_queue_on_owner_change
AFTER UPDATE OF user_id ON public.push_devices
FOR EACH ROW WHEN (OLD.user_id IS DISTINCT FROM NEW.user_id)
EXECUTE FUNCTION public.drop_push_queue_on_device_owner_change();

-- Account deletion (changelog 014) removes the user's phones and, with them, their queue.
CREATE FUNCTION public.remove_deleted_account_push_devices()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
    DELETE FROM public.push_devices d WHERE d.user_id = NEW.user_id;
    RETURN NULL;
END;
$$;
CREATE TRIGGER account_deletions_remove_push_devices
AFTER INSERT ON public.account_deletions
FOR EACH ROW EXECUTE FUNCTION public.remove_deleted_account_push_devices();

REVOKE ALL ON FUNCTION public.request_push_dispatch(text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.queue_push_deliveries() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.request_push_dispatch_for_new_notifications() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.remove_deleted_account_push_devices() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.drop_push_queue_on_device_owner_change() FROM PUBLIC, anon, authenticated;
--rollback DROP TRIGGER account_deletions_remove_push_devices ON public.account_deletions;
--rollback DROP TRIGGER push_devices_drop_queue_on_owner_change ON public.push_devices;
--rollback DROP FUNCTION public.drop_push_queue_on_device_owner_change();
--rollback DROP TRIGGER notifications_request_push_dispatch ON public.notifications;
--rollback DROP TRIGGER notifications_queue_push ON public.notifications;
--rollback DROP FUNCTION public.remove_deleted_account_push_devices();
--rollback DROP FUNCTION public.request_push_dispatch_for_new_notifications();
--rollback DROP FUNCTION public.queue_push_deliveries();
--rollback DROP FUNCTION public.request_push_dispatch(text);
--rollback DROP TABLE public.push_deliveries;

--changeset vroam:048-push-dispatcher-functions splitStatements:false
--comment: Claim, record and receipt functions for the push-dispatch Edge Function (service_role only).
-- Claims up to p_limit due rows for sending (locked, so two runs never take the same row)
-- and returns what Expo needs. First it tidies the queue: rows past their lease while
-- 'sending' are deleted unsent-again (their result is unknown, so resending could duplicate),
-- rows for switched-off phones and rows older than 24 hours are deleted.
CREATE FUNCTION public.claim_push_deliveries(p_limit integer DEFAULT 100)
RETURNS TABLE (
    delivery_id uuid,
    token text,
    title text,
    body text,
    notification_id uuid,
    notification_type text,
    ride_id uuid
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
#variable_conflict use_column
BEGIN
    DELETE FROM public.push_deliveries q
    WHERE (q.status = 'sending' AND q.lease_until < now())
       OR q.created_at < now() - interval '24 hours'
       OR EXISTS (SELECT 1 FROM public.push_devices d WHERE d.id = q.device_id AND NOT d.enabled);

    RETURN QUERY
    WITH due AS (
        SELECT q.id FROM public.push_deliveries q
        WHERE q.status = 'queued' AND q.next_attempt_at <= now()
        ORDER BY q.next_attempt_at, q.id
        LIMIT LEAST(GREATEST(COALESCE(p_limit, 100), 1), 100)
        FOR UPDATE SKIP LOCKED
    ), claimed AS (
        UPDATE public.push_deliveries q
        SET status = 'sending', attempts = q.attempts + 1, lease_until = now() + interval '2 minutes'
        FROM due WHERE q.id = due.id
        RETURNING q.id, q.notification_id, q.device_id
    )
    SELECT c.id, d.token, n.title, n.message, n.id, n.type,
           CASE n.entity_type
               WHEN 'ride' THEN (SELECT r.id FROM public.rides r WHERE r.id = n.entity_id)
               WHEN 'ride_request' THEN (SELECT x.ride_id FROM public.ride_requests x WHERE x.id = n.entity_id)
           END
    FROM claimed c
    JOIN public.push_devices d ON d.id = c.device_id
    JOIN public.notifications n ON n.id = c.notification_id;
END;
$$;

-- Applies one outcome to a row the caller holds ('sending', or 'sent' under a receipt
-- lease). Outcomes: ok (needs ticket_id), delivered, pending (receipt not ready), retry,
-- failed, device_not_registered. Finished rows are deleted.
CREATE FUNCTION public.apply_push_outcome(
    p_delivery_id uuid,
    p_outcome text,
    p_ticket_id text,
    p_error text,
    p_from_status text
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_row public.push_deliveries%ROWTYPE;
    v_error text := CASE WHEN p_error ~ '^[A-Za-z_]{1,64}$' THEN p_error END;
BEGIN
    SELECT * INTO v_row FROM public.push_deliveries q
    WHERE q.id = p_delivery_id AND q.status = p_from_status FOR UPDATE;
    IF NOT FOUND THEN
        RETURN; -- Already finished, or not held by this run: never applied twice.
    END IF;
    IF p_outcome = 'ok' AND p_from_status = 'sending' AND p_ticket_id IS NOT NULL THEN
        UPDATE public.push_deliveries q
        SET status = 'sent', ticket_id = left(p_ticket_id, 255), sent_at = now(),
            lease_until = NULL, last_error = NULL
        WHERE q.id = p_delivery_id;
    ELSIF p_outcome = 'pending' AND p_from_status = 'sent' THEN
        UPDATE public.push_deliveries q SET lease_until = NULL WHERE q.id = p_delivery_id;
    ELSIF p_outcome = 'retry' AND v_row.attempts < 5 THEN
        UPDATE public.push_deliveries q
        SET status = 'queued', ticket_id = NULL, sent_at = NULL, lease_until = NULL,
            last_error = v_error,
            next_attempt_at = now() + make_interval(secs => 30 * power(2, v_row.attempts - 1))
        WHERE q.id = p_delivery_id;
    ELSIF p_outcome = 'device_not_registered' THEN
        UPDATE public.push_devices d SET enabled = false, disabled_reason = 'not_registered'
        WHERE d.id = v_row.device_id;
        DELETE FROM public.push_deliveries q
        WHERE q.device_id = v_row.device_id AND (q.id = p_delivery_id OR q.status = 'queued');
    ELSE
        -- ok without a ticket, delivered, failed, retries used up, or an unknown outcome.
        DELETE FROM public.push_deliveries q WHERE q.id = p_delivery_id;
    END IF;
END;
$$;

-- Records Expo's tickets for claimed rows: [{"delivery_id", "outcome", "ticket_id", "error"}].
CREATE FUNCTION public.record_push_tickets(p_results jsonb)
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_item jsonb;
    v_count integer := 0;
BEGIN
    IF jsonb_typeof(p_results) <> 'array' THEN
        RAISE EXCEPTION 'Expected an array of results' USING ERRCODE = '22023';
    END IF;
    FOR v_item IN SELECT * FROM jsonb_array_elements(p_results) LOOP
        CONTINUE WHEN NOT COALESCE(v_item ->> 'delivery_id' ~ '^[0-9a-fA-F-]{36}$', false);
        PERFORM public.apply_push_outcome((v_item ->> 'delivery_id')::uuid, v_item ->> 'outcome',
                                          v_item ->> 'ticket_id', v_item ->> 'error', 'sending');
        v_count := v_count + 1;
    END LOOP;
    RETURN v_count;
END;
$$;

-- Sent rows whose receipt is due (15 minutes after sending), leased so two runs don't both
-- check them. Rows still without a receipt after 24 hours are deleted (Expo keeps receipts
-- for 24 hours).
CREATE FUNCTION public.claim_push_receipts(p_limit integer DEFAULT 1000)
RETURNS TABLE (delivery_id uuid, ticket_id text)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
#variable_conflict use_column
BEGIN
    DELETE FROM public.push_deliveries q WHERE q.status = 'sent' AND q.sent_at < now() - interval '24 hours';
    RETURN QUERY
    WITH due AS (
        SELECT q.id FROM public.push_deliveries q
        WHERE q.status = 'sent' AND q.sent_at <= now() - interval '15 minutes'
          AND (q.lease_until IS NULL OR q.lease_until < now())
        ORDER BY q.sent_at, q.id
        LIMIT LEAST(GREATEST(COALESCE(p_limit, 1000), 1), 1000)
        FOR UPDATE SKIP LOCKED
    )
    UPDATE public.push_deliveries q SET lease_until = now() + interval '2 minutes'
    FROM due WHERE q.id = due.id
    RETURNING q.id, q.ticket_id;
END;
$$;

-- Records receipts: [{"delivery_id", "outcome", "error"}] with outcome delivered, pending,
-- retry, failed or device_not_registered.
CREATE FUNCTION public.record_push_receipts(p_results jsonb)
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_item jsonb;
    v_count integer := 0;
BEGIN
    IF jsonb_typeof(p_results) <> 'array' THEN
        RAISE EXCEPTION 'Expected an array of results' USING ERRCODE = '22023';
    END IF;
    FOR v_item IN SELECT * FROM jsonb_array_elements(p_results) LOOP
        CONTINUE WHEN NOT COALESCE(v_item ->> 'delivery_id' ~ '^[0-9a-fA-F-]{36}$', false);
        CONTINUE WHEN v_item ->> 'outcome' = 'ok'; -- 'ok' is only for tickets.
        PERFORM public.apply_push_outcome((v_item ->> 'delivery_id')::uuid, v_item ->> 'outcome',
                                          NULL, v_item ->> 'error', 'sent');
        v_count := v_count + 1;
    END LOOP;
    RETURN v_count;
END;
$$;

REVOKE ALL ON FUNCTION public.claim_push_deliveries(integer) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.apply_push_outcome(uuid, text, text, text, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.record_push_tickets(jsonb) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.claim_push_receipts(integer) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.record_push_receipts(jsonb) FROM PUBLIC, anon, authenticated;
-- Supabase's service_role (used by the Edge Function) doesn't exist on plain PostgreSQL.
DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'service_role') THEN
        GRANT EXECUTE ON FUNCTION public.claim_push_deliveries(integer) TO service_role;
        GRANT EXECUTE ON FUNCTION public.record_push_tickets(jsonb) TO service_role;
        GRANT EXECUTE ON FUNCTION public.claim_push_receipts(integer) TO service_role;
        GRANT EXECUTE ON FUNCTION public.record_push_receipts(jsonb) TO service_role;
    END IF;
END;
$$;
--rollback DROP FUNCTION public.record_push_receipts(jsonb);
--rollback DROP FUNCTION public.claim_push_receipts(integer);
--rollback DROP FUNCTION public.record_push_tickets(jsonb);
--rollback DROP FUNCTION public.apply_push_outcome(uuid, text, text, text, text);
--rollback DROP FUNCTION public.claim_push_deliveries(integer);
