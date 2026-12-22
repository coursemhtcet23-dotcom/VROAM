--liquibase formatted sql

-- VROAM-14: instant account self-deletion (Google Play account-deletion requirement).
-- The flow is documented in docs/ACCOUNT_DELETION.md.
--
--   * A signed-in user deletes their own account with delete_my_account(). There is no
--     request queue, no pending state and no admin step: the product owner chose instant
--     self-deletion once nothing is left unfinished.
--   * Deletion is refused while the user still has something other people depend on (the
--     blockers, checked inside the deleting transaction with the rows locked):
--       ride_creator     they created a ride that is open, locked (full), in progress, or
--                        awaiting settlement (not yet ended), so its riders aren't stranded;
--       ride_rider       they hold a seat on someone else's open, locked or in-progress ride;
--       payment_payer    they owe a share on a ride awaiting settlement that the creator
--                        hasn't confirmed (including a share with no payment row yet);
--       payment_receiver a rider owes them a share they haven't confirmed.
--     Admin accounts (any admin_roles row: admin or moderator) belong to the app owners and
--     can't be deleted (VRD03); the operator removes the role with SQL first if one must go.
--   * Deleting, in one transaction: the name becomes "Deleted user"; photo, phone and UPI ID
--     are erased; pending seat requests are withdrawn; community memberships end; the user's
--     own notification inbox is cleared; the account is blocked (so changelog 012's account
--     status trigger refuses any new ride, seat or join, even from a still-valid access
--     token); the Supabase Auth sign-in data is removed (sessions and refresh tokens ended,
--     Google identity unlinked, email, phone and Google profile cleared, sign-in banned);
--     and one account_deletions row records it. Ride, fare, payment and audit rows are kept
--     unchanged and now show "Deleted user". The auth.users row itself stays (profiles
--     reference it ON DELETE RESTRICT) but is emptied.
--   * A deleted account can't be reinstated or given personal data again (VRD05).
--   * UNTESTED ON SUPABASE: the sign-in data step writes to Supabase's auth tables. It is
--     tested against a stub of those tables only. If Supabase refuses the write, the whole
--     deletion rolls back and nothing changes; test on a non-production project first.
--   * Clients have no privileges on account_deletions; everything goes through the functions.
--   * Error codes: VRD01 no VROAM profile for this account; VRD02 blockers remain (the HINT
--     lists them, comma-separated); VRD03 admin account; VRD04 already deleted; VRD05 a
--     deleted account can't be changed or reinstated.

--changeset vroam:043-account-deletions splitStatements:false
--comment: One append-only row per deleted account; no client privileges.
CREATE TABLE public.account_deletions (
    user_id uuid PRIMARY KEY REFERENCES public.profiles(id) ON DELETE RESTRICT,
    deleted_at timestamptz NOT NULL DEFAULT now(),
    source text NOT NULL CHECK (source IN ('app', 'email')),
    withdrawn_requests integer NOT NULL CHECK (withdrawn_requests >= 0),
    ended_memberships integer NOT NULL CHECK (ended_memberships >= 0),
    cleared_notifications integer NOT NULL CHECK (cleared_notifications >= 0)
);
ALTER TABLE public.account_deletions ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.account_deletions FROM anon, authenticated;
-- Reuses the changelog 012 append-only guard (VRA07).
CREATE TRIGGER account_deletions_append_only
BEFORE UPDATE OR DELETE ON public.account_deletions
FOR EACH ROW EXECUTE FUNCTION public.prevent_admin_action_changes();
--rollback DROP TABLE public.account_deletions;

--changeset vroam:044-account-deletion-enforcement splitStatements:false
--comment: A deleted account stays anonymous and blocked: it can't be reinstated or given personal data again.
-- Deleting sets these values before it writes the account_deletions row, so it passes;
-- anything later (an app session, an admin reinstatement, the database owner) is refused.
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
    IF NOT EXISTS (SELECT 1 FROM public.account_deletions d WHERE d.user_id = v_user_id) THEN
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

--changeset vroam:045-account-deletion-functions splitStatements:false
--comment: What blocks deleting; delete your own account; the internal deletion step shared with the operator's email script.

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

-- What blocks deleting the signed-in user's account right now.
CREATE FUNCTION public.get_my_account_deletion()
RETURNS TABLE (blockers text[], is_admin boolean)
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
    SELECT public.account_deletion_blockers(v_user_id),
           EXISTS (SELECT 1 FROM public.admin_roles r WHERE r.user_id = v_user_id);
END;
$$;

-- Deletes one account (internal): used by delete_my_account and by the operator's
-- liquibase/operator/delete-account-by-email.sql. Returns 'deleted'.
CREATE FUNCTION public.delete_account(p_user_id uuid, p_source text)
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

    UPDATE public.ride_requests q SET status = 'cancelled', responded_at = now()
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

    -- Supabase Auth sign-in data (UNTESTED on Supabase; see the header). The auth.users row
    -- stays because profiles reference it; it is emptied and banned.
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

    RETURN 'deleted';
END;
$$;

-- Deletes the caller's own account. Returns 'deleted'.
CREATE FUNCTION public.delete_my_account()
RETURNS text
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
    RETURN public.delete_account(v_user_id, 'app');
END;
$$;

REVOKE ALL ON FUNCTION public.account_deletion_blockers(uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.delete_account(uuid, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.get_my_account_deletion() FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.delete_my_account() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_my_account_deletion() TO authenticated;
GRANT EXECUTE ON FUNCTION public.delete_my_account() TO authenticated;
--rollback DROP FUNCTION public.delete_my_account();
--rollback DROP FUNCTION public.delete_account(uuid, text);
--rollback DROP FUNCTION public.get_my_account_deletion();
--rollback DROP FUNCTION public.account_deletion_blockers(uuid);
