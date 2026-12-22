-- VROAM-14 operator script: record an account deletion request that arrived by email.
--
-- Use it only when the email came from the address the person signs in to VROAM with.
-- Fill in the two addresses, then run the whole block in the Supabase SQL editor. It applies
-- the same rules as Profile → Delete account (no staff accounts, no unfinished rides or
-- payments) and records the request with you as the actor. Then process it in the app:
-- Admin tools → Deletion requests.
--
-- Tested against disposable PostgreSQL by liquibase/tests/accountDeletion.dbtest.mjs.
DO $$
DECLARE
    v_requester_email text := 'REQUESTER_EMAIL'; -- the address the email came from
    v_admin_email text := 'ADMIN_EMAIL';         -- your own VROAM admin sign-in address
    v_user_id uuid;
    v_admin_id uuid;
    v_blockers text[];
    v_request_id uuid;
BEGIN
    SELECT u.id INTO v_user_id FROM auth.users u WHERE lower(u.email) = lower(trim(v_requester_email));
    IF v_user_id IS NULL OR NOT EXISTS (SELECT 1 FROM public.profiles p WHERE p.id = v_user_id) THEN
        RAISE EXCEPTION 'No VROAM account signs in with %', v_requester_email;
    END IF;

    SELECT u.id INTO v_admin_id
    FROM auth.users u
    JOIN public.admin_roles ar ON ar.user_id = u.id AND ar.role = 'admin'
    WHERE lower(u.email) = lower(trim(v_admin_email));
    IF v_admin_id IS NULL THEN
        RAISE EXCEPTION '% is not a VROAM admin', v_admin_email;
    END IF;

    -- Same lock order as request_account_deletion: the profile, then the request.
    PERFORM 1 FROM public.profiles p WHERE p.id = v_user_id FOR UPDATE;

    IF EXISTS (SELECT 1 FROM public.account_deletion_requests r WHERE r.user_id = v_user_id AND r.status = 'completed') THEN
        RAISE EXCEPTION 'This account has already been deleted';
    END IF;
    IF EXISTS (SELECT 1 FROM public.account_deletion_requests r WHERE r.user_id = v_user_id AND r.status = 'requested') THEN
        RAISE NOTICE 'A deletion request is already waiting; process it in Admin tools → Deletion requests';
        RETURN;
    END IF;
    IF EXISTS (SELECT 1 FROM public.admin_roles ar WHERE ar.user_id = v_user_id) THEN
        RAISE EXCEPTION 'This is a staff account; remove the staff role first';
    END IF;
    v_blockers := public.account_deletion_blockers(v_user_id);
    IF cardinality(v_blockers) > 0 THEN
        RAISE EXCEPTION 'Not recorded: the person must finish %', array_to_string(v_blockers, ', ');
    END IF;

    INSERT INTO public.account_deletion_requests (user_id) VALUES (v_user_id) RETURNING id INTO v_request_id;
    INSERT INTO public.account_deletion_events (request_id, from_status, to_status, actor_id)
    VALUES (v_request_id, NULL, 'requested', v_admin_id);
    RAISE NOTICE 'Recorded deletion request %', v_request_id;
END
$$;
