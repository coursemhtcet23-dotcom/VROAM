--liquibase formatted sql

-- Task 11: admin and community operations.
--
--   * Authorization comes only from admin_roles, and only for a staff member whose own
--     profile is active. Roles: 'moderator' reviews restricted membership requests and user
--     reports and reads the audit log; 'admin' can also create, edit and archive communities
--     and change a user's account status. No function grants or removes a role: roles are
--     bootstrapped by the operator in the Supabase SQL editor (liquibase/README.md), so an
--     ordinary user can never assign one and a client payload can never widen one.
--   * admin_actions is the audit trail, never an authorization source. Every admin mutation
--     writes its audit row (actor, action, target, reason, timestamp) in the same
--     transaction as the change, so a refused or rolled-back change leaves no audit row and
--     an audited change always happened. A repeated call that changes nothing writes none.
--     Audit rows are append-only (a trigger refuses UPDATE and DELETE).
--   * Clients get no table privileges on admin_roles, admin_actions or reports; staff read
--     and write them only through the functions below. Admin screens show display names
--     and photos, never phone numbers, UPI IDs or email addresses.
--   * Account status (profiles.status): a 'suspended' or 'blocked' user cannot start
--     anything new: join or request a community, post a ride, request a seat or be given
--     one. Everything they already have keeps working (leaving, fares, paying, confirming),
--     so money already owed can still be settled, and nothing is deleted.
--   * Error codes: VRA01 not staff, or the caller's role can't do this; VRA02 target not
--     found; VRA03 invalid input (including a missing reason); VRA04 not allowed in the
--     target's current state; VRA05 you can't change your own or another staff member's
--     account; VRA06 a community with this name already exists; VRA07 audit rows are
--     append-only; VRU01 your own account is restricted; VRU02 the other person's account is
--     restricted. 28000 when not signed in.

--changeset vroam:039-admin-privileges-and-audit-retention splitStatements:false
--comment: Remove client table privileges on admin_roles, admin_actions and reports; make audit rows append-only; add the indexes the admin lists page with.
REVOKE ALL ON public.admin_roles FROM anon, authenticated;
REVOKE ALL ON public.admin_actions FROM anon, authenticated;
REVOKE ALL ON public.reports FROM anon, authenticated;

CREATE INDEX admin_actions_created_idx ON public.admin_actions (created_at DESC, id DESC);
CREATE INDEX community_members_pending_idx ON public.community_members (joined_at, id)
    WHERE status = 'pending';

CREATE FUNCTION public.prevent_admin_action_changes()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
    RAISE EXCEPTION 'Audit records are append-only' USING ERRCODE = 'VRA07';
END;
$$;
REVOKE ALL ON FUNCTION public.prevent_admin_action_changes() FROM PUBLIC, anon, authenticated;

CREATE TRIGGER admin_actions_append_only BEFORE UPDATE OR DELETE ON public.admin_actions
FOR EACH ROW EXECUTE FUNCTION public.prevent_admin_action_changes();
--rollback DROP TRIGGER admin_actions_append_only ON public.admin_actions;
--rollback DROP FUNCTION public.prevent_admin_action_changes();
--rollback DROP INDEX public.community_members_pending_idx;
--rollback DROP INDEX public.admin_actions_created_idx;
--rollback GRANT ALL ON public.admin_roles TO anon, authenticated;
--rollback GRANT ALL ON public.admin_actions TO anon, authenticated;
--rollback GRANT ALL ON public.reports TO anon, authenticated;

--changeset vroam:040-account-status-enforcement splitStatements:false
--comment: A suspended or blocked account can't start anything new: join or request a community, post a ride, request a seat or be given one. Enforced by triggers, so every path (including the existing workflow functions) is covered. Posting a ride is covered by the ride_members trigger: create_ride inserts the creator's seat in the same transaction.
CREATE FUNCTION public.ensure_accounts_active()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_users uuid[];
    v_restricted uuid;
BEGIN
    IF TG_TABLE_NAME = 'community_members' THEN
        -- Only a change into pending/active is a new action; leaving or a repeat is not.
        IF NEW.status NOT IN ('pending', 'active')
           OR (TG_OP = 'UPDATE' AND OLD.status = NEW.status) THEN
            RETURN NEW;
        END IF;
        v_users := ARRAY[NEW.user_id];
    ELSE
        -- ride_requests and ride_members (including the creator's own seat when a ride is
        -- posted): the rider and the ride's host must both be active.
        v_users := ARRAY[NEW.user_id, (SELECT r.creator_id FROM public.rides r WHERE r.id = NEW.ride_id)];
    END IF;

    -- Lock first, then read in a new statement: a status change either waits for this action
    -- or has committed, and the read below (a fresh snapshot) sees it.
    PERFORM 1 FROM public.profiles p WHERE p.id = ANY (v_users) ORDER BY p.id FOR SHARE;
    SELECT p.id INTO v_restricted
    FROM public.profiles p
    WHERE p.id = ANY (v_users) AND p.status <> 'active'
    ORDER BY (p.id = auth.uid()) DESC
    LIMIT 1;

    IF v_restricted IS NULL THEN
        RETURN NEW;
    ELSIF v_restricted = auth.uid() THEN
        RAISE EXCEPTION 'Your account is restricted' USING ERRCODE = 'VRU01';
    ELSE
        RAISE EXCEPTION 'The other account is restricted' USING ERRCODE = 'VRU02';
    END IF;
