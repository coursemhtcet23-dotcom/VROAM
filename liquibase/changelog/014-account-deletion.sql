--liquibase formatted sql

-- VROAM-14: account deletion requests (Google Play account-deletion requirement).
--
--   * A signed-in user asks for their own account to be deleted; an admin (not a moderator)
--     processes the request in Admin tools. Nothing is deleted instantly and there is no
--     automatic path: the product owner chose "request + admin processes".
--   * A request is refused while the user still has something other people depend on (the
--     blockers, re-checked when an admin processes it):
--       ride_creator     they created a ride that is open, locked (full), in progress, or
--                        awaiting settlement (not yet ended), so its riders aren't stranded;
--       ride_rider       they hold a seat on someone else's open, locked or in-progress ride;
--       payment_payer    they owe a share on a ride awaiting settlement that the creator
--                        hasn't confirmed (including a share with no payment row yet);
--       payment_receiver a rider owes them a share they haven't confirmed.
--     Staff accounts (any admin_roles row) can't request deletion until the operator removes
--     the role. A request can be cancelled until it is processed. Repeating a request or a
--     cancellation changes nothing.
--   * While a request is pending the user can't start anything new: join a community, post a
--     ride, request a seat or be accepted into a ride (VRD06; VRU02 for the other person).
--     Paying, confirming, leaving and cancelling still work. Staff can still approve a
--     community request the user made before asking for deletion; processing ends it.
--   * Processing, in one transaction: the name becomes "Deleted user"; photo, phone and UPI
--     ID are erased; pending ride requests are withdrawn; community memberships end; the
--     user's own notification inbox is cleared; the account is blocked; the request is marked
--     completed with an event; and an admin_actions row records the admin and the reason.
--     Ride, fare, payment and audit rows are kept unchanged and now show "Deleted user". A
--     deleted account can't be reinstated or given personal data again (VRD05), so a
--     still-open session can't undo it.
--   * The Supabase Auth user (sign-in email, Google identity, sessions) is outside this
--     changelog: profiles reference auth.users ON DELETE RESTRICT, so the operator scrubs it
--     with the SQL in liquibase/README.md after processing.
--   * Clients have no privileges on the new tables; everything goes through the functions.
--   * Error codes: VRD01 no deletion request; VRD02 blockers remain (the HINT lists them,
--     comma-separated); VRD03 staff account; VRD04 the request was already processed or
--     cancelled; VRD05 a deleted account can't be changed or reinstated; VRD06 your own
--     deletion request is pending. Admin functions also use VRA01-VRA05 from changelog 012.

--changeset vroam:043-account-deletion-requests splitStatements:false
--comment: Account deletion requests and their append-only event history; no client privileges.
CREATE TABLE public.account_deletion_requests (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE RESTRICT,
    status text NOT NULL DEFAULT 'requested' CHECK (status IN ('requested', 'cancelled', 'completed')),
    requested_at timestamptz NOT NULL DEFAULT now(),
    cancelled_at timestamptz,
    processed_at timestamptz,
    processed_by uuid REFERENCES public.profiles(id) ON DELETE RESTRICT,
    CONSTRAINT account_deletion_requests_state CHECK (
        (status = 'requested' AND cancelled_at IS NULL AND processed_at IS NULL AND processed_by IS NULL)
        OR (status = 'cancelled' AND cancelled_at IS NOT NULL AND processed_at IS NULL AND processed_by IS NULL)
        OR (status = 'completed' AND cancelled_at IS NULL AND processed_at IS NOT NULL AND processed_by IS NOT NULL)
    )
);
-- At most one open request, and at most one processed deletion, per user.
CREATE UNIQUE INDEX account_deletion_requests_one_open_idx
    ON public.account_deletion_requests (user_id) WHERE status = 'requested';
CREATE UNIQUE INDEX account_deletion_requests_one_completed_idx
    ON public.account_deletion_requests (user_id) WHERE status = 'completed';
