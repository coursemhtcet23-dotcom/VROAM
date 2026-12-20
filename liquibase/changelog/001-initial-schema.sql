--liquibase formatted sql

--changeset vroam:001-initial-schema
--comment: Create the VROAM MVP relational schema. Supabase auth.users is managed by Supabase and is not created here.

CREATE TABLE public.profiles (
    id uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE RESTRICT,
    display_name text NOT NULL CHECK (length(btrim(display_name)) > 0),
    profile_photo_url text,
    status text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'suspended', 'blocked')),
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE public.user_private_details (
    user_id uuid PRIMARY KEY REFERENCES public.profiles(id) ON DELETE RESTRICT,
    phone text UNIQUE,
    phone_verified_at timestamptz,
    upi_id text,
    upi_verified_at timestamptz,
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now(),
    CHECK (phone_verified_at IS NULL OR phone IS NOT NULL),
    CHECK (upi_verified_at IS NULL OR upi_id IS NOT NULL)
);

CREATE TABLE public.admin_roles (
    user_id uuid PRIMARY KEY REFERENCES public.profiles(id) ON DELETE RESTRICT,
    role text NOT NULL CHECK (role IN ('admin', 'moderator')),
    granted_by uuid REFERENCES public.profiles(id) ON DELETE RESTRICT,
    created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE public.communities (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    name text NOT NULL CHECK (length(btrim(name)) > 0),
    type text NOT NULL CHECK (type IN ('college', 'batch', 'locality', 'transit', 'airport', 'activity', 'company', 'other')),
    description text,
    logo_url text,
    access_type text NOT NULL DEFAULT 'open' CHECK (access_type IN ('open', 'restricted')),
    status text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'archived')),
    created_by uuid NOT NULL REFERENCES public.profiles(id) ON DELETE RESTRICT,
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE public.community_members (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    community_id uuid NOT NULL REFERENCES public.communities(id) ON DELETE RESTRICT,
    user_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE RESTRICT,
    status text NOT NULL DEFAULT 'active' CHECK (status IN ('pending', 'active', 'rejected', 'left', 'removed')),
    joined_at timestamptz NOT NULL DEFAULT now(),
    left_at timestamptz,
    UNIQUE (community_id, user_id),
    CHECK ((status IN ('left', 'removed') AND left_at IS NOT NULL) OR (status NOT IN ('left', 'removed') AND left_at IS NULL))
);

CREATE INDEX community_members_community_status_idx ON public.community_members (community_id, status);
CREATE INDEX community_members_user_status_idx ON public.community_members (user_id, status);

CREATE TABLE public.rides (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    creator_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE RESTRICT,
    origin text NOT NULL CHECK (length(btrim(origin)) > 0),
    destination text NOT NULL CHECK (length(btrim(destination)) > 0),
    departure_time timestamptz NOT NULL,
    seats_limit smallint NOT NULL DEFAULT 4 CHECK (seats_limit BETWEEN 1 AND 4),
    ride_type text NOT NULL CHECK (ride_type IN ('cab', 'auto', 'bike', 'other')),
    split_method text NOT NULL CHECK (split_method IN ('equal', 'distance')),
    gender_preference text NOT NULL DEFAULT 'everyone' CHECK (gender_preference IN ('everyone', 'women_only')),
    status text NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'locked', 'in_progress', 'awaiting_settlement', 'completed', 'cancelled')),
    notes text,
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now(),
    started_at timestamptz,
    completed_at timestamptz,
    CHECK ((status = 'completed') = (completed_at IS NOT NULL)),
    CHECK ((status IN ('in_progress', 'awaiting_settlement', 'completed') AND started_at IS NOT NULL) OR (status IN ('open', 'locked', 'cancelled') AND started_at IS NULL))
);

CREATE INDEX rides_status_departure_idx ON public.rides (status, departure_time);
CREATE INDEX rides_creator_created_idx ON public.rides (creator_id, created_at DESC);

CREATE TABLE public.ride_communities (
    ride_id uuid NOT NULL REFERENCES public.rides(id) ON DELETE RESTRICT,
    community_id uuid NOT NULL REFERENCES public.communities(id) ON DELETE RESTRICT,
    created_at timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (ride_id, community_id)
);

CREATE INDEX ride_communities_community_ride_idx ON public.ride_communities (community_id, ride_id);

CREATE TABLE public.ride_requests (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    ride_id uuid NOT NULL REFERENCES public.rides(id) ON DELETE RESTRICT,
    user_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE RESTRICT,
    origin text NOT NULL CHECK (length(btrim(origin)) > 0),
    destination text NOT NULL CHECK (length(btrim(destination)) > 0),
    status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'accepted', 'rejected', 'cancelled')),
    requested_at timestamptz NOT NULL DEFAULT now(),
    responded_at timestamptz
);