END;
$$;
REVOKE ALL ON FUNCTION public.ensure_accounts_active() FROM PUBLIC, anon, authenticated;

CREATE TRIGGER community_members_accounts_active
BEFORE INSERT OR UPDATE OF status ON public.community_members
FOR EACH ROW EXECUTE FUNCTION public.ensure_accounts_active();
CREATE TRIGGER ride_requests_accounts_active BEFORE INSERT ON public.ride_requests
FOR EACH ROW EXECUTE FUNCTION public.ensure_accounts_active();
CREATE TRIGGER ride_members_accounts_active BEFORE INSERT ON public.ride_members
FOR EACH ROW EXECUTE FUNCTION public.ensure_accounts_active();
--rollback DROP TRIGGER ride_members_accounts_active ON public.ride_members;
--rollback DROP TRIGGER ride_requests_accounts_active ON public.ride_requests;
--rollback DROP TRIGGER community_members_accounts_active ON public.community_members;
--rollback DROP FUNCTION public.ensure_accounts_active();

--changeset vroam:041-admin-functions splitStatements:false
--comment: Staff role checks, the audit writer, and the admin functions for membership requests, communities, user status, reports and the audit log.

-- The caller's effective staff role: null unless they hold one and their profile is active.
CREATE FUNCTION public.staff_role_of(p_user_id uuid)
RETURNS text
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
    SELECT r.role
    FROM public.admin_roles r
    JOIN public.profiles p ON p.id = r.user_id
    WHERE r.user_id = p_user_id AND p.status = 'active';
$$;

-- Returns the caller's id if they may act; locks their role row so it can't be removed
-- while the action runs. p_admin_only: true for admin-only actions.
CREATE FUNCTION public.require_staff(p_admin_only boolean)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_user_id uuid := auth.uid();
    v_role text;
BEGIN
    IF v_user_id IS NULL THEN
        RAISE EXCEPTION 'Not signed in' USING ERRCODE = '28000';
    END IF;
    SELECT r.role INTO v_role
    FROM public.admin_roles r
    JOIN public.profiles p ON p.id = r.user_id
    WHERE r.user_id = v_user_id AND p.status = 'active'
    FOR SHARE OF r;
    IF v_role IS NULL OR (p_admin_only AND v_role <> 'admin') THEN
        RAISE EXCEPTION 'Not authorized' USING ERRCODE = 'VRA01';
    END IF;
    RETURN v_user_id;
END;
$$;

-- Every admin mutation needs a reason: trimmed, 1-500 characters.
CREATE FUNCTION public.require_admin_reason(p_reason text)
RETURNS text
LANGUAGE plpgsql
IMMUTABLE
SET search_path = ''
AS $$
DECLARE
    v_reason text := btrim(COALESCE(p_reason, ''));
BEGIN
    IF length(v_reason) NOT BETWEEN 1 AND 500 THEN
        RAISE EXCEPTION 'A reason of 1-500 characters is required' USING ERRCODE = 'VRA03';
    END IF;
    RETURN v_reason;
END;
$$;

CREATE FUNCTION public.record_admin_action(
    p_actor uuid,
    p_action text,
    p_target_type text,
    p_target_id uuid,
    p_reason text,
    p_metadata jsonb
)
RETURNS void
LANGUAGE sql
SECURITY DEFINER
SET search_path = ''
AS $$
    INSERT INTO public.admin_actions (admin_user_id, action_type, target_type, target_id, reason, metadata)
    VALUES (p_actor, p_action, p_target_type, p_target_id, p_reason, COALESCE(p_metadata, '{}'::jsonb));
$$;

-- Validated community fields; raises VRA03 for anything the form should have caught.
CREATE FUNCTION public.validate_community_fields(
    p_name text,
    p_type text,
    p_description text,
    p_access_type text
)
RETURNS TABLE (name text, type text, description text, access_type text)
LANGUAGE plpgsql
IMMUTABLE
SET search_path = ''
AS $$
DECLARE
    v_name text := btrim(COALESCE(p_name, ''));
    v_description text := NULLIF(btrim(COALESCE(p_description, '')), '');
