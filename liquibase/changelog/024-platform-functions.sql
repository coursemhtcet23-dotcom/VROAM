--liquibase formatted sql

-- VROAM-26: every action that only Supabase offers sits in one function named platform_*
-- (docs/AWS_MIGRATION.md). Behaviour, signals, pushes and access are unchanged. On another
-- PostgreSQL, a move replaces only these functions; everything else in the changelogs is
-- standard PostgreSQL once liquibase/compat/standard-postgres.sql has run.
--
--   083  platform_send_live_signal: Supabase Realtime (realtime.send).
--   084  platform_secret and platform_call_push_sender: Supabase Vault and pg_net.
--   085  platform_clear_sign_in: Supabase Auth's tables, on account deletion.
--
-- None of them can be called by the app or by the Edge Functions: only the database owner's
-- own functions use them.
--
-- The replaced functions are the latest versions from changelogs 015, 018, 020 and 023, and
-- each rollback restores that version. Function bodies contain ';', so the changesets use
-- rollbackSplitStatements:false.

--changeset vroam:083-platform-live-signal splitStatements:false rollbackSplitStatements:false
--comment: One function sends live signals (Supabase Realtime); the ride chat and live updates both use it. The channel and payloads are unchanged.
-- One signal on the person's own private channel; only they may receive on it (changeset 062).
-- The payload is ids only, never names, amounts, places or message text.
CREATE FUNCTION public.platform_send_live_signal(p_user_id uuid, p_event text, p_payload jsonb)
RETURNS void
LANGUAGE sql
SET search_path = ''
AS $$
    SELECT realtime.send(p_payload, p_event, 'ride-chat-user:' || p_user_id::text, true);
$$;
REVOKE ALL ON FUNCTION public.platform_send_live_signal(uuid, text, jsonb) FROM PUBLIC, anon, authenticated;
DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'service_role') THEN
        REVOKE ALL ON FUNCTION public.platform_send_live_signal(uuid, text, jsonb) FROM service_role;
    END IF;
END;
$$;

CREATE OR REPLACE FUNCTION public.ride_chat_signal_user(p_user_id uuid, p_ride_id uuid, p_event text, p_seq bigint)
RETURNS void
LANGUAGE sql
SET search_path = ''
AS $$
    SELECT public.platform_send_live_signal(
        p_user_id, p_event, jsonb_build_object('rideId', p_ride_id, 'seq', p_seq)
    );
$$;

CREATE OR REPLACE FUNCTION public.live_signal(p_user_id uuid, p_event text, p_payload jsonb)
RETURNS void
LANGUAGE sql
SET search_path = ''
AS $$
    SELECT public.platform_send_live_signal(p_user_id, p_event, p_payload);
$$;
--rollback CREATE OR REPLACE FUNCTION public.live_signal(p_user_id uuid, p_event text, p_payload jsonb)
--rollback RETURNS void
--rollback LANGUAGE sql
--rollback SET search_path = ''
--rollback AS $$
--rollback     SELECT realtime.send(p_payload, p_event, 'ride-chat-user:' || p_user_id::text, true);
--rollback $$;
--rollback CREATE OR REPLACE FUNCTION public.ride_chat_signal_user(p_user_id uuid, p_ride_id uuid, p_event text, p_seq bigint)
--rollback RETURNS void
--rollback LANGUAGE sql
--rollback SET search_path = ''
--rollback AS $$
--rollback     SELECT realtime.send(
--rollback         jsonb_build_object('rideId', p_ride_id, 'seq', p_seq),
--rollback         p_event,
--rollback         'ride-chat-user:' || p_user_id::text,
--rollback         true
--rollback     );
--rollback $$;
--rollback DROP FUNCTION public.platform_send_live_signal(uuid, text, jsonb);

--changeset vroam:084-platform-push-sender splitStatements:false rollbackSplitStatements:false
--comment: One function reads a secret (Supabase Vault) and one calls the push sender (pg_net); request_push_dispatch uses them. Without either it still does nothing.
-- A secret by name, or null when there is no secret store or no such secret.
CREATE FUNCTION public.platform_secret(p_name text)
RETURNS text
LANGUAGE plpgsql
SET search_path = ''
AS $$
DECLARE
    v_secret text;