CREATE INDEX ride_requests_ride_status_idx ON public.ride_requests (ride_id, status);
CREATE INDEX ride_requests_user_requested_idx ON public.ride_requests (user_id, requested_at DESC);
CREATE UNIQUE INDEX ride_requests_one_pending_per_user_idx ON public.ride_requests (ride_id, user_id) WHERE status = 'pending';

CREATE TABLE public.ride_members (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    ride_id uuid NOT NULL REFERENCES public.rides(id) ON DELETE RESTRICT,
    user_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE RESTRICT,
    origin text NOT NULL CHECK (length(btrim(origin)) > 0),
    destination text NOT NULL CHECK (length(btrim(destination)) > 0),
    distance_km numeric(8,2) CHECK (distance_km IS NULL OR distance_km >= 0),
    status text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'cancelled', 'removed', 'completed')),
    joined_at timestamptz NOT NULL DEFAULT now(),
    left_at timestamptz,
    UNIQUE (id, ride_id),
    CHECK ((status IN ('cancelled', 'removed') AND left_at IS NOT NULL) OR (status NOT IN ('cancelled', 'removed') AND left_at IS NULL))
);

CREATE UNIQUE INDEX ride_members_one_active_user_idx ON public.ride_members (ride_id, user_id) WHERE status = 'active';
CREATE INDEX ride_members_ride_status_idx ON public.ride_members (ride_id, status);
CREATE INDEX ride_members_user_status_idx ON public.ride_members (user_id, status);

CREATE TABLE public.ride_fares (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    ride_id uuid NOT NULL UNIQUE REFERENCES public.rides(id) ON DELETE RESTRICT,
    actual_fare numeric(10,2) NOT NULL CHECK (actual_fare >= 0),
    split_method text NOT NULL CHECK (split_method IN ('equal', 'distance')),
    calculation_version text NOT NULL CHECK (length(btrim(calculation_version)) > 0),
    calculated_at timestamptz NOT NULL DEFAULT now(),
    created_by uuid NOT NULL REFERENCES public.profiles(id) ON DELETE RESTRICT,
    UNIQUE (id, ride_id)
);

CREATE TABLE public.fare_shares (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    fare_id uuid NOT NULL,
    ride_id uuid NOT NULL,
    ride_member_id uuid NOT NULL,
    amount numeric(10,2) NOT NULL CHECK (amount >= 0),
    distance_km numeric(8,2) CHECK (distance_km IS NULL OR distance_km >= 0),
    calculation_input jsonb NOT NULL DEFAULT '{}'::jsonb,
    created_at timestamptz NOT NULL DEFAULT now(),
    UNIQUE (fare_id, ride_member_id),
    UNIQUE (id, ride_member_id),
    FOREIGN KEY (fare_id, ride_id) REFERENCES public.ride_fares (id, ride_id) ON DELETE RESTRICT,
    FOREIGN KEY (ride_member_id, ride_id) REFERENCES public.ride_members (id, ride_id) ON DELETE RESTRICT
);

CREATE INDEX fare_shares_ride_idx ON public.fare_shares (ride_id);

CREATE TABLE public.payments (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    fare_share_id uuid NOT NULL UNIQUE REFERENCES public.fare_shares(id) ON DELETE RESTRICT,
    payer_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE RESTRICT,
    receiver_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE RESTRICT,
    method text NOT NULL CHECK (method IN ('upi', 'cash')),
    status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'payer_reported', 'confirmed', 'disputed', 'cancelled')),
    reference text,
    created_at timestamptz NOT NULL DEFAULT now(),
    reported_at timestamptz,
    confirmed_at timestamptz,
    CHECK (payer_id <> receiver_id),
    CHECK (status <> 'confirmed' OR confirmed_at IS NOT NULL),
    CHECK (status NOT IN ('payer_reported', 'confirmed', 'disputed') OR reported_at IS NOT NULL)
);

CREATE INDEX payments_payer_status_idx ON public.payments (payer_id, status);
CREATE INDEX payments_receiver_status_idx ON public.payments (receiver_id, status);