CREATE INDEX account_deletion_requests_queue_idx
    ON public.account_deletion_requests (requested_at, id) WHERE status = 'requested';
CREATE INDEX account_deletion_requests_user_idx
    ON public.account_deletion_requests (user_id, requested_at DESC);
ALTER TABLE public.account_deletion_requests ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.account_deletion_requests FROM anon, authenticated;

CREATE TABLE public.account_deletion_events (
    id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    request_id uuid NOT NULL REFERENCES public.account_deletion_requests(id) ON DELETE RESTRICT,
    from_status text CHECK (from_status IN ('requested', 'cancelled', 'completed')),
    to_status text NOT NULL CHECK (to_status IN ('requested', 'cancelled', 'completed')),
    actor_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE RESTRICT,
    created_at timestamptz NOT NULL DEFAULT now(),
    CHECK (from_status IS DISTINCT FROM to_status)
);
CREATE INDEX account_deletion_events_request_idx ON public.account_deletion_events (request_id, created_at);
ALTER TABLE public.account_deletion_events ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.account_deletion_events FROM anon, authenticated;

-- Requests are history: only requested -> cancelled | completed, never deleted.
CREATE FUNCTION public.check_account_deletion_request_change()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
    IF TG_OP = 'DELETE' THEN
        RAISE EXCEPTION 'Deletion requests are kept as history' USING ERRCODE = 'VRA07';
    END IF;
    IF NEW.user_id <> OLD.user_id OR NEW.requested_at <> OLD.requested_at THEN
        RAISE EXCEPTION 'A deletion request''s user and time can''t change' USING ERRCODE = 'VRA07';
    END IF;
    IF OLD.status <> 'requested' AND NEW IS DISTINCT FROM OLD THEN
        RAISE EXCEPTION 'This deletion request was already %', OLD.status USING ERRCODE = 'VRD04';
    END IF;
    RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.check_account_deletion_request_change() FROM PUBLIC, anon, authenticated;

CREATE TRIGGER account_deletion_requests_history
BEFORE UPDATE OR DELETE ON public.account_deletion_requests
FOR EACH ROW EXECUTE FUNCTION public.check_account_deletion_request_change();
-- Reuses the changelog 012 append-only guard (VRA07).
CREATE TRIGGER account_deletion_events_append_only
BEFORE UPDATE OR DELETE ON public.account_deletion_events
FOR EACH ROW EXECUTE FUNCTION public.prevent_admin_action_changes();
--rollback DROP TABLE public.account_deletion_events;
--rollback DROP TABLE public.account_deletion_requests;
--rollback DROP FUNCTION public.check_account_deletion_request_change();

--changeset vroam:044-account-deletion-enforcement splitStatements:false
--comment: A pending deletion request blocks new actions; a deleted account can't be reinstated or given personal data again. Enforced by triggers so every path is covered.
CREATE FUNCTION public.ensure_no_pending_account_deletion()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_users uuid[];
    v_pending uuid;