BEGIN
    IF to_regclass('vault.decrypted_secrets') IS NULL THEN
        RETURN NULL;
    END IF;
    EXECUTE 'SELECT max(s.decrypted_secret) FROM vault.decrypted_secrets s WHERE s.name = $1'
        INTO v_secret USING p_name;
    RETURN v_secret;
END;
$$;
REVOKE ALL ON FUNCTION public.platform_secret(text) FROM PUBLIC, anon, authenticated;

-- Asks the push sender to run. pg_net starts the request only after the current transaction
-- commits, and nothing waits for the answer. Does nothing without pg_net, Vault or the two
-- secrets push_dispatch_url and push_dispatch_key.
CREATE FUNCTION public.platform_call_push_sender(p_body jsonb)
RETURNS void
LANGUAGE plpgsql
SET search_path = ''
AS $$
DECLARE
    v_url text;
    v_key text;
BEGIN
    IF to_regprocedure('net.http_post(text, jsonb, jsonb, jsonb, integer)') IS NULL THEN
        RETURN;
    END IF;
    v_url := public.platform_secret('push_dispatch_url');
    v_key := public.platform_secret('push_dispatch_key');
    IF v_url IS NULL OR v_key IS NULL THEN
        RETURN;
    END IF;
    EXECUTE 'SELECT net.http_post(url => $1, body => $2, headers => $3, timeout_milliseconds => 5000)'
        USING v_url, p_body,
              jsonb_build_object('Content-Type', 'application/json', 'apikey', v_key);
END;
$$;
REVOKE ALL ON FUNCTION public.platform_call_push_sender(jsonb) FROM PUBLIC, anon, authenticated;
DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'service_role') THEN
        REVOKE ALL ON FUNCTION public.platform_secret(text) FROM service_role;
        REVOKE ALL ON FUNCTION public.platform_call_push_sender(jsonb) FROM service_role;
    END IF;
END;
$$;

-- Errors are reported as a warning without details and never raised.
CREATE OR REPLACE FUNCTION public.request_push_dispatch(p_reason text DEFAULT 'new')
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
    PERFORM public.platform_call_push_sender(
        jsonb_build_object('reason', CASE WHEN p_reason = 'sweep' THEN 'sweep' ELSE 'new' END)
    );
EXCEPTION WHEN OTHERS THEN
    RAISE WARNING 'Push dispatch was not requested (SQLSTATE %)', SQLSTATE;
END;
$$;
--rollback CREATE OR REPLACE FUNCTION public.request_push_dispatch(p_reason text DEFAULT 'new')
--rollback RETURNS void
--rollback LANGUAGE plpgsql
--rollback SECURITY DEFINER
--rollback SET search_path = ''
--rollback AS $$
--rollback DECLARE
--rollback     v_url text;
--rollback     v_key text;
--rollback BEGIN
--rollback     IF to_regprocedure('net.http_post(text, jsonb, jsonb, jsonb, integer)') IS NULL
--rollback        OR to_regclass('vault.decrypted_secrets') IS NULL THEN
--rollback         RETURN;
--rollback     END IF;
--rollback     EXECUTE 'SELECT max(s.decrypted_secret) FILTER (WHERE s.name = ''push_dispatch_url''),
--rollback                     max(s.decrypted_secret) FILTER (WHERE s.name = ''push_dispatch_key'')
--rollback              FROM vault.decrypted_secrets s
--rollback              WHERE s.name IN (''push_dispatch_url'', ''push_dispatch_key'')'
--rollback         INTO v_url, v_key;
--rollback     IF v_url IS NULL OR v_key IS NULL THEN
--rollback         RETURN;
--rollback     END IF;
--rollback     EXECUTE 'SELECT net.http_post(url => $1, body => $2, headers => $3, timeout_milliseconds => 5000)'
--rollback         USING v_url,
--rollback               jsonb_build_object('reason', CASE WHEN p_reason = 'sweep' THEN 'sweep' ELSE 'new' END),
--rollback               jsonb_build_object('Content-Type', 'application/json', 'apikey', v_key);
--rollback EXCEPTION WHEN OTHERS THEN
--rollback     RAISE WARNING 'Push dispatch was not requested (SQLSTATE %)', SQLSTATE;
--rollback END;
--rollback $$;
--rollback DROP FUNCTION public.platform_call_push_sender(jsonb);
--rollback DROP FUNCTION public.platform_secret(text);