CREATE TABLE public.notifications (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE RESTRICT,
    type text NOT NULL,
    title text NOT NULL,
    message text NOT NULL,
    entity_type text,
    entity_id uuid,
    read_at timestamptz,
    created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX notifications_user_read_created_idx ON public.notifications (user_id, read_at, created_at DESC);

CREATE TABLE public.ratings (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    ride_id uuid NOT NULL REFERENCES public.rides(id) ON DELETE RESTRICT,
    rater_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE RESTRICT,
    rated_user_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE RESTRICT,
    score smallint NOT NULL CHECK (score BETWEEN 1 AND 5),
    review text,
    created_at timestamptz NOT NULL DEFAULT now(),
    UNIQUE (ride_id, rater_id, rated_user_id),
    CHECK (rater_id <> rated_user_id)
);

CREATE TABLE public.reports (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    reporter_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE RESTRICT,
    reported_user_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE RESTRICT,
    ride_id uuid REFERENCES public.rides(id) ON DELETE RESTRICT,
    reason text NOT NULL,
    description text,
    status text NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'reviewing', 'resolved', 'dismissed')),
    created_at timestamptz NOT NULL DEFAULT now(),
    resolved_at timestamptz,
    CHECK (reporter_id <> reported_user_id)
);

CREATE INDEX reports_status_created_idx ON public.reports (status, created_at);

CREATE TABLE public.admin_actions (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    admin_user_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE RESTRICT,
    action_type text NOT NULL,
    target_type text NOT NULL,
    target_id uuid NOT NULL,
    reason text,
    metadata jsonb NOT NULL DEFAULT '{}'::jsonb,
    created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX admin_actions_target_idx ON public.admin_actions (target_type, target_id, created_at DESC);

-- Keep client-facing tables fail-closed until explicit, reviewed Supabase RLS policies are added.
ALTER TABLE public.profiles ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.user_private_details ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.admin_roles ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.communities ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.community_members ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.rides ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.ride_communities ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.ride_requests ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.ride_members ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.ride_fares ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.fare_shares ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.payments ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.notifications ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.ratings ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.reports ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.admin_actions ENABLE ROW LEVEL SECURITY;

--rollback DROP TABLE public.admin_actions;
--rollback DROP TABLE public.reports;
--rollback DROP TABLE public.ratings;
--rollback DROP TABLE public.notifications;
--rollback DROP TABLE public.payments;
--rollback DROP TABLE public.fare_shares;
--rollback DROP TABLE public.ride_fares;
--rollback DROP TABLE public.ride_members;
--rollback DROP TABLE public.ride_requests;
--rollback DROP TABLE public.ride_communities;
--rollback DROP TABLE public.rides;
--rollback DROP TABLE public.community_members;
--rollback DROP TABLE public.communities;
--rollback DROP TABLE public.admin_roles;
--rollback DROP TABLE public.user_private_details;
--rollback DROP TABLE public.profiles;

--changeset vroam:002-add-creator-member-function splitStatements:false
CREATE FUNCTION public.add_creator_as_ride_member()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
    INSERT INTO public.ride_members (ride_id, user_id, origin, destination, status)
    VALUES (NEW.id, NEW.creator_id, NEW.origin, NEW.destination, 'active');
    RETURN NEW;
END;
$$;
--rollback DROP FUNCTION public.add_creator_as_ride_member();

--changeset vroam:003-add-creator-member-trigger
CREATE TRIGGER rides_add_creator_member AFTER INSERT ON public.rides
FOR EACH ROW EXECUTE FUNCTION public.add_creator_as_ride_member();
--rollback DROP TRIGGER rides_add_creator_member ON public.rides;

--changeset vroam:004-set-updated-at-function splitStatements:false
CREATE FUNCTION public.set_updated_at()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
    NEW.updated_at = now();
    RETURN NEW;
END;
$$;
--rollback DROP FUNCTION public.set_updated_at();

--changeset vroam:005-set-updated-at-triggers
CREATE TRIGGER profiles_set_updated_at BEFORE UPDATE ON public.profiles FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();
CREATE TRIGGER user_private_details_set_updated_at BEFORE UPDATE ON public.user_private_details FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();
CREATE TRIGGER communities_set_updated_at BEFORE UPDATE ON public.communities FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();
CREATE TRIGGER rides_set_updated_at BEFORE UPDATE ON public.rides FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();
--rollback DROP TRIGGER profiles_set_updated_at ON public.profiles;
--rollback DROP TRIGGER user_private_details_set_updated_at ON public.user_private_details;
--rollback DROP TRIGGER communities_set_updated_at ON public.communities;
--rollback DROP TRIGGER rides_set_updated_at ON public.rides;

-- Keep client-facing tables fail-closed until explicit, reviewed Supabase RLS policies are added.
ALTER TABLE public.profiles ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.user_private_details ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.admin_roles ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.communities ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.community_members ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.rides ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.ride_communities ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.ride_requests ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.ride_members ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.ride_fares ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.fare_shares ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.payments ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.notifications ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.ratings ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.reports ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.admin_actions ENABLE ROW LEVEL SECURITY;
