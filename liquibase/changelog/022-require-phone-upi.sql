--liquibase formatted sql

-- VROAM-25 part 3: a phone number and a UPI ID are required (decision log #28). Format checks
-- only, as before: nothing here verifies a number or a UPI ID, and nothing sets
-- phone_verified_at or upi_verified_at.
--
--   074  save_my_setup_details: profile setup saves the name, photo, phone and UPI ID in one
--        transaction, refusing a missing phone or UPI ID. Repeating it updates in place, so a
--        retry after a lost connection is harmless.
--   075  set_my_phone: Profile → Phone number changes the number; it can't be emptied.
--   076  complete_my_onboarding refuses until both are saved, so a new sign-up can't finish
--        setup without them, whichever app version or direct call is used.
--   077  user_private_details: once saved, the phone and UPI ID can be changed but not removed,
--        on every write path (the old functions and the direct column grants from changelog
--        002 included). Account deletion still clears both.
--   078  New rides and seat requests need the creator's or requester's phone and UPI ID, on
--        every path (current and older functions, direct inserts). Existing users who never
--        added them are asked before creating a ride or requesting a seat; everything else
--        (finishing, settling and completing current rides, chat, account deletion) works
--        without them. A retried post or request that was already saved returns the first
--        result before any row is inserted, so it is unaffected.
--
-- Missing details are refused with SQLSTATE P0002 and HINT 'VRK01'. Older app versions map
-- P0002 to "Finish setting up your profile before posting a ride." (rides and requests) and
-- "Your profile isn't set up yet. Complete your profile first." (setup); the current app reads
-- the hint. Removing a saved value is refused with 23514 (older apps: "Some details aren't in
-- the expected format") and HINT 'VRK02'.

--changeset vroam:074-save-my-setup-details splitStatements:false
--comment: Profile setup saves name, photo, phone and UPI ID together; both contact details are required.
CREATE FUNCTION public.save_my_setup_details(
    p_display_name text,
    p_profile_photo_url text,
    p_phone text,
    p_upi_id text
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
    IF NULLIF(btrim(p_phone), '') IS NULL OR NULLIF(btrim(p_upi_id), '') IS NULL THEN
        RAISE EXCEPTION 'Add your phone number and UPI ID'
            USING ERRCODE = 'P0002', HINT = 'VRK01';
    END IF;

    -- Same writes as upsert_my_profile and set_my_upi_id, in one transaction. Formats are
    -- checked by the table constraints (changelogs 002 and 003); a phone number already used
    -- by another account is refused by its unique index (23505).
    INSERT INTO public.profiles (id, display_name, profile_photo_url)
    VALUES (v_user_id, btrim(p_display_name), NULLIF(btrim(p_profile_photo_url), ''))
    ON CONFLICT (id) DO UPDATE
        SET display_name = EXCLUDED.display_name,
            profile_photo_url = EXCLUDED.profile_photo_url;

    INSERT INTO public.user_private_details (user_id, phone, upi_id)
    VALUES (v_user_id, p_phone, p_upi_id)
    ON CONFLICT (user_id) DO UPDATE SET phone = EXCLUDED.phone, upi_id = EXCLUDED.upi_id;
END;
$$;

REVOKE ALL ON FUNCTION public.save_my_setup_details(text, text, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.save_my_setup_details(text, text, text, text) TO authenticated;
--rollback DROP FUNCTION public.save_my_setup_details(text, text, text, text);

--changeset vroam:075-set-my-phone splitStatements:false
--comment: Profile → Phone number. The number can be changed, never emptied.
CREATE FUNCTION public.set_my_phone(p_phone text)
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
    IF NULLIF(btrim(p_phone), '') IS NULL THEN
        RAISE EXCEPTION 'Add your phone number' USING ERRCODE = 'P0002', HINT = 'VRK01';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM public.profiles p WHERE p.id = v_user_id) THEN
        RAISE EXCEPTION 'Profile must be created first' USING ERRCODE = 'P0002';
    END IF;

    INSERT INTO public.user_private_details (user_id, phone)
    VALUES (v_user_id, p_phone)
    ON CONFLICT (user_id) DO UPDATE SET phone = EXCLUDED.phone;
END;
$$;

REVOKE ALL ON FUNCTION public.set_my_phone(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.set_my_phone(text) TO authenticated;
--rollback DROP FUNCTION public.set_my_phone(text);

--changeset vroam:076-complete-onboarding-needs-contact splitStatements:false
--comment: Setup can't finish without a phone number and a UPI ID.
CREATE OR REPLACE FUNCTION public.complete_my_onboarding()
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

    IF NOT EXISTS (
        SELECT 1 FROM public.user_private_details u
        WHERE u.user_id = v_user_id AND u.phone IS NOT NULL AND u.upi_id IS NOT NULL
    ) THEN
        RAISE EXCEPTION 'Add your phone number and UPI ID before finishing setup'
            USING ERRCODE = 'P0002', HINT = 'VRK01';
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
--rollback CREATE OR REPLACE FUNCTION public.complete_my_onboarding()
--rollback RETURNS timestamptz
--rollback LANGUAGE plpgsql
--rollback SECURITY DEFINER
--rollback SET search_path = ''
--rollback AS $$
--rollback DECLARE
--rollback     v_user_id uuid := auth.uid();
--rollback     v_completed_at timestamptz;
--rollback BEGIN
--rollback     IF v_user_id IS NULL THEN
--rollback         RAISE EXCEPTION 'Not signed in' USING ERRCODE = '28000';
--rollback     END IF;
--rollback
--rollback     UPDATE public.profiles
--rollback     SET onboarding_completed_at = COALESCE(onboarding_completed_at, now())
--rollback     WHERE id = v_user_id
--rollback     RETURNING onboarding_completed_at INTO v_completed_at;
--rollback
--rollback     IF v_completed_at IS NULL THEN
--rollback         RAISE EXCEPTION 'Profile must be created before onboarding can complete'
--rollback             USING ERRCODE = 'P0002';
--rollback     END IF;
--rollback
--rollback     RETURN v_completed_at;
--rollback END;
--rollback $$;

--changeset vroam:077-keep-contact-details splitStatements:false
--comment: A saved phone number or UPI ID can be changed but not removed, except by account deletion.
CREATE FUNCTION public.keep_contact_details()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
    IF (OLD.phone IS NOT NULL AND NEW.phone IS NULL)
       OR (OLD.upi_id IS NOT NULL AND NEW.upi_id IS NULL) THEN
        -- Account deletion (delete_account) anonymises the profile first, then clears both
        -- details in the same transaction, before it records the deletion.
        IF NEW.phone IS NULL AND NEW.upi_id IS NULL AND EXISTS (
            SELECT 1 FROM public.profiles p
            WHERE p.id = NEW.user_id
              AND p.display_name = 'Deleted user'
              AND p.profile_photo_url IS NULL
              AND p.status = 'blocked'
        ) THEN
            RETURN NEW;
        END IF;
        RAISE EXCEPTION 'Your phone number and UPI ID can be changed but not removed'
            USING ERRCODE = '23514', HINT = 'VRK02';
    END IF;
    RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.keep_contact_details() FROM PUBLIC, anon, authenticated;

-- Named to fire after user_private_details_normalize, which turns blank text into NULL.
CREATE TRIGGER user_private_details_require_contact
BEFORE UPDATE ON public.user_private_details
FOR EACH ROW EXECUTE FUNCTION public.keep_contact_details();
--rollback DROP TRIGGER user_private_details_require_contact ON public.user_private_details;
--rollback DROP FUNCTION public.keep_contact_details();

--changeset vroam:078-rides-need-contact-details splitStatements:false
--comment: New rides and seat requests need the creator's or requester's phone number and UPI ID, on every path.
CREATE FUNCTION public.require_contact_details()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_user_id uuid;
BEGIN
    IF TG_TABLE_NAME = 'rides' THEN
        v_user_id := NEW.creator_id;
    ELSE
        v_user_id := NEW.user_id;
    END IF;
    IF NOT EXISTS (
        SELECT 1 FROM public.user_private_details u
        WHERE u.user_id = v_user_id AND u.phone IS NOT NULL AND u.upi_id IS NOT NULL
    ) THEN
        RAISE EXCEPTION 'Add your phone number and UPI ID first'
            USING ERRCODE = 'P0002', HINT = 'VRK01';
    END IF;
    RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.require_contact_details() FROM PUBLIC, anon, authenticated;

CREATE TRIGGER rides_require_contact_details
BEFORE INSERT ON public.rides
FOR EACH ROW EXECUTE FUNCTION public.require_contact_details();
CREATE TRIGGER ride_requests_require_contact_details
BEFORE INSERT ON public.ride_requests
FOR EACH ROW EXECUTE FUNCTION public.require_contact_details();
--rollback DROP TRIGGER ride_requests_require_contact_details ON public.ride_requests;
--rollback DROP TRIGGER rides_require_contact_details ON public.rides;
--rollback DROP FUNCTION public.require_contact_details();