--changeset vroam:085-platform-clear-sign-in splitStatements:false rollbackSplitStatements:false
--comment: One function clears a deleted person's sign-in data (Supabase Auth's tables); delete_account uses it. Nothing else in delete_account changes.
-- The auth.users row stays because profiles reference it; it is emptied and banned.
CREATE FUNCTION public.platform_clear_sign_in(p_user_id uuid)
RETURNS void
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
    DELETE FROM auth.refresh_tokens t WHERE t.user_id = p_user_id::text;
    DELETE FROM auth.sessions s WHERE s.user_id = p_user_id;
    DELETE FROM auth.identities i WHERE i.user_id = p_user_id;
    UPDATE auth.users u
    SET email = NULL,
        phone = NULL,
        email_confirmed_at = NULL,
        phone_confirmed_at = NULL,
        raw_user_meta_data = '{}'::jsonb,
        banned_until = 'infinity',
        updated_at = now()
    WHERE u.id = p_user_id;
END;
$$;
REVOKE ALL ON FUNCTION public.platform_clear_sign_in(uuid) FROM PUBLIC, anon, authenticated;
DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'service_role') THEN
        REVOKE ALL ON FUNCTION public.platform_clear_sign_in(uuid) FROM service_role;
    END IF;
END;
$$;

CREATE OR REPLACE FUNCTION public.delete_account(p_user_id uuid, p_source text)
RETURNS text
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_blockers text[];
    v_requests integer;
    v_memberships integer;
    v_notifications integer;
