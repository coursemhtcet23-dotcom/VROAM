--liquibase formatted sql

-- Task 02 (Google sign-in and onboarding). Forward-only additions on top of the deployed
-- 001-initial-schema.sql, which must never be edited.
--
-- Security model
-- * Supabase grants ALL on new public tables to `anon` and `authenticated` by default.
--   These changesets revoke that for profiles/user_private_details and grant back only the
--   columns a signed-in user may write, so clients can never set `*_verified_at` or
--   `status`.
-- * RLS policies restrict every row operation to the caller's own row (auth.uid()). Other
--   users cannot read anyone's profile or private details yet; community-scoped profile
--   visibility is added by later tasks.
-- * UPI IDs get the basic, format-only check from docs/UPI_VALIDATION.md. Passing it never
--   sets `upi_verified_at`; changing the UPI ID or phone clears any previous verification.
-- * Constraints are added NOT VALID so they apply to all new writes without failing on any
--   pre-existing rows in the deployed database.

--changeset vroam:006-profile-onboarding-and-private-detail-checks
--comment: Track onboarding completion and add backend-authoritative input checks.
ALTER TABLE public.profiles ADD COLUMN onboarding_completed_at timestamptz;
ALTER TABLE public.profiles
    ADD CONSTRAINT profiles_display_name_max_length CHECK (length(btrim(display_name)) <= 80) NOT VALID;
ALTER TABLE public.user_private_details
    ADD CONSTRAINT user_private_details_upi_id_format
    CHECK (upi_id IS NULL OR upi_id ~ '^[a-zA-Z0-9._-]{2,256}@[a-zA-Z0-9.-]+$') NOT VALID;
ALTER TABLE public.user_private_details
    ADD CONSTRAINT user_private_details_phone_e164
    CHECK (phone IS NULL OR phone ~ '^\+[1-9][0-9]{7,14}$') NOT VALID;
--rollback ALTER TABLE public.user_private_details DROP CONSTRAINT user_private_details_phone_e164;
--rollback ALTER TABLE public.user_private_details DROP CONSTRAINT user_private_details_upi_id_format;
--rollback ALTER TABLE public.profiles DROP CONSTRAINT profiles_display_name_max_length;
--rollback ALTER TABLE public.profiles DROP COLUMN onboarding_completed_at;

--changeset vroam:007-normalize-private-details-function splitStatements:false
--comment: Trim private inputs and clear verification when the verified value changes.
CREATE FUNCTION public.normalize_user_private_details()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
    -- Only surrounding whitespace is removed; the entered value is otherwise preserved.
    NEW.phone := NULLIF(btrim(NEW.phone, E' \t\r\n'), '');
    NEW.upi_id := NULLIF(btrim(NEW.upi_id, E' \t\r\n'), '');

    IF TG_OP = 'UPDATE' THEN
        IF NEW.phone IS DISTINCT FROM OLD.phone THEN
            NEW.phone_verified_at := NULL;
        END IF;
        IF NEW.upi_id IS DISTINCT FROM OLD.upi_id THEN
            NEW.upi_verified_at := NULL;
        END IF;
    END IF;

    RETURN NEW;
END;
$$;
--rollback DROP FUNCTION public.normalize_user_private_details();

--changeset vroam:008-normalize-private-details-trigger
CREATE TRIGGER user_private_details_normalize
BEFORE INSERT OR UPDATE ON public.user_private_details
FOR EACH ROW EXECUTE FUNCTION public.normalize_user_private_details();
--rollback DROP TRIGGER user_private_details_normalize ON public.user_private_details;

--changeset vroam:009-profile-privileges-and-rls-policies
--comment: Owner-only access to profiles and private details with column-limited writes.
REVOKE ALL ON public.profiles FROM anon, authenticated;
REVOKE ALL ON public.user_private_details FROM anon, authenticated;

GRANT SELECT ON public.profiles TO authenticated;
GRANT INSERT (id, display_name, profile_photo_url) ON public.profiles TO authenticated;
GRANT UPDATE (display_name, profile_photo_url) ON public.profiles TO authenticated;

GRANT SELECT ON public.user_private_details TO authenticated;
GRANT INSERT (user_id, phone, upi_id) ON public.user_private_details TO authenticated;
GRANT UPDATE (phone, upi_id) ON public.user_private_details TO authenticated;

CREATE POLICY profiles_select_own ON public.profiles
    FOR SELECT TO authenticated USING (id = (SELECT auth.uid()));
CREATE POLICY profiles_insert_own ON public.profiles
    FOR INSERT TO authenticated WITH CHECK (id = (SELECT auth.uid()));