BEGIN
    IF TG_TABLE_NAME = 'community_members' THEN
        -- Only the user's own join or request is a new action here: a staff decision on a
        -- request made before asking for deletion still works, and processing ends it.
        IF NEW.status NOT IN ('pending', 'active')
           OR (TG_OP = 'UPDATE' AND OLD.status = NEW.status)
           OR NEW.user_id IS DISTINCT FROM auth.uid() THEN
            RETURN NEW;
        END IF;
        v_users := ARRAY[NEW.user_id];
    ELSE
        -- ride_requests and ride_members (including the creator's seat when a ride is posted).
        v_users := ARRAY[NEW.user_id, (SELECT r.creator_id FROM public.rides r WHERE r.id = NEW.ride_id)];
    END IF;

    -- Lock first, then read in a new statement: request_account_deletion locks the profile
    -- too, so a request either waits for this action or has committed and is seen below.
    PERFORM 1 FROM public.profiles p WHERE p.id = ANY (v_users) ORDER BY p.id FOR SHARE;
    SELECT d.user_id INTO v_pending
    FROM public.account_deletion_requests d
    WHERE d.user_id = ANY (v_users) AND d.status = 'requested'
    ORDER BY (d.user_id = auth.uid()) DESC
    LIMIT 1;

    IF v_pending IS NULL THEN
        RETURN NEW;
    ELSIF v_pending = auth.uid() THEN
        RAISE EXCEPTION 'Your account deletion request is pending' USING ERRCODE = 'VRD06';
    ELSE
        RAISE EXCEPTION 'The other account is restricted' USING ERRCODE = 'VRU02';
    END IF;
END;
$$;
REVOKE ALL ON FUNCTION public.ensure_no_pending_account_deletion() FROM PUBLIC, anon, authenticated;

CREATE TRIGGER community_members_no_pending_deletion
BEFORE INSERT OR UPDATE OF status ON public.community_members
FOR EACH ROW EXECUTE FUNCTION public.ensure_no_pending_account_deletion();
CREATE TRIGGER ride_requests_no_pending_deletion BEFORE INSERT ON public.ride_requests
FOR EACH ROW EXECUTE FUNCTION public.ensure_no_pending_account_deletion();
CREATE TRIGGER ride_members_no_pending_deletion BEFORE INSERT ON public.ride_members
FOR EACH ROW EXECUTE FUNCTION public.ensure_no_pending_account_deletion();

-- After processing, the profile stays as "Deleted user", without photo, blocked; the
-- private details stay empty. Processing sets these values before it marks the request
-- completed, so it passes; anything later (an app session, an admin reinstatement, the
-- database owner) is refused.
CREATE FUNCTION public.keep_deleted_account_anonymous()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_user_id uuid;
BEGIN
    IF TG_TABLE_NAME = 'profiles' THEN
        v_user_id := NEW.id;
    ELSE
        v_user_id := NEW.user_id;
    END IF;
    IF NOT EXISTS (
        SELECT 1 FROM public.account_deletion_requests d
        WHERE d.user_id = v_user_id AND d.status = 'completed'
    ) THEN
        RETURN NEW;
    END IF;
    IF TG_TABLE_NAME = 'profiles' THEN
        IF NEW.display_name <> 'Deleted user' OR NEW.profile_photo_url IS NOT NULL OR NEW.status <> 'blocked' THEN
            RAISE EXCEPTION 'This account was deleted and can''t be changed or reinstated' USING ERRCODE = 'VRD05';
        END IF;
    ELSIF NEW.phone IS NOT NULL OR NEW.upi_id IS NOT NULL THEN
        RAISE EXCEPTION 'This account was deleted and can''t be changed or reinstated' USING ERRCODE = 'VRD05';
    END IF;
    RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.keep_deleted_account_anonymous() FROM PUBLIC, anon, authenticated;

CREATE TRIGGER profiles_keep_deleted_anonymous BEFORE UPDATE ON public.profiles
FOR EACH ROW EXECUTE FUNCTION public.keep_deleted_account_anonymous();
CREATE TRIGGER user_private_details_keep_deleted_anonymous
BEFORE INSERT OR UPDATE ON public.user_private_details
FOR EACH ROW EXECUTE FUNCTION public.keep_deleted_account_anonymous();
--rollback DROP TRIGGER user_private_details_keep_deleted_anonymous ON public.user_private_details;
--rollback DROP TRIGGER profiles_keep_deleted_anonymous ON public.profiles;
--rollback DROP FUNCTION public.keep_deleted_account_anonymous();
--rollback DROP TRIGGER ride_members_no_pending_deletion ON public.ride_members;
--rollback DROP TRIGGER ride_requests_no_pending_deletion ON public.ride_requests;
--rollback DROP TRIGGER community_members_no_pending_deletion ON public.community_members;
--rollback DROP FUNCTION public.ensure_no_pending_account_deletion();

--changeset vroam:045-account-deletion-functions splitStatements:false
--comment: Request, cancel and read your own deletion request; admins list and process requests.

-- What the user must finish before their account can be deleted (internal).
CREATE FUNCTION public.account_deletion_blockers(p_user_id uuid)
RETURNS text[]
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
    SELECT array_remove(ARRAY[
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
        ) THEN 'payment_receiver' END
    ], NULL);
