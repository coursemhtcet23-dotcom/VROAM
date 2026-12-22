--liquibase formatted sql

-- Task 12: release hardening found by the whole-schema privilege review
-- (liquibase/tests/security.dbtest.mjs).
--
--   * public.ratings is future scope (Figma 2:78) and no function uses it, but it still had
--     Supabase's default table grants, so the anon and authenticated API roles held every
--     table privilege on it. Row Level Security with no policies already refused every row,
--     so nothing was readable or writable; revoking the grants makes it fail closed twice,
--     like every other table. A future ratings feature must add reviewed policies or
--     functions in its own changeset.

--changeset vroam:042-revoke-ratings-client-privileges
REVOKE ALL ON public.ratings FROM anon, authenticated;
--rollback GRANT ALL ON public.ratings TO anon, authenticated;