CREATE POLICY profiles_update_own ON public.profiles
    FOR UPDATE TO authenticated
    USING (id = (SELECT auth.uid())) WITH CHECK (id = (SELECT auth.uid()));

CREATE POLICY user_private_details_select_own ON public.user_private_details
    FOR SELECT TO authenticated USING (user_id = (SELECT auth.uid()));
CREATE POLICY user_private_details_insert_own ON public.user_private_details
    FOR INSERT TO authenticated WITH CHECK (user_id = (SELECT auth.uid()));
CREATE POLICY user_private_details_update_own ON public.user_private_details
    FOR UPDATE TO authenticated
    USING (user_id = (SELECT auth.uid())) WITH CHECK (user_id = (SELECT auth.uid()));
--rollback DROP POLICY user_private_details_update_own ON public.user_private_details;
--rollback DROP POLICY user_private_details_insert_own ON public.user_private_details;
--rollback DROP POLICY user_private_details_select_own ON public.user_private_details;
--rollback DROP POLICY profiles_update_own ON public.profiles;
--rollback DROP POLICY profiles_insert_own ON public.profiles;
--rollback DROP POLICY profiles_select_own ON public.profiles;
--rollback REVOKE ALL ON public.user_private_details FROM authenticated;
--rollback REVOKE ALL ON public.profiles FROM authenticated;
--rollback GRANT ALL ON public.profiles TO anon, authenticated;
--rollback GRANT ALL ON public.user_private_details TO anon, authenticated;

--changeset vroam:010-onboarding-rpc-functions splitStatements:false
--comment: Idempotent, transactional onboarding writes callable by signed-in users only.
CREATE FUNCTION public.upsert_my_profile(
    p_display_name text,
    p_profile_photo_url text,
    p_phone text
)
RETURNS void
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = ''
AS $$
DECLARE
    v_user_id uuid := auth.uid();
BEGIN
    IF v_user_id IS NULL THEN
        RAISE EXCEPTION 'Not signed in' USING ERRCODE = '28000';
    END IF;

    -- Both rows are written in one transaction; repeating the call updates in place.
    INSERT INTO public.profiles (id, display_name, profile_photo_url)
    VALUES (v_user_id, btrim(p_display_name), NULLIF(btrim(p_profile_photo_url), ''))
    ON CONFLICT (id) DO UPDATE
        SET display_name = EXCLUDED.display_name,
            profile_photo_url = EXCLUDED.profile_photo_url;

    INSERT INTO public.user_private_details (user_id, phone)
    VALUES (v_user_id, p_phone)
    ON CONFLICT (user_id) DO UPDATE SET phone = EXCLUDED.phone;
END;
$$;

CREATE FUNCTION public.set_my_upi_id(p_upi_id text)
RETURNS void
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = ''
AS $$
DECLARE
    v_user_id uuid := auth.uid();
BEGIN
    IF v_user_id IS NULL THEN
        RAISE EXCEPTION 'Not signed in' USING ERRCODE = '28000';
    END IF;

    -- Format is enforced by user_private_details_upi_id_format; this never verifies the ID.
    INSERT INTO public.user_private_details (user_id, upi_id)
    VALUES (v_user_id, p_upi_id)
    ON CONFLICT (user_id) DO UPDATE SET upi_id = EXCLUDED.upi_id;
END;
$$;

-- SECURITY DEFINER so clients need no write privilege on onboarding_completed_at; it only
-- ever touches the caller's own row and keeps the first completion time.
CREATE FUNCTION public.complete_my_onboarding()
RETURNS timestamptz
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_user_id uuid := auth.uid();
    v_completed_at timestamptz;
BEGIN
    IF v_user_id IS NULL THEN
        RAISE EXCEPTION 'Not signed in' USING ERRCODE = '28000';
    END IF;

    UPDATE public.profiles
    SET onboarding_completed_at = COALESCE(onboarding_completed_at, now())
    WHERE id = v_user_id
    RETURNING onboarding_completed_at INTO v_completed_at;

    IF v_completed_at IS NULL THEN
        RAISE EXCEPTION 'Profile must be created before onboarding can complete'
            USING ERRCODE = 'P0002';
    END IF;

    RETURN v_completed_at;
END;
$$;

REVOKE ALL ON FUNCTION public.upsert_my_profile(text, text, text) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.set_my_upi_id(text) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.complete_my_onboarding() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.upsert_my_profile(text, text, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.set_my_upi_id(text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.complete_my_onboarding() TO authenticated;
--rollback DROP FUNCTION public.complete_my_onboarding();
--rollback DROP FUNCTION public.set_my_upi_id(text);
--rollback DROP FUNCTION public.upsert_my_profile(text, text, text);