BEGIN
    IF p_source IS NULL OR p_source NOT IN ('app', 'email') THEN
        RAISE EXCEPTION 'Unknown deletion source' USING ERRCODE = '22023';
    END IF;
    -- Lock order: first the rows other workflows lock before the profile (a seat acceptance
    -- locks the request, then the profiles; a staff decision locks the membership, then the
    -- profile), so deleting can't deadlock with them; then the profile. The account status
    -- trigger (changelog 012) locks the profile before any new ride, seat or join, so those
    -- either finish first (and show up as blockers below) or wait and then see 'blocked'.
    PERFORM 1 FROM public.ride_requests q
    WHERE q.user_id = p_user_id AND q.status = 'pending' ORDER BY q.id FOR UPDATE;
    PERFORM 1 FROM public.community_members m
    WHERE m.user_id = p_user_id AND m.status IN ('pending', 'active') ORDER BY m.id FOR UPDATE;
    PERFORM 1 FROM public.profiles p WHERE p.id = p_user_id FOR UPDATE;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'No VROAM profile for this account' USING ERRCODE = 'VRD01';
    END IF;

    -- New statements after the locks: they see anything committed while we waited.
    IF EXISTS (SELECT 1 FROM public.account_deletions d WHERE d.user_id = p_user_id) THEN
        RAISE EXCEPTION 'This account has already been deleted' USING ERRCODE = 'VRD04';
    END IF;
    IF EXISTS (SELECT 1 FROM public.admin_roles r WHERE r.user_id = p_user_id) THEN
        RAISE EXCEPTION 'Admin accounts can''t be deleted' USING ERRCODE = 'VRD03';
    END IF;
    v_blockers := public.account_deletion_blockers(p_user_id);
    IF cardinality(v_blockers) > 0 THEN
        RAISE EXCEPTION 'Finish your rides and payments first'
            USING ERRCODE = 'VRD02', HINT = array_to_string(v_blockers, ',');
    END IF;

    UPDATE public.profiles p
    SET display_name = 'Deleted user', profile_photo_url = NULL, status = 'blocked'
    WHERE p.id = p_user_id;
    UPDATE public.user_private_details u SET phone = NULL, upi_id = NULL WHERE u.user_id = p_user_id;

    -- Cancelling also clears the pins (changelog 020): one UPDATE per row, because a second
    -- update of a row this transaction already changed re-checks its ride reference, which
    -- waits on a creator accepting that request and deadlocks (they lock the ride, then the
    -- request). The account_deletions trigger (changeset 054) then clears the rest.
    UPDATE public.ride_requests q SET status = 'cancelled', responded_at = now(),
        origin_lat = NULL, origin_lng = NULL, destination_lat = NULL, destination_lng = NULL
    WHERE q.user_id = p_user_id AND q.status = 'pending';
    GET DIAGNOSTICS v_requests = ROW_COUNT;

    WITH current AS (
        SELECT x.id, x.status FROM public.community_members x
        WHERE x.user_id = p_user_id AND x.status IN ('pending', 'active')
        FOR UPDATE
    ), ended AS (
        UPDATE public.community_members m SET status = 'left', left_at = now()
        FROM current c
        WHERE m.id = c.id
        RETURNING m.id, c.status AS from_status
    )
    INSERT INTO public.community_membership_events (membership_id, from_status, to_status, actor_id)
    SELECT e.id, e.from_status, 'left', p_user_id FROM ended e;
    GET DIAGNOSTICS v_memberships = ROW_COUNT;

    DELETE FROM public.notifications n WHERE n.user_id = p_user_id;
    GET DIAGNOSTICS v_notifications = ROW_COUNT;

    INSERT INTO public.account_deletions
        (user_id, source, withdrawn_requests, ended_memberships, cleared_notifications)
    VALUES (p_user_id, p_source, v_requests, v_memberships, v_notifications);

    -- The sign-in data: sessions ended, Google identity and email removed, sign-in blocked.
    PERFORM public.platform_clear_sign_in(p_user_id);

    RETURN 'deleted';
