-- VROAM-14 operator script: remove a deleted account's sign-in data from Supabase Auth.
--
-- UNTESTED: this has not been run against a Supabase project. Supabase owns the auth schema
-- and its columns can change between versions. Try it on a non-production Supabase project
-- first, and check the column names against that project before using it on production.
--
-- Run it only after an admin has processed the request in the app (Admin tools → Deletion
-- requests). Fill in the user id shown in the admin audit log entry ("Deleted an account"),
-- then run the whole block in the Supabase SQL editor.
--
-- The auth.users row itself is kept: profiles.id references it with ON DELETE RESTRICT, and
-- the anonymised profile keeps ride and payment history attached. That is also why the
-- dashboard's "Delete user" button fails for VROAM accounts.
DO $$
DECLARE
    v_user_id uuid := 'USER_ID';
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM public.account_deletion_requests r
        WHERE r.user_id = v_user_id AND r.status = 'completed'
    ) THEN
        RAISE EXCEPTION 'Process the deletion request in the app first';
    END IF;

    -- End every session; refresh tokens are removed with their sessions.
    DELETE FROM auth.refresh_tokens WHERE user_id::text = v_user_id::text;
    DELETE FROM auth.sessions WHERE user_id = v_user_id;
    -- Remove the Google link (name, email and avatar from Google live in identity_data).
    DELETE FROM auth.identities WHERE user_id = v_user_id;
    -- Remove the sign-in email, phone and the profile Google sent, and block sign-in.
    UPDATE auth.users
    SET email = NULL,
        phone = NULL,
        email_confirmed_at = NULL,
        phone_confirmed_at = NULL,
        raw_user_meta_data = '{}'::jsonb,
        banned_until = 'infinity',
        updated_at = now()
    WHERE id = v_user_id;
END
$$;
-- Not changed here: auth.audit_log_entries (Supabase's own sign-in log, which may contain the
-- email address) is kept and expires under Supabase's log retention.