BEGIN
    IF length(v_name) NOT BETWEEN 1 AND 80 THEN
        RAISE EXCEPTION 'Name must be 1-80 characters' USING ERRCODE = 'VRA03';
    END IF;
    IF p_type IS NULL OR p_type NOT IN ('college', 'batch', 'locality', 'transit', 'airport', 'activity', 'company', 'other') THEN
        RAISE EXCEPTION 'Unknown community type' USING ERRCODE = 'VRA03';
    END IF;
    IF length(COALESCE(v_description, '')) > 500 THEN
        RAISE EXCEPTION 'Description must be at most 500 characters' USING ERRCODE = 'VRA03';
    END IF;
    IF p_access_type IS NULL OR p_access_type NOT IN ('open', 'restricted') THEN
        RAISE EXCEPTION 'Access must be open or restricted' USING ERRCODE = 'VRA03';
    END IF;
    RETURN QUERY SELECT v_name, p_type, v_description, p_access_type;
END;
$$;

-- Approves (pending -> active) one restricted-community request in the same transaction as
-- its membership event, notification and audit row. Used by admin_decide_membership and when
-- a restricted community is made open.
CREATE FUNCTION public.apply_membership_decision(
    p_actor uuid,
    p_membership_id uuid,
    p_approve boolean,
    p_reason text,
    p_metadata jsonb
)
RETURNS text
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_target text := CASE WHEN p_approve THEN 'active' ELSE 'rejected' END;
    v_user_id uuid;
    v_community_id uuid;
    v_community_name text;
BEGIN
    UPDATE public.community_members m
    SET status = v_target, joined_at = CASE WHEN p_approve THEN now() ELSE m.joined_at END
    WHERE m.id = p_membership_id AND m.status = 'pending'
    RETURNING m.user_id, m.community_id INTO v_user_id, v_community_id;
    IF v_user_id IS NULL THEN
        RAISE EXCEPTION 'This request was already decided' USING ERRCODE = 'VRA04';
    END IF;
    SELECT c.name INTO v_community_name FROM public.communities c WHERE c.id = v_community_id;

    INSERT INTO public.community_membership_events (membership_id, from_status, to_status, actor_id)
    VALUES (p_membership_id, 'pending', v_target, p_actor);

    INSERT INTO public.notifications (user_id, type, title, message, entity_type, entity_id)
    VALUES (
        v_user_id,
        CASE WHEN p_approve THEN 'membership_approved' ELSE 'membership_rejected' END,
        CASE WHEN p_approve THEN 'Community request approved' ELSE 'Community request declined' END,
        CASE WHEN p_approve
            THEN 'You''re now a member of ' || v_community_name || '.'
            ELSE 'Your request to join ' || v_community_name || ' wasn''t approved.'
        END,
        'community', v_community_id
    );

    PERFORM public.record_admin_action(
        p_actor,
        CASE WHEN p_approve THEN 'membership_approved' ELSE 'membership_rejected' END,
        'community_member', p_membership_id, p_reason,
        jsonb_build_object('community_id', v_community_id, 'user_id', v_user_id,
                           'from', 'pending', 'to', v_target) || COALESCE(p_metadata, '{}'::jsonb)
    );
    RETURN v_target;
END;
$$;

-- ---------------------------------------------------------------------------------------
-- Client functions
-- ---------------------------------------------------------------------------------------

-- The signed-in user's own account status and effective staff role (null for most users).
CREATE FUNCTION public.get_my_account_access()
RETURNS TABLE (account_status text, staff_role text)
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
    SELECT p.status, public.staff_role_of(p.id)
    FROM public.profiles p
    WHERE p.id = v_user_id;
END;
$$;

