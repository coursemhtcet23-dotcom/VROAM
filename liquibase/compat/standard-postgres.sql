-- VROAM-26: what the changelogs expect from Supabase, for a standard PostgreSQL 16+ server.
--
-- Run it once on an EMPTY database, before the first Liquibase update, as the database owner:
-- for tests, for the pull-request check, and for a future move (docs/AWS_MIGRATION.md).
-- NEVER run it on a Supabase project: Supabase already has all of this.
--
-- It provides only names and behaviour that the changelogs use:
--   * the roles anon, authenticated and service_role (no login, no extra rights);
--   * auth.uid(), which reads the caller's user id from the request's JWT claims, exactly as
--     PostgREST sets them ("request.jwt.claims");
--   * auth.users and its sign-in tables, holding each person's permanent user id, email and
--     Google account id;
--   * the realtime objects behind live updates. Here realtime.send only writes an outbox row:
--     a new live-update service must read and delete those rows, or
--     public.platform_send_live_signal must be replaced (changeset 083).
-- Push sending needs nothing here: without pg_net and Vault, public.platform_call_push_sender
-- does nothing until it is replaced (changeset 084).
DO $$
BEGIN
    IF to_regnamespace('auth') IS NOT NULL OR to_regnamespace('realtime') IS NOT NULL THEN
        RAISE EXCEPTION 'This database already has an auth or realtime schema. Do not run this script on Supabase.';
    END IF;
    -- Roles belong to the whole server, so another database may already have created them.
    IF to_regrole('anon') IS NULL THEN CREATE ROLE anon NOLOGIN; END IF;
    IF to_regrole('authenticated') IS NULL THEN CREATE ROLE authenticated NOLOGIN; END IF;
    IF to_regrole('service_role') IS NULL THEN CREATE ROLE service_role NOLOGIN; END IF;
END;
$$;

GRANT USAGE ON SCHEMA public TO anon, authenticated, service_role;

CREATE SCHEMA auth;
GRANT USAGE ON SCHEMA auth TO anon, authenticated;
CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$
  SELECT COALESCE(
    NULLIF(current_setting('request.jwt.claim.sub', true), ''),
    (NULLIF(current_setting('request.jwt.claims', true), '')::jsonb ->> 'sub')
  )::uuid
$$;

-- The columns VROAM uses, named and typed as in Supabase Auth (refresh_tokens.user_id is
-- varchar there). No client role may read these tables.
CREATE TABLE auth.users (
  id uuid PRIMARY KEY,
  email varchar(255),
  phone text,
  email_confirmed_at timestamptz,
  phone_confirmed_at timestamptz,
  raw_user_meta_data jsonb,
  banned_until timestamptz,
  created_at timestamptz,
  updated_at timestamptz
);
CREATE TABLE auth.identities (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  provider text NOT NULL,
  -- The person's id at the provider: for Google, the "sub" that never changes.
  provider_id text,
  identity_data jsonb NOT NULL,
  UNIQUE (provider, provider_id)
);
CREATE TABLE auth.sessions (
  id uuid PRIMARY KEY,
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE
);
CREATE TABLE auth.refresh_tokens (
  id bigserial PRIMARY KEY,
  token varchar(255),
  user_id varchar(255),
  session_id uuid REFERENCES auth.sessions(id) ON DELETE CASCADE
);

CREATE SCHEMA realtime;
GRANT USAGE ON SCHEMA realtime TO anon, authenticated;
CREATE TABLE realtime.messages (
  id bigserial PRIMARY KEY,
  topic text NOT NULL,
  extension text NOT NULL,
  payload jsonb,
  event text,
  private boolean NOT NULL DEFAULT false,
  inserted_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE realtime.messages ENABLE ROW LEVEL SECURITY;
GRANT SELECT ON realtime.messages TO authenticated;
CREATE FUNCTION realtime.topic() RETURNS text LANGUAGE sql STABLE AS $$
  SELECT NULLIF(current_setting('realtime.topic', true), '')
$$;
CREATE FUNCTION realtime.send(payload jsonb, event text, topic text, private boolean DEFAULT true)
RETURNS void LANGUAGE sql AS $$
  INSERT INTO realtime.messages (topic, extension, payload, event, private)
  VALUES ($3, 'broadcast', $1, $2, $4)
$$;