$$;

-- The signed-in user's latest deletion request (if any) and what blocks deleting now.
CREATE FUNCTION public.get_my_account_deletion()
RETURNS TABLE (status text, requested_at timestamptz, blockers text[], is_staff boolean)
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
    SELECT d.status, d.requested_at,
           public.account_deletion_blockers(v_user_id),
           EXISTS (SELECT 1 FROM public.admin_roles r WHERE r.user_id = v_user_id)
    FROM (SELECT 1) AS one
    LEFT JOIN LATERAL (
        SELECT x.status, x.requested_at
        FROM public.account_deletion_requests x
        WHERE x.user_id = v_user_id
        ORDER BY x.requested_at DESC, x.id DESC
        LIMIT 1
    ) d ON true;
END;
$$;

-- Ask for the caller's own account to be deleted. Returns 'requested' (also on a repeat).
CREATE FUNCTION public.request_account_deletion()
RETURNS text
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_user_id uuid := auth.uid();
    v_request_id uuid;
    v_blockers text[];
BEGIN
    IF v_user_id IS NULL THEN
        RAISE EXCEPTION 'Not signed in' USING ERRCODE = '28000';
    END IF;
    -- Serializes with processing, cancellation and the new-action triggers.
    PERFORM 1 FROM public.profiles p WHERE p.id = v_user_id FOR UPDATE;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'Profile not found' USING ERRCODE = 'VRD01';
    END IF;
    IF EXISTS (SELECT 1 FROM public.account_deletion_requests d WHERE d.user_id = v_user_id AND d.status = 'completed') THEN
        RAISE EXCEPTION 'This account was already deleted' USING ERRCODE = 'VRD04';
    END IF;
    IF EXISTS (SELECT 1 FROM public.account_deletion_requests d WHERE d.user_id = v_user_id AND d.status = 'requested') THEN
        RETURN 'requested';
    END IF;
    IF EXISTS (SELECT 1 FROM public.admin_roles r WHERE r.user_id = v_user_id) THEN
        RAISE EXCEPTION 'Ask the operator to remove your staff role first' USING ERRCODE = 'VRD03';
    END IF;
    v_blockers := public.account_deletion_blockers(v_user_id);
    IF cardinality(v_blockers) > 0 THEN
        RAISE EXCEPTION 'Finish your rides and payments first'
            USING ERRCODE = 'VRD02', HINT = array_to_string(v_blockers, ',');
    END IF;

    INSERT INTO public.account_deletion_requests (user_id) VALUES (v_user_id)
    RETURNING id INTO v_request_id;
    INSERT INTO public.account_deletion_events (request_id, from_status, to_status, actor_id)
    VALUES (v_request_id, NULL, 'requested', v_user_id);
    RETURN 'requested';
END;
$$;

-- Cancel the caller's pending request. Returns 'cancelled' (also when repeated).
CREATE FUNCTION public.cancel_account_deletion()
RETURNS text
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_user_id uuid := auth.uid();
    v_request public.account_deletion_requests%ROWTYPE;