-- Pending requests to join active restricted communities, oldest first (moderator+).
-- Keyset pagination: pass the last row's requested_at and membership_id. p_limit 1..50.
CREATE FUNCTION public.admin_list_membership_requests(
    p_limit integer DEFAULT 20,
    p_after_requested_at timestamptz DEFAULT NULL,
    p_after_id uuid DEFAULT NULL
)
RETURNS TABLE (
    membership_id uuid,
    community_id uuid,
    community_name text,
    user_id uuid,
    display_name text,
    profile_photo_url text,
    account_status text,
    requested_at timestamptz
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
    PERFORM public.require_staff(false);
    IF (p_after_requested_at IS NULL) <> (p_after_id IS NULL) THEN
        RAISE EXCEPTION 'Cursor needs both time and id' USING ERRCODE = 'VRA03';
    END IF;
    RETURN QUERY
    SELECT m.id, c.id, c.name, p.id, p.display_name, p.profile_photo_url, p.status, m.joined_at
    FROM public.community_members m
    JOIN public.communities c ON c.id = m.community_id
    JOIN public.profiles p ON p.id = m.user_id
    WHERE m.status = 'pending'
      AND c.status = 'active'
      AND (p_after_id IS NULL OR (m.joined_at, m.id) > (p_after_requested_at, p_after_id))
    ORDER BY m.joined_at, m.id
    LIMIT LEAST(GREATEST(COALESCE(p_limit, 20), 1), 50);
END;
$$;

-- Approve or decline one pending request (moderator+). Repeating the same decision returns
-- the current status without a second event, notification or audit row.
CREATE FUNCTION public.admin_decide_membership(p_membership_id uuid, p_approve boolean, p_reason text)
RETURNS text
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_actor uuid := public.require_staff(false);
    v_reason text := public.require_admin_reason(p_reason);
    v_member public.community_members%ROWTYPE;
    v_community_status text;
    v_target text := CASE WHEN p_approve THEN 'active' ELSE 'rejected' END;
BEGIN
    IF p_approve IS NULL THEN
        RAISE EXCEPTION 'Choose approve or decline' USING ERRCODE = 'VRA03';
    END IF;
    SELECT * INTO v_member FROM public.community_members m WHERE m.id = p_membership_id FOR UPDATE;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'Request not found' USING ERRCODE = 'VRA02';
    END IF;
    IF v_member.status = v_target THEN
        RETURN v_target;
    ELSIF v_member.status <> 'pending' THEN
        RAISE EXCEPTION 'This request was already decided' USING ERRCODE = 'VRA04';
    END IF;
    SELECT c.status INTO v_community_status
    FROM public.communities c WHERE c.id = v_member.community_id FOR SHARE;
    IF v_community_status <> 'active' THEN
        RAISE EXCEPTION 'This community is archived' USING ERRCODE = 'VRA04';
    END IF;
    -- An approval for a restricted account is refused by the account-status trigger (VRU02).
    RETURN public.apply_membership_decision(v_actor, p_membership_id, p_approve, v_reason, NULL);
END;
$$;

-- Communities of any status with member counts (admin). p_status: 'active', 'archived' or
-- null for both. Alphabetical keyset pagination; p_limit 1..50.
CREATE FUNCTION public.admin_list_communities(
    p_status text DEFAULT NULL,
    p_limit integer DEFAULT 30,
    p_after_name text DEFAULT NULL,
    p_after_id uuid DEFAULT NULL
)
RETURNS TABLE (
    id uuid,
    name text,
    type text,
    description text,
    access_type text,
    status text,
    active_member_count bigint,
    pending_request_count bigint,
    created_at timestamptz,
    updated_at timestamptz
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
    PERFORM public.require_staff(true);
    IF p_status IS NOT NULL AND p_status NOT IN ('active', 'archived') THEN
        RAISE EXCEPTION 'Unknown status' USING ERRCODE = 'VRA03';
    END IF;
    IF (p_after_name IS NULL) <> (p_after_id IS NULL) THEN
        RAISE EXCEPTION 'Cursor needs both name and id' USING ERRCODE = 'VRA03';
    END IF;
    RETURN QUERY
    SELECT c.id, c.name, c.type, c.description, c.access_type, c.status,
           (SELECT count(*) FROM public.community_members m
            WHERE m.community_id = c.id AND m.status = 'active'),
           (SELECT count(*) FROM public.community_members m
            WHERE m.community_id = c.id AND m.status = 'pending'),
           c.created_at, c.updated_at
    FROM public.communities c
    WHERE (p_status IS NULL OR c.status = p_status)
      AND (p_after_id IS NULL OR (c.name, c.id) > (p_after_name, p_after_id))
    ORDER BY c.name, c.id
    LIMIT LEAST(GREATEST(COALESCE(p_limit, 30), 1), 50);
END;
$$;

-- Create a community (admin). p_request_key makes a retry after a lost response return the
-- community the first call created instead of failing as a duplicate.
CREATE FUNCTION public.admin_create_community(
    p_request_key uuid,
    p_name text,
    p_type text,
    p_description text,
    p_access_type text,
    p_reason text
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_actor uuid := public.require_staff(true);
    v_reason text := public.require_admin_reason(p_reason);
    v_fields record;
    v_id uuid;
BEGIN
    IF p_request_key IS NULL THEN
        RAISE EXCEPTION 'A request key is required' USING ERRCODE = 'VRA03';
    END IF;
    SELECT * INTO v_fields FROM public.validate_community_fields(p_name, p_type, p_description, p_access_type);

    -- Serializes creates with the same key or name, so neither check can race.
    PERFORM pg_advisory_xact_lock(hashtext('vroam:community-create'));

    SELECT a.target_id INTO v_id
    FROM public.admin_actions a
    WHERE a.admin_user_id = v_actor
      AND a.action_type = 'community_created'
      AND a.metadata ->> 'request_key' = p_request_key::text;
    IF v_id IS NOT NULL THEN
        RETURN v_id;
    END IF;

    IF EXISTS (SELECT 1 FROM public.communities c WHERE lower(c.name) = lower(v_fields.name)) THEN
        RAISE EXCEPTION 'A community with this name already exists' USING ERRCODE = 'VRA06';
    END IF;

    INSERT INTO public.communities (name, type, description, access_type, status, created_by)
    VALUES (v_fields.name, v_fields.type, v_fields.description, v_fields.access_type, 'active', v_actor)
    RETURNING id INTO v_id;

    PERFORM public.record_admin_action(
        v_actor, 'community_created', 'community', v_id, v_reason,
        jsonb_build_object('request_key', p_request_key, 'name', v_fields.name, 'type', v_fields.type,
                           'access_type', v_fields.access_type)
    );
    RETURN v_id;
END;
$$;

-- Edit an active community (admin). Saving unchanged fields writes nothing. Making a
-- restricted community open approves its pending requests (decision log #8), each with its
-- own event, notification and audit row; requests from restricted accounts stay pending.
-- Returns the number of requests approved that way.
CREATE FUNCTION public.admin_update_community(
    p_community_id uuid,
    p_name text,
    p_type text,
    p_description text,
    p_access_type text,
    p_reason text
)
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_actor uuid := public.require_staff(true);
    v_reason text := public.require_admin_reason(p_reason);
    v_fields record;
    v_old public.communities%ROWTYPE;
    v_before jsonb := '{}'::jsonb;
    v_after jsonb := '{}'::jsonb;
    v_member uuid;
    v_approved integer := 0;
BEGIN
    SELECT * INTO v_fields FROM public.validate_community_fields(p_name, p_type, p_description, p_access_type);
    PERFORM pg_advisory_xact_lock(hashtext('vroam:community-create'));
    SELECT * INTO v_old FROM public.communities c WHERE c.id = p_community_id FOR UPDATE;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'Community not found' USING ERRCODE = 'VRA02';
    END IF;
    IF v_old.status <> 'active' THEN
        RAISE EXCEPTION 'Archived communities can''t be edited' USING ERRCODE = 'VRA04';
    END IF;
    IF lower(v_fields.name) <> lower(v_old.name) AND EXISTS (
        SELECT 1 FROM public.communities c
        WHERE c.id <> p_community_id AND lower(c.name) = lower(v_fields.name)
    ) THEN
        RAISE EXCEPTION 'A community with this name already exists' USING ERRCODE = 'VRA06';
    END IF;

    IF v_fields.name IS DISTINCT FROM v_old.name THEN
        v_before := v_before || jsonb_build_object('name', v_old.name);
        v_after := v_after || jsonb_build_object('name', v_fields.name);
    END IF;
    IF v_fields.type IS DISTINCT FROM v_old.type THEN
        v_before := v_before || jsonb_build_object('type', v_old.type);
        v_after := v_after || jsonb_build_object('type', v_fields.type);
    END IF;
    IF v_fields.description IS DISTINCT FROM v_old.description THEN
        v_before := v_before || jsonb_build_object('description', v_old.description);
        v_after := v_after || jsonb_build_object('description', v_fields.description);
    END IF;
    IF v_fields.access_type IS DISTINCT FROM v_old.access_type THEN
        v_before := v_before || jsonb_build_object('access_type', v_old.access_type);
        v_after := v_after || jsonb_build_object('access_type', v_fields.access_type);
    END IF;
    IF v_after = '{}'::jsonb THEN
        RETURN 0;
    END IF;

    UPDATE public.communities c
    SET name = v_fields.name, type = v_fields.type, description = v_fields.description,
        access_type = v_fields.access_type
    WHERE c.id = p_community_id;
    PERFORM public.record_admin_action(
        v_actor, 'community_updated', 'community', p_community_id, v_reason,
        jsonb_build_object('before', v_before, 'after', v_after)
    );

    IF v_old.access_type = 'restricted' AND v_fields.access_type = 'open' THEN
        FOR v_member IN
            SELECT m.id
            FROM public.community_members m
            JOIN public.profiles p ON p.id = m.user_id
            WHERE m.community_id = p_community_id AND m.status = 'pending' AND p.status = 'active'
            ORDER BY m.joined_at, m.id
            FOR UPDATE OF m
        LOOP
            PERFORM public.apply_membership_decision(
                v_actor, v_member, true, v_reason, jsonb_build_object('via', 'community_opened')
            );
            v_approved := v_approved + 1;
        END LOOP;
    END IF;
    RETURN v_approved;
END;
$$;

-- Archive a community (admin). It disappears from browsing and feeds and can't be joined;
-- memberships, rides and history are kept. Archiving again returns without a new audit row.
CREATE FUNCTION public.admin_archive_community(p_community_id uuid, p_reason text)
RETURNS text
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_actor uuid := public.require_staff(true);
    v_reason text := public.require_admin_reason(p_reason);
    v_status text;
BEGIN
    SELECT c.status INTO v_status FROM public.communities c WHERE c.id = p_community_id FOR UPDATE;
    IF v_status IS NULL THEN
        RAISE EXCEPTION 'Community not found' USING ERRCODE = 'VRA02';
    ELSIF v_status = 'archived' THEN
        RETURN v_status;
    END IF;
    UPDATE public.communities c SET status = 'archived' WHERE c.id = p_community_id;
    PERFORM public.record_admin_action(
        v_actor, 'community_archived', 'community', p_community_id, v_reason,
        jsonb_build_object('from', 'active', 'to', 'archived')
    );
    RETURN 'archived';
END;
$$;

-- Users by display name (admin): public profile fields, account status and staff role only.
-- p_query matches anywhere in the name (case-insensitive); p_status filters by account
-- status. Alphabetical keyset pagination; p_limit 1..50.
CREATE FUNCTION public.admin_list_users(
    p_query text DEFAULT NULL,
    p_status text DEFAULT NULL,
    p_limit integer DEFAULT 20,
    p_after_name text DEFAULT NULL,
    p_after_id uuid DEFAULT NULL
)
RETURNS TABLE (
    user_id uuid,
    display_name text,
    profile_photo_url text,
    account_status text,
    staff_role text,
    created_at timestamptz
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_query text := NULLIF(btrim(COALESCE(p_query, '')), '');
    v_pattern text;
BEGIN
    PERFORM public.require_staff(true);
    IF p_status IS NOT NULL AND p_status NOT IN ('active', 'suspended', 'blocked') THEN
        RAISE EXCEPTION 'Unknown status' USING ERRCODE = 'VRA03';
    END IF;
    IF length(COALESCE(v_query, '')) > 80 THEN
        RAISE EXCEPTION 'Search must be at most 80 characters' USING ERRCODE = 'VRA03';
    END IF;
    IF (p_after_name IS NULL) <> (p_after_id IS NULL) THEN
        RAISE EXCEPTION 'Cursor needs both name and id' USING ERRCODE = 'VRA03';
    END IF;
    v_pattern := '%' || replace(replace(replace(COALESCE(v_query, ''), '\', '\\'), '%', '\%'), '_', '\_') || '%';
    RETURN QUERY
    SELECT p.id, p.display_name, p.profile_photo_url, p.status, r.role, p.created_at
    FROM public.profiles p
    LEFT JOIN public.admin_roles r ON r.user_id = p.id
    WHERE (v_query IS NULL OR p.display_name ILIKE v_pattern)
      AND (p_status IS NULL OR p.status = p_status)
      AND (p_after_id IS NULL OR (p.display_name, p.id) > (p_after_name, p_after_id))
    ORDER BY p.display_name, p.id
    LIMIT LEAST(GREATEST(COALESCE(p_limit, 20), 1), 50);
END;
$$;

-- Suspend, block or reinstate a user (admin). Staff accounts, the admin's own included, can't
-- be changed here (roles and staff accounts are managed by the operator). Setting the current status again
-- returns without a new audit row. Nothing is deleted.
CREATE FUNCTION public.admin_set_user_status(p_user_id uuid, p_status text, p_reason text)
RETURNS text
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_actor uuid := public.require_staff(true);
    v_reason text := public.require_admin_reason(p_reason);
    v_current text;
BEGIN
    IF p_status IS NULL OR p_status NOT IN ('active', 'suspended', 'blocked') THEN
        RAISE EXCEPTION 'Unknown status' USING ERRCODE = 'VRA03';
    END IF;
    SELECT p.status INTO v_current FROM public.profiles p WHERE p.id = p_user_id FOR UPDATE;
    IF v_current IS NULL THEN
        RAISE EXCEPTION 'User not found' USING ERRCODE = 'VRA02';
    END IF;
    -- Covers the caller's own account too: every caller here holds a role.
    IF EXISTS (SELECT 1 FROM public.admin_roles r WHERE r.user_id = p_user_id) THEN
        RAISE EXCEPTION 'Staff accounts are managed by the operator' USING ERRCODE = 'VRA05';
    END IF;
    IF v_current = p_status THEN
        RETURN v_current;
    END IF;
    UPDATE public.profiles p SET status = p_status WHERE p.id = p_user_id;
    PERFORM public.record_admin_action(
        v_actor, 'user_status_changed', 'user', p_user_id, v_reason,
        jsonb_build_object('from', v_current, 'to', p_status)
    );
    RETURN p_status;
END;
$$;

-- User reports, newest first (moderator+). p_status filters; keyset on (created_at, id).
CREATE FUNCTION public.admin_list_reports(
    p_status text DEFAULT NULL,
    p_limit integer DEFAULT 20,
    p_before_created_at timestamptz DEFAULT NULL,
    p_before_id uuid DEFAULT NULL
)
RETURNS TABLE (
    report_id uuid,
    reporter_id uuid,
    reporter_name text,
    reported_user_id uuid,
    reported_user_name text,
    reported_user_status text,
    ride_id uuid,
    ride_origin text,
    ride_destination text,
    reason text,
    description text,
    status text,
    created_at timestamptz,
    resolved_at timestamptz
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
    PERFORM public.require_staff(false);
    IF p_status IS NOT NULL AND p_status NOT IN ('open', 'reviewing', 'resolved', 'dismissed') THEN
        RAISE EXCEPTION 'Unknown status' USING ERRCODE = 'VRA03';
    END IF;
    IF (p_before_created_at IS NULL) <> (p_before_id IS NULL) THEN
        RAISE EXCEPTION 'Cursor needs both time and id' USING ERRCODE = 'VRA03';
    END IF;
    RETURN QUERY
    SELECT rp.id, rp.reporter_id, reporter.display_name, rp.reported_user_id, reported.display_name,
           reported.status, rp.ride_id, ride.origin, ride.destination, rp.reason, rp.description,
           rp.status, rp.created_at, rp.resolved_at
    FROM public.reports rp
    JOIN public.profiles reporter ON reporter.id = rp.reporter_id
    JOIN public.profiles reported ON reported.id = rp.reported_user_id
    LEFT JOIN public.rides ride ON ride.id = rp.ride_id
    WHERE (p_status IS NULL OR rp.status = p_status)
      AND (p_before_id IS NULL OR (rp.created_at, rp.id) < (p_before_created_at, p_before_id))
    ORDER BY rp.created_at DESC, rp.id DESC
    LIMIT LEAST(GREATEST(COALESCE(p_limit, 20), 1), 50);
END;
$$;

-- Move a report along open -> reviewing -> resolved/dismissed (moderator+). open may go
-- straight to resolved or dismissed; resolved and dismissed are final. Repeating the current
-- status returns without a new audit row.
CREATE FUNCTION public.admin_update_report(p_report_id uuid, p_status text, p_reason text)
RETURNS text
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_actor uuid := public.require_staff(false);
    v_reason text := public.require_admin_reason(p_reason);
    v_current text;
BEGIN
    IF p_status IS NULL OR p_status NOT IN ('reviewing', 'resolved', 'dismissed') THEN
        RAISE EXCEPTION 'Unknown status' USING ERRCODE = 'VRA03';
    END IF;
    SELECT rp.status INTO v_current FROM public.reports rp WHERE rp.id = p_report_id FOR UPDATE;
    IF v_current IS NULL THEN
        RAISE EXCEPTION 'Report not found' USING ERRCODE = 'VRA02';
    END IF;
    IF v_current = p_status THEN
        RETURN v_current;
    END IF;
    IF v_current IN ('resolved', 'dismissed') THEN
        RAISE EXCEPTION 'This report is already %', v_current USING ERRCODE = 'VRA04';
    END IF;
    UPDATE public.reports rp
    SET status = p_status,
        resolved_at = CASE WHEN p_status IN ('resolved', 'dismissed') THEN now() ELSE NULL END
    WHERE rp.id = p_report_id;
    PERFORM public.record_admin_action(
        v_actor, 'report_' || p_status, 'report', p_report_id, v_reason,
        jsonb_build_object('from', v_current, 'to', p_status)
    );
    RETURN p_status;
END;
$$;

-- The audit log, newest first (moderator+), optionally for one target. target_label names
-- the community, user, member or report the action was about.
CREATE FUNCTION public.admin_list_actions(
    p_target_type text DEFAULT NULL,
    p_target_id uuid DEFAULT NULL,
    p_limit integer DEFAULT 20,
    p_before_created_at timestamptz DEFAULT NULL,
    p_before_id uuid DEFAULT NULL
)
RETURNS TABLE (
    action_id uuid,
    admin_user_id uuid,
    admin_name text,
    action_type text,
    target_type text,
    target_id uuid,
    target_label text,
    reason text,
    metadata jsonb,
    created_at timestamptz
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
    PERFORM public.require_staff(false);
    IF (p_before_created_at IS NULL) <> (p_before_id IS NULL) THEN
        RAISE EXCEPTION 'Cursor needs both time and id' USING ERRCODE = 'VRA03';
    END IF;
    RETURN QUERY
    SELECT a.id, a.admin_user_id, actor.display_name, a.action_type, a.target_type, a.target_id,
           CASE a.target_type
               WHEN 'community' THEN (SELECT c.name FROM public.communities c WHERE c.id = a.target_id)
               WHEN 'user' THEN (SELECT p.display_name FROM public.profiles p WHERE p.id = a.target_id)
               WHEN 'community_member' THEN (
                   SELECT p.display_name || ' · ' || c.name
                   FROM public.community_members m
                   JOIN public.profiles p ON p.id = m.user_id
                   JOIN public.communities c ON c.id = m.community_id
                   WHERE m.id = a.target_id)
               WHEN 'report' THEN (
                   SELECT 'Report about ' || p.display_name
                   FROM public.reports rp JOIN public.profiles p ON p.id = rp.reported_user_id
                   WHERE rp.id = a.target_id)
           END,
           a.reason, a.metadata, a.created_at
    FROM public.admin_actions a
    JOIN public.profiles actor ON actor.id = a.admin_user_id
    WHERE (p_target_type IS NULL OR a.target_type = p_target_type)
      AND (p_target_id IS NULL OR a.target_id = p_target_id)
      AND (p_before_id IS NULL OR (a.created_at, a.id) < (p_before_created_at, p_before_id))
    ORDER BY a.created_at DESC, a.id DESC
    LIMIT LEAST(GREATEST(COALESCE(p_limit, 20), 1), 50);
END;
$$;

-- Internal helpers: no client may call them.
REVOKE ALL ON FUNCTION public.staff_role_of(uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.require_staff(boolean) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.require_admin_reason(text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.record_admin_action(uuid, text, text, uuid, text, jsonb) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.validate_community_fields(text, text, text, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.apply_membership_decision(uuid, uuid, boolean, text, jsonb) FROM PUBLIC, anon, authenticated;

-- Client functions: signed-in users only; each checks the caller's role itself.
REVOKE ALL ON FUNCTION public.get_my_account_access() FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.admin_list_membership_requests(integer, timestamptz, uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.admin_decide_membership(uuid, boolean, text) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.admin_list_communities(text, integer, text, uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.admin_create_community(uuid, text, text, text, text, text) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.admin_update_community(uuid, text, text, text, text, text) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.admin_archive_community(uuid, text) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.admin_list_users(text, text, integer, text, uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.admin_set_user_status(uuid, text, text) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.admin_list_reports(text, integer, timestamptz, uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.admin_update_report(uuid, text, text) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.admin_list_actions(text, uuid, integer, timestamptz, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_my_account_access() TO authenticated;
GRANT EXECUTE ON FUNCTION public.admin_list_membership_requests(integer, timestamptz, uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.admin_decide_membership(uuid, boolean, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.admin_list_communities(text, integer, text, uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.admin_create_community(uuid, text, text, text, text, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.admin_update_community(uuid, text, text, text, text, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.admin_archive_community(uuid, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.admin_list_users(text, text, integer, text, uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.admin_set_user_status(uuid, text, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.admin_list_reports(text, integer, timestamptz, uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.admin_update_report(uuid, text, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.admin_list_actions(text, uuid, integer, timestamptz, uuid) TO authenticated;
--rollback DROP FUNCTION public.admin_list_actions(text, uuid, integer, timestamptz, uuid);
--rollback DROP FUNCTION public.admin_update_report(uuid, text, text);
--rollback DROP FUNCTION public.admin_list_reports(text, integer, timestamptz, uuid);
--rollback DROP FUNCTION public.admin_set_user_status(uuid, text, text);
--rollback DROP FUNCTION public.admin_list_users(text, text, integer, text, uuid);
--rollback DROP FUNCTION public.admin_archive_community(uuid, text);
--rollback DROP FUNCTION public.admin_update_community(uuid, text, text, text, text, text);
--rollback DROP FUNCTION public.admin_create_community(uuid, text, text, text, text, text);
--rollback DROP FUNCTION public.admin_list_communities(text, integer, text, uuid);
--rollback DROP FUNCTION public.admin_decide_membership(uuid, boolean, text);
--rollback DROP FUNCTION public.admin_list_membership_requests(integer, timestamptz, uuid);
--rollback DROP FUNCTION public.get_my_account_access();
--rollback DROP FUNCTION public.apply_membership_decision(uuid, uuid, boolean, text, jsonb);
--rollback DROP FUNCTION public.validate_community_fields(text, text, text, text);
--rollback DROP FUNCTION public.record_admin_action(uuid, text, text, uuid, text, jsonb);
--rollback DROP FUNCTION public.require_admin_reason(text);
--rollback DROP FUNCTION public.require_staff(boolean);
--rollback DROP FUNCTION public.staff_role_of(uuid);
