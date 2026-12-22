-- VROAM-16: connect the database to the push-dispatch Edge Function (operator only).
--
-- This is NOT a Liquibase changeset. Run it once per Supabase project in the SQL editor,
-- AFTER changelog 015 is applied and the push-dispatch function is deployed. See
-- docs/NOTIFICATIONS.md ("Owner setup") for the full order of steps.
--
-- Replace the two placeholders in the SQL editor only. Never save this file, a screenshot or
-- a chat message with the real secret key in it.
--   <PROJECT_REF>               your project's reference id (Project Settings > General)
--   <PUSH_DISPATCH_SECRET_KEY>  the secret API key named "push_dispatch"
--                               (Project Settings > API Keys > Secret keys)
--
-- Needs the pg_net and pg_cron extensions (Database > Extensions). Vault is built in.

-- 1. Store the function URL and the key in Vault (encrypted at rest; readable only by
--    trusted database roles). public.request_push_dispatch reads them by these names.
SELECT vault.create_secret(
    'https://<PROJECT_REF>.supabase.co/functions/v1/push-dispatch',
    'push_dispatch_url',
    'VROAM push-dispatch Edge Function URL'
);
SELECT vault.create_secret(
    '<PUSH_DISPATCH_SECRET_KEY>',
    'push_dispatch_key',
    'VROAM secret key sent to push-dispatch on the apikey header'
);

-- 2. Every minute, ask the function to retry due pushes and check receipts. New pushes don't
--    wait for this: each new notification asks for a run straight after its transaction commits.
SELECT cron.schedule(
    'vroam-push-dispatch',
    '* * * * *',
    $$SELECT public.request_push_dispatch('sweep')$$
);

-- 3. Check (shows names only, never the secret values).
SELECT name, created_at FROM vault.secrets WHERE name IN ('push_dispatch_url', 'push_dispatch_key');
SELECT jobname, schedule, active FROM cron.job WHERE jobname = 'vroam-push-dispatch';

-- After a minute, recent calls and their HTTP status (kept by pg_net for 6 hours).
-- 200 = the function ran; 401 = the key doesn't match the "push_dispatch" secret key.
-- SELECT id, status_code, created FROM net._http_response ORDER BY created DESC LIMIT 10;

-- Rotating the key: create a new "push_dispatch" secret key in Supabase, then
--   SELECT vault.update_secret(
--       (SELECT id FROM vault.secrets WHERE name = 'push_dispatch_key'), '<NEW_SECRET_KEY>');
-- and delete the old key in Project Settings > API Keys.

-- Turning push sending off (the app and inbox keep working; queued pushes expire in 24 hours):
--   SELECT cron.unschedule('vroam-push-dispatch');
--   DELETE FROM vault.secrets WHERE name IN ('push_dispatch_url', 'push_dispatch_key');