BEGIN
    IF v_user_id IS NULL THEN
        RAISE EXCEPTION 'Not signed in' USING ERRCODE = '28000';
    END IF;
    PERFORM 1 FROM public.profiles p WHERE p.id = v_user_id FOR UPDATE;
    SELECT * INTO v_request
    FROM public.account_deletion_requests d
    WHERE d.user_id = v_user_id
    ORDER BY (d.status = 'completed') DESC, d.requested_at DESC, d.id DESC
    LIMIT 1
    FOR UPDATE;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'No deletion request' USING ERRCODE = 'VRD01';
    ELSIF v_request.status = 'completed' THEN
        RAISE EXCEPTION 'This account was already deleted' USING ERRCODE = 'VRD04';
    ELSIF v_request.status = 'cancelled' THEN
        RETURN 'cancelled';
    END IF;

    UPDATE public.account_deletion_requests d SET status = 'cancelled', cancelled_at = now()
    WHERE d.id = v_request.id;
    INSERT INTO public.account_deletion_events (request_id, from_status, to_status, actor_id)
    VALUES (v_request.id, 'requested', 'cancelled', v_user_id);
    RETURN 'cancelled';
END;
$$;

-- Pending deletion requests, oldest first (admins only). Keyset on (requested_at, id).
CREATE FUNCTION public.admin_list_deletion_requests(
    p_limit integer DEFAULT 20,
    p_after_requested_at timestamptz DEFAULT NULL,
    p_after_id uuid DEFAULT NULL
)
RETURNS TABLE (
    request_id uuid,
    user_id uuid,
    display_name text,
    profile_photo_url text,
    account_status text,
    requested_at timestamptz,
    blockers text[],
    is_staff boolean
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
    PERFORM public.require_staff(true);
    IF (p_after_requested_at IS NULL) <> (p_after_id IS NULL) THEN
        RAISE EXCEPTION 'Cursor needs both time and id' USING ERRCODE = 'VRA03';
    END IF;
    RETURN QUERY
    SELECT d.id, p.id, p.display_name, p.profile_photo_url, p.status, d.requested_at,
           public.account_deletion_blockers(p.id),
           EXISTS (SELECT 1 FROM public.admin_roles r WHERE r.user_id = p.id)
    FROM public.account_deletion_requests d
    JOIN public.profiles p ON p.id = d.user_id
    WHERE d.status = 'requested'
      AND (p_after_id IS NULL OR (d.requested_at, d.id) > (p_after_requested_at, p_after_id))
    ORDER BY d.requested_at, d.id
    LIMIT LEAST(GREATEST(COALESCE(p_limit, 20), 1), 50);
END;
$$;

-- Process one pending request (admins only). Returns 'completed'; repeating it on a
-- processed request returns 'completed' without changing anything or writing an audit row.
CREATE FUNCTION public.admin_process_account_deletion(p_request_id uuid, p_reason text)
RETURNS text
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_actor uuid := public.require_staff(true);
    v_reason text := public.require_admin_reason(p_reason);
    v_user_id uuid;
    v_request public.account_deletion_requests%ROWTYPE;
    v_blockers text[];
    v_requests integer;
    v_memberships integer;
    v_notifications integer;
BEGIN
    SELECT d.user_id INTO v_user_id FROM public.account_deletion_requests d WHERE d.id = p_request_id;
    IF v_user_id IS NULL THEN
        RAISE EXCEPTION 'Deletion request not found' USING ERRCODE = 'VRA02';
    END IF;
    -- Lock order: first the rows other workflows lock before the profile (a seat acceptance
    -- locks the request, then the profiles; a staff decision locks the membership, then the
    -- profile), so processing can't deadlock with them; then the profile, then the request,
    -- the same order as request/cancel.
    PERFORM 1 FROM public.ride_requests q
    WHERE q.user_id = v_user_id AND q.status = 'pending' ORDER BY q.id FOR UPDATE;
    PERFORM 1 FROM public.community_members m
    WHERE m.user_id = v_user_id AND m.status IN ('pending', 'active') ORDER BY m.id FOR UPDATE;
    PERFORM 1 FROM public.profiles p WHERE p.id = v_user_id FOR UPDATE;
    SELECT * INTO v_request FROM public.account_deletion_requests d WHERE d.id = p_request_id FOR UPDATE;
    IF v_request.status = 'completed' THEN
        RETURN 'completed';
    ELSIF v_request.status = 'cancelled' THEN
        RAISE EXCEPTION 'This request was cancelled' USING ERRCODE = 'VRA04';
    END IF;
    IF EXISTS (SELECT 1 FROM public.admin_roles r WHERE r.user_id = v_user_id) THEN
        RAISE EXCEPTION 'Staff accounts are managed by the operator' USING ERRCODE = 'VRA05';
    END IF;
    v_blockers := public.account_deletion_blockers(v_user_id);
    IF cardinality(v_blockers) > 0 THEN
        RAISE EXCEPTION 'The user still has rides or payments to finish'
            USING ERRCODE = 'VRD02', HINT = array_to_string(v_blockers, ',');
    END IF;

    UPDATE public.profiles p
    SET display_name = 'Deleted user', profile_photo_url = NULL, status = 'blocked'
    WHERE p.id = v_user_id;
    UPDATE public.user_private_details u SET phone = NULL, upi_id = NULL WHERE u.user_id = v_user_id;

    UPDATE public.ride_requests q SET status = 'cancelled', responded_at = now()
    WHERE q.user_id = v_user_id AND q.status = 'pending';
    GET DIAGNOSTICS v_requests = ROW_COUNT;

    WITH current AS (
        SELECT x.id, x.status FROM public.community_members x
        WHERE x.user_id = v_user_id AND x.status IN ('pending', 'active')
        FOR UPDATE
    ), ended AS (
        UPDATE public.community_members m SET status = 'left', left_at = now()
        FROM current c
        WHERE m.id = c.id
        RETURNING m.id, c.status AS from_status
    )
    INSERT INTO public.community_membership_events (membership_id, from_status, to_status, actor_id)
    SELECT e.id, e.from_status, 'left', v_actor FROM ended e;
    GET DIAGNOSTICS v_memberships = ROW_COUNT;

    DELETE FROM public.notifications n WHERE n.user_id = v_user_id;
    GET DIAGNOSTICS v_notifications = ROW_COUNT;

    UPDATE public.account_deletion_requests d
    SET status = 'completed', processed_at = now(), processed_by = v_actor
    WHERE d.id = p_request_id;
    INSERT INTO public.account_deletion_events (request_id, from_status, to_status, actor_id)
    VALUES (p_request_id, 'requested', 'completed', v_actor);

    PERFORM public.record_admin_action(
        v_actor, 'account_deleted', 'user', v_user_id, v_reason,
        jsonb_build_object('request_id', p_request_id, 'withdrawn_requests', v_requests,
                           'ended_memberships', v_memberships, 'cleared_notifications', v_notifications)
    );
    RETURN 'completed';
END;
$$;

REVOKE ALL ON FUNCTION public.account_deletion_blockers(uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.get_my_account_deletion() FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.request_account_deletion() FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.cancel_account_deletion() FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.admin_list_deletion_requests(integer, timestamptz, uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.admin_process_account_deletion(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_my_account_deletion() TO authenticated;
GRANT EXECUTE ON FUNCTION public.request_account_deletion() TO authenticated;
GRANT EXECUTE ON FUNCTION public.cancel_account_deletion() TO authenticated;
GRANT EXECUTE ON FUNCTION public.admin_list_deletion_requests(integer, timestamptz, uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.admin_process_account_deletion(uuid, text) TO authenticated;
--rollback DROP FUNCTION public.admin_process_account_deletion(uuid, text);
--rollback DROP FUNCTION public.admin_list_deletion_requests(integer, timestamptz, uuid);
--rollback DROP FUNCTION public.cancel_account_deletion();
--rollback DROP FUNCTION public.request_account_deletion();
--rollback DROP FUNCTION public.get_my_account_deletion();
--rollback DROP FUNCTION public.account_deletion_blockers(uuid);
