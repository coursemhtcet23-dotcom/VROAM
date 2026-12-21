--liquibase formatted sql

-- Task 03: community discovery and membership.
--
-- Access model:
--   * communities: signed-in users may read active communities (public columns only).
--   * community_members: signed-in users may read only their own membership rows.
--   * No client role may INSERT/UPDATE/DELETE either table. Joining and leaving go through
--     the SECURITY DEFINER functions below, which act only for auth.uid() and decide the
--     resulting status on the server (open -> active, restricted -> pending), so a client
--     can never make itself an active member of a restricted community or write for
--     another user. Admin approval/rejection/removal is Task 11.
--   * Every status change is appended to community_membership_events, so leave/rejoin keeps
--     its history even though community_members holds one row per (community, user).
--   * anon gets nothing.

--changeset vroam:012-community-membership-events
--comment: Append-only history of membership status changes (joined, requested, left, rejoined). community_members keeps the current state in one row per (community_id, user_id); this table keeps earlier periods that a rejoin would otherwise overwrite.
CREATE TABLE public.community_membership_events (
    id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    membership_id uuid NOT NULL REFERENCES public.community_members(id) ON DELETE RESTRICT,
    from_status text CHECK (from_status IN ('pending', 'active', 'rejected', 'left', 'removed')),
    to_status text NOT NULL CHECK (to_status IN ('pending', 'active', 'rejected', 'left', 'removed')),
    actor_id uuid REFERENCES public.profiles(id) ON DELETE RESTRICT,
    created_at timestamptz NOT NULL DEFAULT now(),
    CHECK (from_status IS DISTINCT FROM to_status)
);
CREATE INDEX community_membership_events_membership_idx
    ON public.community_membership_events (membership_id, created_at);
ALTER TABLE public.community_membership_events ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.community_membership_events FROM anon, authenticated;
--rollback DROP TABLE public.community_membership_events;

--changeset vroam:013-communities-active-name-index
--comment: Supports the alphabetical keyset pagination used by list_communities.
CREATE INDEX communities_active_name_idx ON public.communities (name, id) WHERE status = 'active';
--rollback DROP INDEX public.communities_active_name_idx;

--changeset vroam:014-community-privileges-and-rls-policies
--comment: Replace Supabase's default table grants with read-only, row-scoped access. No client write privileges on communities or community_members.
REVOKE ALL ON public.communities FROM anon, authenticated;
REVOKE ALL ON public.community_members FROM anon, authenticated;

-- created_by (the admin who created the community) is not exposed.
GRANT SELECT (id, name, type, description, logo_url, access_type, status, created_at, updated_at)
    ON public.communities TO authenticated;
GRANT SELECT ON public.community_members TO authenticated;

CREATE POLICY communities_select_active ON public.communities
    FOR SELECT TO authenticated USING (status = 'active');
CREATE POLICY community_members_select_own ON public.community_members
    FOR SELECT TO authenticated USING (user_id = (SELECT auth.uid()));
--rollback DROP POLICY community_members_select_own ON public.community_members;
--rollback DROP POLICY communities_select_active ON public.communities;
--rollback REVOKE ALL ON public.community_members FROM authenticated;
--rollback REVOKE ALL ON public.communities FROM authenticated;
--rollback GRANT ALL ON public.communities TO anon, authenticated;
--rollback GRANT ALL ON public.community_members TO anon, authenticated;

--changeset vroam:015-community-membership-functions splitStatements:false
--comment: Transactional join/leave for the signed-in user, membership-aware listing with accurate active member counts, and the active-membership check later ride policies use.

-- Error codes raised to the client (PostgREST returns them as `code`):
--   28000 not signed in
--   P0002 caller has no profile yet
--   VRC01 community does not exist or is not active
--   VRC02 request was rejected; the user cannot request again (admin decision, Task 11)
--   VRC03 user was removed by an admin and cannot rejoin themselves
--   VRC04 leave is only possible from an active membership

-- Join an open community (active immediately) or request a restricted one (pending).
-- Idempotent: repeating the call returns the current status without changing it. A user who
-- left rejoins by updating their existing row; the previous period stays in the event log.
CREATE FUNCTION public.join_community(p_community_id uuid)
RETURNS text
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_user_id uuid := auth.uid();
    v_access_type text;
    v_target text;
    v_membership_id uuid;
    v_current text;
BEGIN
    IF v_user_id IS NULL THEN
        RAISE EXCEPTION 'Not signed in' USING ERRCODE = '28000';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM public.profiles WHERE id = v_user_id) THEN
        RAISE EXCEPTION 'Profile must be created before joining communities' USING ERRCODE = 'P0002';
    END IF;

    -- FOR SHARE keeps the community from being archived or changing access type mid-join.
    SELECT access_type INTO v_access_type
    FROM public.communities
    WHERE id = p_community_id AND status = 'active'
    FOR SHARE;
    IF v_access_type IS NULL THEN
        RAISE EXCEPTION 'Community is not available' USING ERRCODE = 'VRC01';
    END IF;
    v_target := CASE WHEN v_access_type = 'open' THEN 'active' ELSE 'pending' END;

    INSERT INTO public.community_members (community_id, user_id, status)
    VALUES (p_community_id, v_user_id, v_target)
    ON CONFLICT (community_id, user_id) DO NOTHING
    RETURNING id INTO v_membership_id;

    IF v_membership_id IS NOT NULL THEN
        INSERT INTO public.community_membership_events (membership_id, from_status, to_status, actor_id)
        VALUES (v_membership_id, NULL, v_target, v_user_id);
        RETURN v_target;
    END IF;

    SELECT id, status INTO v_membership_id, v_current
    FROM public.community_members
    WHERE community_id = p_community_id AND user_id = v_user_id
    FOR UPDATE;

    IF v_current = 'active' THEN
        RETURN v_current;
    ELSIF v_current = 'pending' THEN
        -- A community opened after the request was made: the request is granted.
        IF v_target = 'pending' THEN
            RETURN v_current;
        END IF;
    ELSIF v_current = 'rejected' THEN
        RAISE EXCEPTION 'Membership request was not approved' USING ERRCODE = 'VRC02';
    ELSIF v_current = 'removed' THEN
        RAISE EXCEPTION 'Removed from this community' USING ERRCODE = 'VRC03';
    END IF;

    -- left -> active/pending, or pending -> active for a community that is now open.
    UPDATE public.community_members
    SET status = v_target, joined_at = now(), left_at = NULL
    WHERE id = v_membership_id;
    INSERT INTO public.community_membership_events (membership_id, from_status, to_status, actor_id)
    VALUES (v_membership_id, v_current, v_target, v_user_id);
    RETURN v_target;
