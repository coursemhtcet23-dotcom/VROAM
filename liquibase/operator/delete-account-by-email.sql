-- VROAM-14 operator script: delete an account when the person asks by email.
--
-- Use it only when the email came from the address the person signs in to VROAM with, and
-- only for people who can't use Profile → Delete account in the app. Fill in the address,
-- then run the whole block in the Supabase SQL editor.
--
-- It runs exactly the same database step as the app (public.delete_account, changelog 014):
-- the same blockers, admin accounts refused, everything in one transaction, with 'email'
-- recorded as the source. Afterwards the account's sign-in email is cleared, so running it
-- again for the same address finds no account.
--
-- The script's own checks are tested against disposable PostgreSQL by
-- liquibase/tests/accountDeletion.dbtest.mjs. The sign-in data step inside delete_account is
-- UNTESTED on a real Supabase project; see the changelog 014 header.
DO $$
DECLARE
    v_requester_email text := 'REQUESTER_EMAIL'; -- the address the email came from
    v_user_id uuid;
    v_hint text;
BEGIN
    SELECT u.id INTO v_user_id FROM auth.users u WHERE lower(u.email) = lower(trim(v_requester_email));
    IF v_user_id IS NULL OR NOT EXISTS (SELECT 1 FROM public.profiles p WHERE p.id = v_user_id) THEN
        RAISE EXCEPTION 'No VROAM account signs in with % (it may already be deleted)', v_requester_email;
    END IF;

    BEGIN
        PERFORM public.delete_account(v_user_id, 'email');
    EXCEPTION
        WHEN SQLSTATE 'VRD02' THEN
            GET STACKED DIAGNOSTICS v_hint = PG_EXCEPTION_HINT;
            RAISE EXCEPTION 'Not deleted: the person must finish %', replace(v_hint, ',', ', ');
        WHEN SQLSTATE 'VRD03' THEN
            RAISE EXCEPTION 'Not deleted: this is an admin account, and admin accounts are protected';
        WHEN SQLSTATE 'VRD04' THEN
            RAISE EXCEPTION 'This account has already been deleted';
    END;
    RAISE NOTICE 'Deleted the account that signed in with %', v_requester_email;
END
$$;