END;
$$;
--rollback CREATE OR REPLACE FUNCTION public.delete_account(p_user_id uuid, p_source text)
--rollback RETURNS text
--rollback LANGUAGE plpgsql
--rollback SECURITY DEFINER
--rollback SET search_path = ''
--rollback AS $$
--rollback DECLARE
--rollback     v_blockers text[];
--rollback     v_requests integer;
--rollback     v_memberships integer;
--rollback     v_notifications integer;
--rollback BEGIN
--rollback     IF p_source IS NULL OR p_source NOT IN ('app', 'email') THEN
--rollback         RAISE EXCEPTION 'Unknown deletion source' USING ERRCODE = '22023';
--rollback     END IF;
--rollback     -- Lock order: first the rows other workflows lock before the profile (a seat acceptance
--rollback     -- locks the request, then the profiles; a staff decision locks the membership, then the
--rollback     -- profile), so deleting can't deadlock with them; then the profile. The account status
--rollback     -- trigger (changelog 012) locks the profile before any new ride, seat or join, so those
--rollback     -- either finish first (and show up as blockers below) or wait and then see 'blocked'.
--rollback     PERFORM 1 FROM public.ride_requests q
--rollback     WHERE q.user_id = p_user_id AND q.status = 'pending' ORDER BY q.id FOR UPDATE;
--rollback     PERFORM 1 FROM public.community_members m
--rollback     WHERE m.user_id = p_user_id AND m.status IN ('pending', 'active') ORDER BY m.id FOR UPDATE;
--rollback     PERFORM 1 FROM public.profiles p WHERE p.id = p_user_id FOR UPDATE;
--rollback     IF NOT FOUND THEN
--rollback         RAISE EXCEPTION 'No VROAM profile for this account' USING ERRCODE = 'VRD01';
--rollback     END IF;
--rollback     -- New statements after the locks: they see anything committed while we waited.
--rollback     IF EXISTS (SELECT 1 FROM public.account_deletions d WHERE d.user_id = p_user_id) THEN
--rollback         RAISE EXCEPTION 'This account has already been deleted' USING ERRCODE = 'VRD04';
--rollback     END IF;
--rollback     IF EXISTS (SELECT 1 FROM public.admin_roles r WHERE r.user_id = p_user_id) THEN
--rollback         RAISE EXCEPTION 'Admin accounts can''t be deleted' USING ERRCODE = 'VRD03';
--rollback     END IF;
--rollback     v_blockers := public.account_deletion_blockers(p_user_id);
--rollback     IF cardinality(v_blockers) > 0 THEN
--rollback         RAISE EXCEPTION 'Finish your rides and payments first'
--rollback             USING ERRCODE = 'VRD02', HINT = array_to_string(v_blockers, ',');
--rollback     END IF;
--rollback     UPDATE public.profiles p
--rollback     SET display_name = 'Deleted user', profile_photo_url = NULL, status = 'blocked'
--rollback     WHERE p.id = p_user_id;
--rollback     UPDATE public.user_private_details u SET phone = NULL, upi_id = NULL WHERE u.user_id = p_user_id;
--rollback     -- Cancelling also clears the pins (changelog 020): one UPDATE per row, because a second
--rollback     -- update of a row this transaction already changed re-checks its ride reference, which
--rollback     -- waits on a creator accepting that request and deadlocks (they lock the ride, then the
--rollback     -- request). The account_deletions trigger (changeset 054) then clears the rest.
--rollback     UPDATE public.ride_requests q SET status = 'cancelled', responded_at = now(),
--rollback         origin_lat = NULL, origin_lng = NULL, destination_lat = NULL, destination_lng = NULL
--rollback     WHERE q.user_id = p_user_id AND q.status = 'pending';
--rollback     GET DIAGNOSTICS v_requests = ROW_COUNT;
--rollback     WITH current AS (
--rollback         SELECT x.id, x.status FROM public.community_members x
--rollback         WHERE x.user_id = p_user_id AND x.status IN ('pending', 'active')
--rollback         FOR UPDATE
--rollback     ), ended AS (
--rollback         UPDATE public.community_members m SET status = 'left', left_at = now()
--rollback         FROM current c
--rollback         WHERE m.id = c.id
--rollback         RETURNING m.id, c.status AS from_status
--rollback     )
--rollback     INSERT INTO public.community_membership_events (membership_id, from_status, to_status, actor_id)
--rollback     SELECT e.id, e.from_status, 'left', p_user_id FROM ended e;
--rollback     GET DIAGNOSTICS v_memberships = ROW_COUNT;
--rollback     DELETE FROM public.notifications n WHERE n.user_id = p_user_id;
--rollback     GET DIAGNOSTICS v_notifications = ROW_COUNT;
--rollback     INSERT INTO public.account_deletions
--rollback         (user_id, source, withdrawn_requests, ended_memberships, cleared_notifications)
--rollback     VALUES (p_user_id, p_source, v_requests, v_memberships, v_notifications);
--rollback     -- Supabase Auth sign-in data (UNTESTED on Supabase; see the header). The auth.users row
--rollback     -- stays because profiles reference it; it is emptied and banned.
--rollback     DELETE FROM auth.refresh_tokens t WHERE t.user_id = p_user_id::text;
--rollback     DELETE FROM auth.sessions s WHERE s.user_id = p_user_id;
--rollback     DELETE FROM auth.identities i WHERE i.user_id = p_user_id;
--rollback     UPDATE auth.users u
--rollback     SET email = NULL,
--rollback         phone = NULL,
--rollback         email_confirmed_at = NULL,
--rollback         phone_confirmed_at = NULL,
--rollback         raw_user_meta_data = '{}'::jsonb,
--rollback         banned_until = 'infinity',
--rollback         updated_at = now()
--rollback     WHERE u.id = p_user_id;
--rollback     RETURN 'deleted';
--rollback END;
--rollback $$;
--rollback DROP FUNCTION public.platform_clear_sign_in(uuid);