END;
$$;

-- Leave an active community. Idempotent: leaving again returns 'left' without a new event.
CREATE FUNCTION public.leave_community(p_community_id uuid)
RETURNS text
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_user_id uuid := auth.uid();
    v_membership_id uuid;
    v_current text;
BEGIN
    IF v_user_id IS NULL THEN
        RAISE EXCEPTION 'Not signed in' USING ERRCODE = '28000';
    END IF;

    SELECT id, status INTO v_membership_id, v_current
    FROM public.community_members
    WHERE community_id = p_community_id AND user_id = v_user_id
    FOR UPDATE;

    IF v_current = 'left' THEN
        RETURN v_current;
    ELSIF v_current IS DISTINCT FROM 'active' THEN
        RAISE EXCEPTION 'Only an active membership can be left' USING ERRCODE = 'VRC04';
    END IF;

    UPDATE public.community_members
    SET status = 'left', left_at = now()
    WHERE id = v_membership_id;
    INSERT INTO public.community_membership_events (membership_id, from_status, to_status, actor_id)
    VALUES (v_membership_id, 'active', 'left', v_user_id);
    RETURN 'left';
END;
$$;

-- One page of active communities, alphabetical, with the caller's own membership status and
-- an exact count of active members (counts reveal no identities). Keyset pagination: pass the
-- last row's name and id to get the next page. p_limit is clamped to 1..100.
CREATE FUNCTION public.list_communities(
    p_after_name text DEFAULT NULL,
    p_after_id uuid DEFAULT NULL,
    p_limit integer DEFAULT 30
)
RETURNS TABLE (
    id uuid,
    name text,
    type text,
    description text,
    logo_url text,
    access_type text,
    membership_status text,
    active_member_count bigint
)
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
    SELECT
        c.id, c.name, c.type, c.description, c.logo_url, c.access_type,
        own.status,
        (SELECT count(*) FROM public.community_members m
         WHERE m.community_id = c.id AND m.status = 'active')
    FROM public.communities c
    LEFT JOIN public.community_members own
        ON own.community_id = c.id AND own.user_id = v_user_id
    WHERE c.status = 'active'
      AND (p_after_name IS NULL OR (c.name, c.id) > (p_after_name, p_after_id))
    ORDER BY c.name, c.id
    LIMIT LEAST(GREATEST(COALESCE(p_limit, 30), 1), 100);
END;
$$;

-- The caller's active and pending memberships in active communities (Home "My Communities").
CREATE FUNCTION public.list_my_communities()
RETURNS TABLE (
    id uuid,
    name text,
    type text,
    description text,
    logo_url text,
    access_type text,
    membership_status text,
    active_member_count bigint
)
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
    SELECT
        c.id, c.name, c.type, c.description, c.logo_url, c.access_type,
        own.status,
        (SELECT count(*) FROM public.community_members m
         WHERE m.community_id = c.id AND m.status = 'active')
    FROM public.community_members own
    JOIN public.communities c ON c.id = own.community_id
    WHERE own.user_id = v_user_id
      AND own.status IN ('active', 'pending')
      AND c.status = 'active'
    ORDER BY (own.status = 'active') DESC, c.name, c.id;
END;
$$;

-- True only when the caller is an active member of an active community. Pending, rejected,
-- left and removed memberships never count. Ride visibility policies (later tasks) must use
-- this rather than checking membership rows themselves.
CREATE FUNCTION public.is_active_community_member(p_community_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
    SELECT EXISTS (
        SELECT 1
        FROM public.community_members m
        JOIN public.communities c ON c.id = m.community_id
        WHERE m.community_id = p_community_id
          AND m.user_id = auth.uid()
          AND m.status = 'active'
          AND c.status = 'active'
    );
$$;

REVOKE ALL ON FUNCTION public.join_community(uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.leave_community(uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.list_communities(text, uuid, integer) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.list_my_communities() FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.is_active_community_member(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.join_community(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.leave_community(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.list_communities(text, uuid, integer) TO authenticated;
GRANT EXECUTE ON FUNCTION public.list_my_communities() TO authenticated;
GRANT EXECUTE ON FUNCTION public.is_active_community_member(uuid) TO authenticated;
--rollback DROP FUNCTION public.is_active_community_member(uuid);
--rollback DROP FUNCTION public.list_my_communities();
--rollback DROP FUNCTION public.list_communities(text, uuid, integer);
--rollback DROP FUNCTION public.leave_community(uuid);
--rollback DROP FUNCTION public.join_community(uuid);
