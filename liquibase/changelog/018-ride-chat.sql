--liquibase formatted sql

-- VROAM-21: one group chat per ride (decision log #24, docs/RIDE_CHAT.md).
--
--   059  Tables: ride_chats (one per ride: message counter and when the ride ended),
--        ride_messages (text messages and system lines), ride_chat_reads (each person's
--        last read message), chat_terms_acceptances, ride_chat_mutes, user_blocks,
--        ride_chat_viewing, ride_chat_push_state and ride_chat_purge_runs (counts only).
--        No client privileges; RLS on with no policies.
--   060  Internal rules and triggers: who can read, when the chat closes, the message
--        counter, live-update signals, the current terms version, a chat row for every ride
--        (and existing rides), the ride's end time, and system lines when a rider joins,
--        leaves or is removed.
--   061  Client functions: send_ride_message (terms, account status and rate limit checks),
--        list_ride_messages, get_ride_chat_summary, mark_ride_chat_read,
--        accept_ride_chat_terms, set_ride_chat_muted, set_ride_chat_viewing,
--        set_user_blocked and list_my_blocked_users.
--   062  Realtime: a signed-in user may receive broadcasts only on their own channel,
--        ride-chat-user:<their user id>.
--   063  Reports from the chat (a message or a person) and staff review: the message with
--        its neighbours (audited) and hiding a message (audited).
--   064  Chat pushes through the existing push queue: who wrote and for which ride, never
--        the text; at most one per person per ride every 5 minutes.
--   065  The daily deletion job (purge_ride_chats) and clearing a deleted account's chat data.
--
-- Who can read: the creator and riders with an active seat (ride_members.status = 'active';
-- seats stay active when a ride completes or is cancelled). Pending, rejected and withdrawn
-- requesters, riders who left or were removed, other members, staff and signed-out callers
-- can't. A rider accepted again gets a new active seat and reads the whole history again.
--
-- When it closes: at the earliest of the ride's completion, its cancellation, and 30 days
-- after departure (the ride's status never changes for the 30-day rule). Sending needs an
-- open chat and a ride that is open, locked, in_progress or awaiting_settlement. Reading
-- ends 10 days after the chat closes, worked out from the times on every call, so it ends
-- then even before any deletion job runs.
--
-- Live updates (Supabase Realtime): every change sends a broadcast to each person who can
-- read the chat at that moment, on that person's own private channel. A broadcast carries
-- only the ride id and the message number, never the text, the sender or the time: the app
-- fetches messages through list_ride_messages, which checks access again. Realtime checks
-- channel access only when a channel is joined, so a per-ride channel would keep a removed
-- rider listening; with per-user channels a removed rider is simply no longer a recipient,
-- from the moment the removal commits (sends and removals take the same ride row lock).
--
-- A message changes nothing else: no payment, seat or ride. Message text is never written to
-- notifications, logs or audit rows.

--changeset vroam:059-ride-chat-tables
--comment: Ride chat tables: one chat per ride, its messages and system lines, each person's read position, chat terms acceptances, mutes, blocks, the viewing heartbeat, push timing and the deletion job's counts. Clients get no table privileges.
CREATE TABLE public.ride_chats (
    ride_id uuid PRIMARY KEY REFERENCES public.rides(id) ON DELETE RESTRICT,
    -- The last message number used; taken under this row's lock, so numbers follow commit
    -- order and "messages after number N" never misses one.
    last_seq bigint NOT NULL DEFAULT 0 CHECK (last_seq >= 0),
    -- When the ride was completed or cancelled (rides has no cancellation time).
    ended_at timestamptz,
    end_reason text CHECK (end_reason IN ('completed', 'cancelled')),
    CHECK ((ended_at IS NULL) = (end_reason IS NULL))
);

CREATE TABLE public.ride_messages (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    ride_id uuid NOT NULL REFERENCES public.ride_chats(ride_id) ON DELETE CASCADE,
    seq bigint NOT NULL CHECK (seq > 0),
    -- text: a message; joined, left, removed: system lines about sender_id.
    kind text NOT NULL CHECK (kind IN ('text', 'joined', 'left', 'removed')),
    sender_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE RESTRICT,
    body text CHECK (body IS NULL OR char_length(body) BETWEEN 1 AND 1000),
    -- Chosen by the app for each new message, so a retry returns the first copy.
    client_message_id uuid,
    created_at timestamptz NOT NULL DEFAULT now(),
    -- Hidden by staff after a report: nobody sees the text in the chat; staff still can.
    hidden_at timestamptz,
    hidden_by uuid REFERENCES public.profiles(id) ON DELETE RESTRICT,
    -- The text was removed because the sender deleted their account.
    body_cleared_at timestamptz,
    UNIQUE (ride_id, seq),
    CHECK ((kind = 'text') = (client_message_id IS NOT NULL)),
    CHECK (kind = 'text' OR body IS NULL),
    CHECK (kind <> 'text' OR body IS NOT NULL OR body_cleared_at IS NOT NULL),
    CHECK ((hidden_at IS NULL) = (hidden_by IS NULL))
);
CREATE UNIQUE INDEX ride_messages_client_message_idx
    ON public.ride_messages (ride_id, sender_id, client_message_id)
    WHERE client_message_id IS NOT NULL;
CREATE INDEX ride_messages_sender_idx ON public.ride_messages (sender_id, created_at);

CREATE TABLE public.ride_chat_reads (
    ride_id uuid NOT NULL REFERENCES public.ride_chats(ride_id) ON DELETE CASCADE,
    user_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE RESTRICT,
    last_read_seq bigint NOT NULL DEFAULT 0 CHECK (last_read_seq >= 0),
    updated_at timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (ride_id, user_id)
);

-- The chat terms each person accepted, by version (needed before their first message).
CREATE TABLE public.chat_terms_acceptances (
    user_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
    terms_version text NOT NULL CHECK (terms_version ~ '^[a-z0-9-]{1,40}$'),
    accepted_at timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (user_id, terms_version)
);

-- Chats a person muted: no pushes for them.
CREATE TABLE public.ride_chat_mutes (
    ride_id uuid NOT NULL REFERENCES public.ride_chats(ride_id) ON DELETE CASCADE,
    user_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
    created_at timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (ride_id, user_id)
);

-- People a person blocked: their messages are hidden from the blocker in every chat and
-- they cause no pushes to the blocker. Blocking doesn't change any seat or ride.
CREATE TABLE public.user_blocks (
    blocker_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
    blocked_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
    created_at timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (blocker_id, blocked_id),
    CHECK (blocker_id <> blocked_id)
);
CREATE INDEX user_blocks_blocked_idx ON public.user_blocks (blocked_id);

-- Who has the chat screen open (a heartbeat every 30 seconds): no pushes while viewing.
CREATE TABLE public.ride_chat_viewing (
    ride_id uuid NOT NULL REFERENCES public.ride_chats(ride_id) ON DELETE CASCADE,
    user_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
    seen_at timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (ride_id, user_id)
);

-- When each person last got a chat push for each ride (at most one every 5 minutes).
CREATE TABLE public.ride_chat_push_state (
    ride_id uuid NOT NULL REFERENCES public.ride_chats(ride_id) ON DELETE CASCADE,
    user_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
    last_pushed_at timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (ride_id, user_id)
);

-- What each run of the daily deletion job did: counts only, never text or ids.
CREATE TABLE public.ride_chat_purge_runs (
    id bigserial PRIMARY KEY,
    ran_at timestamptz NOT NULL DEFAULT now(),
    messages_deleted integer NOT NULL CHECK (messages_deleted >= 0),
    texts_cleared integer NOT NULL CHECK (texts_cleared >= 0),
    chats_purged integer NOT NULL CHECK (chats_purged >= 0)
);

ALTER TABLE public.ride_chats ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.ride_messages ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.ride_chat_reads ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.chat_terms_acceptances ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.ride_chat_mutes ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.user_blocks ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.ride_chat_viewing ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.ride_chat_push_state ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.ride_chat_purge_runs ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.ride_chats, public.ride_messages, public.ride_chat_reads,
    public.chat_terms_acceptances, public.ride_chat_mutes, public.user_blocks,
    public.ride_chat_viewing, public.ride_chat_push_state, public.ride_chat_purge_runs
    FROM PUBLIC, anon, authenticated;
REVOKE ALL ON SEQUENCE public.ride_chat_purge_runs_id_seq FROM PUBLIC, anon, authenticated;
--rollback DROP TABLE public.ride_chat_purge_runs;
--rollback DROP TABLE public.ride_chat_push_state;
--rollback DROP TABLE public.ride_chat_viewing;
--rollback DROP TABLE public.user_blocks;
--rollback DROP TABLE public.ride_chat_mutes;
--rollback DROP TABLE public.chat_terms_acceptances;
--rollback DROP TABLE public.ride_chat_reads;
--rollback DROP TABLE public.ride_messages;
--rollback DROP TABLE public.ride_chats;

--changeset vroam:060-ride-chat-rules splitStatements:false
--comment: Internal ride chat rules (closing time, who can read, the message counter, live-update signals) and the triggers that keep a chat row per ride, record when a ride ends, and add system lines when riders join, leave or are removed.

-- The moment the chat closes: the ride's end, or 30 days after departure if earlier.
CREATE FUNCTION public.ride_chat_closes_at(p_ended_at timestamptz, p_departure timestamptz)
RETURNS timestamptz
LANGUAGE sql
IMMUTABLE
SET search_path = ''
AS $$
    SELECT LEAST(COALESCE(p_ended_at, 'infinity'::timestamptz), p_departure + interval '30 days');
$$;

-- Whether p_user_id may read the ride's chat now: an active seat (the creator has one too)
-- and less than 10 days since the chat closed.
CREATE FUNCTION public.ride_chat_can_read(p_ride_id uuid, p_user_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SET search_path = ''
AS $$
    SELECT p_user_id IS NOT NULL AND EXISTS (
        SELECT 1
        FROM public.rides r
        JOIN public.ride_chats c ON c.ride_id = r.id
        JOIN public.ride_members m ON m.ride_id = r.id
        WHERE r.id = p_ride_id
          AND m.user_id = p_user_id
          AND m.status = 'active'
          AND now() < public.ride_chat_closes_at(c.ended_at, r.departure_time) + interval '10 days'
    );
$$;

-- Sends a live-update signal to everyone who can read the chat now, on their own channel.
-- The payload is only the ride id and the latest message number.
CREATE FUNCTION public.ride_chat_signal_readers(p_ride_id uuid, p_event text, p_seq bigint)
RETURNS void
LANGUAGE plpgsql
SET search_path = ''
AS $$
DECLARE
    v_user_id uuid;
BEGIN
    FOR v_user_id IN
        SELECT m.user_id FROM public.ride_members m
        WHERE m.ride_id = p_ride_id AND m.status = 'active'
          AND public.ride_chat_can_read(p_ride_id, m.user_id)
    LOOP
        PERFORM public.ride_chat_signal_user(v_user_id, p_ride_id, p_event, p_seq);
    END LOOP;
END;
$$;

CREATE FUNCTION public.ride_chat_signal_user(p_user_id uuid, p_ride_id uuid, p_event text, p_seq bigint)
RETURNS void
LANGUAGE sql
SET search_path = ''
AS $$
    SELECT realtime.send(
        jsonb_build_object('rideId', p_ride_id, 'seq', p_seq),
        p_event,
        'ride-chat-user:' || p_user_id::text,
        true
    );
$$;

-- Adds one message or system line under the chat row's lock and signals the readers.
-- Callers hold the ride row lock (send_ride_message: FOR SHARE; ride changes: FOR UPDATE).
CREATE FUNCTION public.ride_chat_append(
    p_ride_id uuid,
    p_kind text,
    p_sender_id uuid,
    p_body text,
    p_client_message_id uuid
)
RETURNS public.ride_messages
LANGUAGE plpgsql
SET search_path = ''
AS $$
DECLARE
    v_seq bigint;
    v_message public.ride_messages%ROWTYPE;
BEGIN
    UPDATE public.ride_chats SET last_seq = last_seq + 1 WHERE ride_id = p_ride_id
    RETURNING last_seq INTO v_seq;
    INSERT INTO public.ride_messages (ride_id, seq, kind, sender_id, body, client_message_id)
    VALUES (p_ride_id, v_seq, p_kind, p_sender_id, p_body, p_client_message_id)
    RETURNING * INTO v_message;
    PERFORM public.ride_chat_signal_readers(p_ride_id, 'message', v_seq);
    RETURN v_message;
END;
$$;

-- The chat terms people must accept before their first message (docs/TERMS_OF_USE.md). A new
-- version means everyone accepts again before sending.
CREATE FUNCTION public.ride_chat_terms_version()
RETURNS text
LANGUAGE sql
IMMUTABLE
SET search_path = ''
AS $$
    SELECT 'ride-chat-2026-12'::text;
$$;

-- Whether new messages and system lines may be added: the ride isn't over and the chat
-- hasn't reached its 30-day close.
CREATE FUNCTION public.ride_chat_is_open(p_ride public.rides)
RETURNS boolean
LANGUAGE sql
STABLE
SET search_path = ''
AS $$
    SELECT p_ride.status IN ('open', 'locked', 'in_progress', 'awaiting_settlement')
       AND now() < p_ride.departure_time + interval '30 days';
$$;

-- Every ride gets its chat row when it is created.
CREATE FUNCTION public.create_ride_chat()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
    INSERT INTO public.ride_chats (ride_id) VALUES (NEW.id);
    RETURN NULL;
END;
$$;
CREATE TRIGGER rides_create_chat
AFTER INSERT ON public.rides
FOR EACH ROW EXECUTE FUNCTION public.create_ride_chat();

-- A completed or cancelled ride closes its chat now (the first end only) and tells open
-- chat screens to refresh.
CREATE FUNCTION public.record_ride_chat_end()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
DECLARE
    v_seq bigint;
BEGIN
    UPDATE public.ride_chats
    SET ended_at = now(), end_reason = NEW.status
    WHERE ride_id = NEW.id AND ended_at IS NULL
    RETURNING last_seq INTO v_seq;
    IF FOUND THEN
        PERFORM public.ride_chat_signal_readers(NEW.id, 'closed', v_seq);
    END IF;
    RETURN NULL;
END;
$$;
CREATE TRIGGER rides_record_chat_end
AFTER UPDATE OF status ON public.rides
FOR EACH ROW
WHEN (NEW.status IN ('completed', 'cancelled') AND OLD.status IS DISTINCT FROM NEW.status)
EXECUTE FUNCTION public.record_ride_chat_end();

-- A rider joining (accepted), leaving or being removed adds a system line while the chat is
-- open, and tells that rider's own channel that their access changed. A rider who leaves
-- or is removed is no longer active, so they get no signal for the line about them.
CREATE FUNCTION public.ride_chat_member_changed()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
DECLARE
    v_ride public.rides%ROWTYPE;
    v_kind text;
    v_seq bigint;
BEGIN
    SELECT * INTO v_ride FROM public.rides r WHERE r.id = NEW.ride_id;
    IF NEW.user_id = v_ride.creator_id THEN
        RETURN NULL;
    END IF;
    v_kind := CASE
        WHEN TG_OP = 'INSERT' THEN 'joined'
        WHEN NEW.status = 'removed' THEN 'removed'
        ELSE 'left'
    END;
    IF public.ride_chat_is_open(v_ride) THEN
        PERFORM public.ride_chat_append(NEW.ride_id, v_kind, NEW.user_id, NULL, NULL);
    END IF;
    SELECT c.last_seq INTO v_seq FROM public.ride_chats c WHERE c.ride_id = NEW.ride_id;
    PERFORM public.ride_chat_signal_user(NEW.user_id, NEW.ride_id, 'access', v_seq);
    RETURN NULL;
END;
$$;
CREATE TRIGGER ride_members_chat_joined
AFTER INSERT ON public.ride_members
FOR EACH ROW WHEN (NEW.status = 'active')
EXECUTE FUNCTION public.ride_chat_member_changed();
CREATE TRIGGER ride_members_chat_left
AFTER UPDATE OF status ON public.ride_members
FOR EACH ROW WHEN (OLD.status = 'active' AND NEW.status IN ('cancelled', 'removed'))
EXECUTE FUNCTION public.ride_chat_member_changed();

-- Existing rides: one chat each. Completed rides ended at completion; for cancelled rides,
-- which kept no cancellation time, the last update is the closest record.
INSERT INTO public.ride_chats (ride_id, ended_at, end_reason)
SELECT r.id,
       CASE r.status WHEN 'completed' THEN r.completed_at WHEN 'cancelled' THEN r.updated_at END,
       CASE WHEN r.status IN ('completed', 'cancelled') THEN r.status END
FROM public.rides r;

REVOKE ALL ON FUNCTION public.ride_chat_closes_at(timestamptz, timestamptz) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.ride_chat_can_read(uuid, uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.ride_chat_signal_readers(uuid, text, bigint) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.ride_chat_signal_user(uuid, uuid, text, bigint) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.ride_chat_append(uuid, text, uuid, text, uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.ride_chat_is_open(public.rides) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.ride_chat_terms_version() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.create_ride_chat() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.record_ride_chat_end() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.ride_chat_member_changed() FROM PUBLIC, anon, authenticated;
--rollback DELETE FROM public.ride_chat_reads;
--rollback DELETE FROM public.ride_messages;
--rollback DELETE FROM public.ride_chats;
--rollback DROP TRIGGER ride_members_chat_left ON public.ride_members;
--rollback DROP TRIGGER ride_members_chat_joined ON public.ride_members;
--rollback DROP FUNCTION public.ride_chat_member_changed();
--rollback DROP TRIGGER rides_record_chat_end ON public.rides;
--rollback DROP FUNCTION public.record_ride_chat_end();
--rollback DROP TRIGGER rides_create_chat ON public.rides;
--rollback DROP FUNCTION public.create_ride_chat();
--rollback DROP FUNCTION public.ride_chat_terms_version();
--rollback DROP FUNCTION public.ride_chat_is_open(public.rides);
--rollback DROP FUNCTION public.ride_chat_append(uuid, text, uuid, text, uuid);
--rollback DROP FUNCTION public.ride_chat_signal_user(uuid, uuid, text, bigint);
--rollback DROP FUNCTION public.ride_chat_signal_readers(uuid, text, bigint);
--rollback DROP FUNCTION public.ride_chat_can_read(uuid, uuid);
--rollback DROP FUNCTION public.ride_chat_closes_at(timestamptz, timestamptz);

--changeset vroam:061-ride-chat-functions splitStatements:false
--comment: Client functions for ride chat: send a message (access, open chat, account status, terms, text and rate limit checked under the ride row lock; a retry returns the first copy), list messages, the chat summary, marking messages read, accepting the chat terms, muting, the viewing heartbeat, and blocking people.

-- Sends a text message. Errors: 28000 not signed in; 22023 no client message id; VRM01 no
-- access to this chat; VRM02 the chat is closed; VRM06 the account is suspended or blocked;
-- VRM04 the current chat terms aren't accepted; VRM03 empty or longer than 1,000 characters
-- (after trimming); VRM05 more than 10 messages a minute or 300 a day (HINT minute or day).
-- Calling again with the same client message id returns the first message instead of a copy.
CREATE FUNCTION public.send_ride_message(p_ride_id uuid, p_client_message_id uuid, p_body text)
RETURNS TABLE (message_id uuid, seq bigint, created_at timestamptz)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
#variable_conflict use_column
DECLARE
    v_user_id uuid := auth.uid();
    v_ride public.rides%ROWTYPE;
    v_body text;
    v_message public.ride_messages%ROWTYPE;
BEGIN
    IF v_user_id IS NULL THEN
        RAISE EXCEPTION 'Not signed in' USING ERRCODE = '28000';
    END IF;
    IF p_client_message_id IS NULL THEN
        RAISE EXCEPTION 'A message id is required' USING ERRCODE = '22023';
    END IF;
    -- Same lock every ride change takes first (shared here, so sends don't wait for each
    -- other): a leave, removal, completion or cancellation commits wholly before or after.
    SELECT * INTO v_ride FROM public.rides r WHERE r.id = p_ride_id FOR SHARE;
    IF NOT FOUND OR NOT public.ride_chat_can_read(p_ride_id, v_user_id) THEN
        RAISE EXCEPTION 'You don''t have access to this chat' USING ERRCODE = 'VRM01';
    END IF;

    -- The message counter's lock, taken before looking for an earlier copy: a simultaneous
    -- retry waits here and then finds the first copy instead of failing on the unique index.
    PERFORM 1 FROM public.ride_chats c WHERE c.ride_id = p_ride_id FOR UPDATE;
    SELECT * INTO v_message FROM public.ride_messages m
    WHERE m.ride_id = p_ride_id AND m.sender_id = v_user_id
      AND m.client_message_id = p_client_message_id;
    IF FOUND THEN
        RETURN QUERY SELECT v_message.id, v_message.seq, v_message.created_at;
        RETURN;
    END IF;

    IF NOT public.ride_chat_is_open(v_ride) THEN
        RAISE EXCEPTION 'This chat is closed' USING ERRCODE = 'VRM02';
    END IF;
    IF EXISTS (SELECT 1 FROM public.profiles p WHERE p.id = v_user_id AND p.status <> 'active') THEN
        RAISE EXCEPTION 'Your account can''t send messages' USING ERRCODE = 'VRM06';
    END IF;
    IF NOT EXISTS (
        SELECT 1 FROM public.chat_terms_acceptances t
        WHERE t.user_id = v_user_id AND t.terms_version = public.ride_chat_terms_version()
    ) THEN
        RAISE EXCEPTION 'Accept the chat terms first' USING ERRCODE = 'VRM04';
    END IF;
    v_body := regexp_replace(COALESCE(p_body, ''), '^\s+|\s+$', '', 'g');
    IF v_body = '' OR char_length(v_body) > 1000 THEN
        RAISE EXCEPTION 'Write a message of up to 1,000 characters' USING ERRCODE = 'VRM03';
    END IF;

    -- Rate limit per person across all chats. The lock is held until commit, so the next send
    -- from the same person waits and then counts this one.
    PERFORM pg_advisory_xact_lock(hashtextextended('ride-chat-send:' || v_user_id::text, 0));
    IF (SELECT count(*) FROM public.ride_messages m
        WHERE m.sender_id = v_user_id AND m.kind = 'text'
          AND m.created_at > clock_timestamp() - interval '1 minute') >= 10 THEN
        RAISE EXCEPTION 'You''re sending messages too quickly' USING ERRCODE = 'VRM05', HINT = 'minute';
    END IF;
    IF (SELECT count(*) FROM public.ride_messages m
        WHERE m.sender_id = v_user_id AND m.kind = 'text'
          AND m.created_at > clock_timestamp() - interval '1 day') >= 300 THEN
        RAISE EXCEPTION 'You''ve reached today''s message limit' USING ERRCODE = 'VRM05', HINT = 'day';
    END IF;

    v_message := public.ride_chat_append(p_ride_id, 'text', v_user_id, v_body, p_client_message_id);
    RETURN QUERY SELECT v_message.id, v_message.seq, v_message.created_at;
END;
$$;

-- Messages and system lines, oldest first, with the sender's current name and photo.
-- p_after_seq: the messages after that number (catching up); p_before_seq: the page before
-- that number (scrolling up); neither: the latest page. Up to p_limit (1–100, default 50).
-- state: visible; hidden (by staff after a report); removed (the sender deleted their
-- account); blocked (from someone the caller blocked). body is returned only when visible.
-- client_message_id is returned for the caller's own messages only, so the app can match a
-- message whose send reply was lost to the copy it is still showing as unsent.
CREATE FUNCTION public.list_ride_messages(
    p_ride_id uuid,
    p_after_seq bigint DEFAULT NULL,
    p_before_seq bigint DEFAULT NULL,
    p_limit integer DEFAULT 50
)
RETURNS TABLE (
    message_id uuid,
    seq bigint,
    kind text,
    sender_id uuid,
    sender_name text,
    sender_photo_url text,
    sender_is_creator boolean,
    body text,
    created_at timestamptz,
    client_message_id uuid,
    state text
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
#variable_conflict use_column
DECLARE
    v_user_id uuid := auth.uid();
    v_limit integer := LEAST(GREATEST(COALESCE(p_limit, 50), 1), 100);
BEGIN
    IF v_user_id IS NULL THEN
        RAISE EXCEPTION 'Not signed in' USING ERRCODE = '28000';
    END IF;
    IF NOT public.ride_chat_can_read(p_ride_id, v_user_id) THEN
        RAISE EXCEPTION 'You don''t have access to this chat' USING ERRCODE = 'VRM01';
    END IF;
    RETURN QUERY
    SELECT page.id, page.seq, page.kind, page.sender_id, p.display_name, p.profile_photo_url,
           page.sender_id = r.creator_id,
           CASE WHEN page.state = 'visible' THEN page.body END,
           page.created_at,
           CASE WHEN page.sender_id = v_user_id THEN page.client_message_id END,
           page.state
    FROM (
        SELECT m.*,
               CASE
                   WHEN m.kind <> 'text' THEN 'visible'
                   WHEN m.hidden_at IS NOT NULL THEN 'hidden'
                   WHEN m.body IS NULL THEN 'removed'
                   WHEN m.sender_id <> v_user_id AND EXISTS (
                       SELECT 1 FROM public.user_blocks b
                       WHERE b.blocker_id = v_user_id AND b.blocked_id = m.sender_id) THEN 'blocked'
                   ELSE 'visible'
               END AS state
        FROM public.ride_messages m
        WHERE m.ride_id = p_ride_id
          AND (p_after_seq IS NULL OR m.seq > p_after_seq)
          AND (p_before_seq IS NULL OR m.seq < p_before_seq)
        ORDER BY CASE WHEN p_after_seq IS NULL THEN -m.seq ELSE m.seq END
        LIMIT v_limit
    ) page
    JOIN public.profiles p ON p.id = page.sender_id
    JOIN public.rides r ON r.id = page.ride_id
    ORDER BY page.seq;
END;
$$;

-- The caller's view of one ride's chat. can_read false means no access (or the chat has
-- gone), with nothing else returned. close_reason: completed, cancelled or expired (the
-- 30-day rule), or null while open. delete_on: when the chat stops being readable and its
-- messages are deleted. unread_count: others' visible messages after the caller's read
-- position. terms_version: the chat terms to accept before sending (terms_accepted).
CREATE FUNCTION public.get_ride_chat_summary(p_ride_id uuid)
RETURNS TABLE (
    can_read boolean,
    can_send boolean,
    close_reason text,
    closes_at timestamptz,
    delete_on timestamptz,
    last_seq bigint,
    unread_count integer,
    muted boolean,
    terms_version text,
    terms_accepted boolean
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
#variable_conflict use_column
DECLARE
    v_user_id uuid := auth.uid();
    v_ride public.rides%ROWTYPE;
    v_chat public.ride_chats%ROWTYPE;
    v_closes timestamptz;
    v_read_seq bigint;
    v_open boolean;
BEGIN
    IF v_user_id IS NULL THEN
        RAISE EXCEPTION 'Not signed in' USING ERRCODE = '28000';
    END IF;
    IF NOT public.ride_chat_can_read(p_ride_id, v_user_id) THEN
        RETURN QUERY SELECT false, false, NULL::text, NULL::timestamptz, NULL::timestamptz,
                            NULL::bigint, NULL::integer, NULL::boolean, NULL::text, NULL::boolean;
        RETURN;
    END IF;
    SELECT * INTO v_ride FROM public.rides r WHERE r.id = p_ride_id;
    SELECT * INTO v_chat FROM public.ride_chats c WHERE c.ride_id = p_ride_id;
    v_closes := public.ride_chat_closes_at(v_chat.ended_at, v_ride.departure_time);
    v_open := public.ride_chat_is_open(v_ride);
    SELECT x.last_read_seq INTO v_read_seq FROM public.ride_chat_reads x
    WHERE x.ride_id = p_ride_id AND x.user_id = v_user_id;
    RETURN QUERY SELECT
        true,
        v_open,
        CASE
            WHEN v_open THEN NULL
            WHEN v_chat.ended_at IS NOT NULL AND v_chat.ended_at <= v_ride.departure_time + interval '30 days'
                THEN v_chat.end_reason
            ELSE 'expired'
        END,
        CASE WHEN v_open THEN NULL ELSE v_closes END,
        CASE WHEN v_open THEN NULL ELSE v_closes + interval '10 days' END,
        v_chat.last_seq,
        (SELECT count(*)::integer FROM public.ride_messages m
         WHERE m.ride_id = p_ride_id AND m.kind = 'text' AND m.sender_id <> v_user_id
           AND m.seq > COALESCE(v_read_seq, 0) AND m.hidden_at IS NULL AND m.body IS NOT NULL
           AND NOT EXISTS (SELECT 1 FROM public.user_blocks b
                           WHERE b.blocker_id = v_user_id AND b.blocked_id = m.sender_id)),
        EXISTS (SELECT 1 FROM public.ride_chat_mutes u WHERE u.ride_id = p_ride_id AND u.user_id = v_user_id),
        public.ride_chat_terms_version(),
        EXISTS (SELECT 1 FROM public.chat_terms_acceptances t
                WHERE t.user_id = v_user_id AND t.terms_version = public.ride_chat_terms_version());
END;
$$;

-- Moves the caller's read position forward to p_seq (never back, never past the last
-- message). Returns the position now stored.
CREATE FUNCTION public.mark_ride_chat_read(p_ride_id uuid, p_seq bigint)
RETURNS bigint
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
#variable_conflict use_column
DECLARE
    v_user_id uuid := auth.uid();
    v_last bigint;
    v_stored bigint;
BEGIN
    IF v_user_id IS NULL THEN
        RAISE EXCEPTION 'Not signed in' USING ERRCODE = '28000';
    END IF;
    IF NOT public.ride_chat_can_read(p_ride_id, v_user_id) THEN
        RAISE EXCEPTION 'You don''t have access to this chat' USING ERRCODE = 'VRM01';
    END IF;
    SELECT c.last_seq INTO v_last FROM public.ride_chats c WHERE c.ride_id = p_ride_id;
    INSERT INTO public.ride_chat_reads AS x (ride_id, user_id, last_read_seq)
    VALUES (p_ride_id, v_user_id, LEAST(GREATEST(COALESCE(p_seq, 0), 0), v_last))
    ON CONFLICT (ride_id, user_id) DO UPDATE
        SET last_read_seq = GREATEST(x.last_read_seq, EXCLUDED.last_read_seq), updated_at = now()
    RETURNING x.last_read_seq INTO v_stored;
    RETURN v_stored;
END;
$$;

-- Records that the caller accepted the chat terms. p_version must be the current version
-- (VRM04 otherwise: the app shows outdated terms). Accepting again changes nothing.
CREATE FUNCTION public.accept_ride_chat_terms(p_version text)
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
    IF p_version IS DISTINCT FROM public.ride_chat_terms_version() THEN
        RAISE EXCEPTION 'These chat terms are out of date' USING ERRCODE = 'VRM04';
    END IF;
    INSERT INTO public.chat_terms_acceptances (user_id, terms_version)
    VALUES (v_user_id, p_version)
    ON CONFLICT (user_id, terms_version) DO NOTHING;
    RETURN p_version;
END;
$$;

-- Mutes or unmutes pushes for one chat the caller can read. Returns the new setting.
CREATE FUNCTION public.set_ride_chat_muted(p_ride_id uuid, p_muted boolean)
RETURNS boolean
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
    IF p_muted IS NULL THEN
        RAISE EXCEPTION 'Choose muted or not' USING ERRCODE = '22023';
    END IF;
    IF NOT public.ride_chat_can_read(p_ride_id, v_user_id) THEN
        RAISE EXCEPTION 'You don''t have access to this chat' USING ERRCODE = 'VRM01';
    END IF;
    IF p_muted THEN
        INSERT INTO public.ride_chat_mutes (ride_id, user_id) VALUES (p_ride_id, v_user_id)
        ON CONFLICT (ride_id, user_id) DO NOTHING;
    ELSE
        DELETE FROM public.ride_chat_mutes u WHERE u.ride_id = p_ride_id AND u.user_id = v_user_id;
    END IF;
    RETURN p_muted;
END;
$$;

-- The chat screen's heartbeat (every 30 seconds while open): no pushes to someone viewing
-- the chat. p_viewing false when the screen closes.
CREATE FUNCTION public.set_ride_chat_viewing(p_ride_id uuid, p_viewing boolean)
RETURNS void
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
    IF COALESCE(p_viewing, false) THEN
        IF NOT public.ride_chat_can_read(p_ride_id, v_user_id) THEN
            RAISE EXCEPTION 'You don''t have access to this chat' USING ERRCODE = 'VRM01';
        END IF;
        INSERT INTO public.ride_chat_viewing AS v (ride_id, user_id) VALUES (p_ride_id, v_user_id)
        ON CONFLICT (ride_id, user_id) DO UPDATE SET seen_at = now();
    ELSE
        DELETE FROM public.ride_chat_viewing v WHERE v.ride_id = p_ride_id AND v.user_id = v_user_id;
    END IF;
END;
$$;

-- Blocks or unblocks a person for the caller: a blocked person's messages are hidden from the
-- caller in every chat and cause no pushes to them. Nothing else changes: both stay on any
-- ride they share. VRM07 for the caller themselves or an unknown person. Returns the setting.
CREATE FUNCTION public.set_user_blocked(p_user_id uuid, p_blocked boolean)
RETURNS boolean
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
    IF p_blocked IS NULL THEN
        RAISE EXCEPTION 'Choose blocked or not' USING ERRCODE = '22023';
    END IF;
    IF p_user_id IS NULL OR p_user_id = v_user_id
       OR NOT EXISTS (SELECT 1 FROM public.profiles p WHERE p.id = p_user_id) THEN
        RAISE EXCEPTION 'You can''t block this person' USING ERRCODE = 'VRM07';
    END IF;
    IF p_blocked THEN
        INSERT INTO public.user_blocks (blocker_id, blocked_id) VALUES (v_user_id, p_user_id)
        ON CONFLICT (blocker_id, blocked_id) DO NOTHING;
    ELSE
        DELETE FROM public.user_blocks b WHERE b.blocker_id = v_user_id AND b.blocked_id = p_user_id;
    END IF;
    RETURN p_blocked;
END;
$$;

-- The people the caller blocked, newest first, with their current name.
CREATE FUNCTION public.list_my_blocked_users()
RETURNS TABLE (user_id uuid, display_name text, blocked_at timestamptz)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
#variable_conflict use_column
DECLARE
    v_user_id uuid := auth.uid();
BEGIN
    IF v_user_id IS NULL THEN
        RAISE EXCEPTION 'Not signed in' USING ERRCODE = '28000';
    END IF;
    RETURN QUERY
    SELECT b.blocked_id, p.display_name, b.created_at
    FROM public.user_blocks b JOIN public.profiles p ON p.id = b.blocked_id
    WHERE b.blocker_id = v_user_id
    ORDER BY b.created_at DESC, b.blocked_id;
END;
$$;

REVOKE ALL ON FUNCTION public.send_ride_message(uuid, uuid, text) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.list_ride_messages(uuid, bigint, bigint, integer) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.get_ride_chat_summary(uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.mark_ride_chat_read(uuid, bigint) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.accept_ride_chat_terms(text) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.set_ride_chat_muted(uuid, boolean) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.set_ride_chat_viewing(uuid, boolean) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.set_user_blocked(uuid, boolean) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.list_my_blocked_users() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.send_ride_message(uuid, uuid, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.list_ride_messages(uuid, bigint, bigint, integer) TO authenticated;
GRANT EXECUTE ON FUNCTION public.get_ride_chat_summary(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.mark_ride_chat_read(uuid, bigint) TO authenticated;
GRANT EXECUTE ON FUNCTION public.accept_ride_chat_terms(text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.set_ride_chat_muted(uuid, boolean) TO authenticated;
GRANT EXECUTE ON FUNCTION public.set_ride_chat_viewing(uuid, boolean) TO authenticated;
GRANT EXECUTE ON FUNCTION public.set_user_blocked(uuid, boolean) TO authenticated;
GRANT EXECUTE ON FUNCTION public.list_my_blocked_users() TO authenticated;
--rollback DROP FUNCTION public.list_my_blocked_users();
--rollback DROP FUNCTION public.set_user_blocked(uuid, boolean);
--rollback DROP FUNCTION public.set_ride_chat_viewing(uuid, boolean);
--rollback DROP FUNCTION public.set_ride_chat_muted(uuid, boolean);
--rollback DROP FUNCTION public.accept_ride_chat_terms(text);
--rollback DROP FUNCTION public.mark_ride_chat_read(uuid, bigint);
--rollback DROP FUNCTION public.get_ride_chat_summary(uuid);
--rollback DROP FUNCTION public.list_ride_messages(uuid, bigint, bigint, integer);
--rollback DROP FUNCTION public.send_ride_message(uuid, uuid, text);

--changeset vroam:062-ride-chat-realtime-policy
--comment: Realtime private channels: a signed-in user may receive broadcasts only on ride-chat-user:<their own user id>. No insert policy, so no client can broadcast on these channels.
CREATE POLICY ride_chat_receive_own_signals ON realtime.messages
FOR SELECT TO authenticated
USING (
    realtime.messages.extension = 'broadcast'
    AND (SELECT realtime.topic()) = 'ride-chat-user:' || (SELECT auth.uid())::text
);
--rollback DROP POLICY ride_chat_receive_own_signals ON realtime.messages;

--changeset vroam:063-ride-chat-reports splitStatements:false
--comment: Reporting a chat message or person, and staff review: the reported message with the 5 before and after it (each view audited, no text in the audit row) and hiding a message (audited).
ALTER TABLE public.reports
    ADD COLUMN message_id uuid REFERENCES public.ride_messages(id) ON DELETE SET NULL,
    ADD COLUMN from_ride_chat boolean NOT NULL DEFAULT false;
CREATE INDEX reports_message_idx ON public.reports (message_id) WHERE message_id IS NOT NULL;

-- The label staff see for a chat report reason; null for an unknown reason.
CREATE FUNCTION public.ride_chat_report_reason_label(p_reason text)
RETURNS text
LANGUAGE sql
IMMUTABLE
SET search_path = ''
AS $$
    SELECT CASE p_reason
        WHEN 'harassment' THEN 'Ride chat: harassment or bullying'
        WHEN 'hate' THEN 'Ride chat: hate speech'
        WHEN 'sexual' THEN 'Ride chat: sexual content'
        WHEN 'spam_scam' THEN 'Ride chat: spam or a scam'
        WHEN 'private_info' THEN 'Ride chat: sharing private information'
        WHEN 'threats' THEN 'Ride chat: threats or violence'
        WHEN 'other' THEN 'Ride chat: something else'
    END;
$$;

-- Reports a chat message (p_message_id; the person is its sender) or a person on the ride
-- (p_reported_user_id, p_message_id null). The caller must be able to read the chat. Reasons:
-- harassment, hate, sexual, spam_scam, private_info, threats, other; p_details is optional (up
-- to 500 characters). The message text is never copied into the report: staff read it through
-- admin_get_report_chat_context. Reporting the same thing again while the first report is
-- open returns the first report. Errors: VRM01 no access; VRM08 an invalid report (reason,
-- details, message or person); VRM05 more than 20 reports a day.
CREATE FUNCTION public.report_ride_chat(
    p_ride_id uuid,
    p_message_id uuid,
    p_reported_user_id uuid,
    p_reason text,
    p_details text
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_user_id uuid := auth.uid();
    v_label text := public.ride_chat_report_reason_label(p_reason);
    v_details text := NULLIF(btrim(COALESCE(p_details, '')), '');
    v_reported uuid;
    v_report_id uuid;
BEGIN
    IF v_user_id IS NULL THEN
        RAISE EXCEPTION 'Not signed in' USING ERRCODE = '28000';
    END IF;
    IF NOT public.ride_chat_can_read(p_ride_id, v_user_id) THEN
        RAISE EXCEPTION 'You don''t have access to this chat' USING ERRCODE = 'VRM01';
    END IF;
    IF v_label IS NULL THEN
        RAISE EXCEPTION 'Choose a reason' USING ERRCODE = 'VRM08';
    END IF;
    IF char_length(v_details) > 500 THEN
        RAISE EXCEPTION 'Details can be up to 500 characters' USING ERRCODE = 'VRM08';
    END IF;
    IF p_message_id IS NOT NULL THEN
        SELECT m.sender_id INTO v_reported FROM public.ride_messages m
        WHERE m.id = p_message_id AND m.ride_id = p_ride_id AND m.kind = 'text';
    ELSIF EXISTS (SELECT 1 FROM public.ride_members m
                  WHERE m.ride_id = p_ride_id AND m.user_id = p_reported_user_id) THEN
        v_reported := p_reported_user_id;
    END IF;
    IF v_reported IS NULL OR v_reported = v_user_id THEN
        RAISE EXCEPTION 'This can''t be reported' USING ERRCODE = 'VRM08';
    END IF;

    -- One report at a time per reporter, so duplicates and the daily count are exact.
    PERFORM pg_advisory_xact_lock(hashtextextended('ride-chat-report:' || v_user_id::text, 0));
    SELECT rp.id INTO v_report_id FROM public.reports rp
    WHERE rp.reporter_id = v_user_id AND rp.reported_user_id = v_reported
      AND rp.ride_id = p_ride_id AND rp.message_id IS NOT DISTINCT FROM p_message_id
      AND rp.from_ride_chat AND rp.status IN ('open', 'reviewing')
    LIMIT 1;
    IF v_report_id IS NOT NULL THEN
        RETURN v_report_id;
    END IF;
    IF (SELECT count(*) FROM public.reports rp
        WHERE rp.reporter_id = v_user_id AND rp.created_at > now() - interval '1 day') >= 20 THEN
        RAISE EXCEPTION 'You''ve sent many reports today' USING ERRCODE = 'VRM05', HINT = 'day';
    END IF;
    INSERT INTO public.reports (reporter_id, reported_user_id, ride_id, reason, description, message_id, from_ride_chat)
    VALUES (v_user_id, v_reported, p_ride_id, v_label, v_details, p_message_id, true)
    RETURNING id INTO v_report_id;
    RETURN v_report_id;
END;
$$;

-- For staff reviewing a chat report: the reported message (or, for a report about a person,
-- that person's last message before the report) with up to 5 messages before and after it,
-- including hidden ones and after the chat's readable days. Every call is recorded in the
-- audit log with the number of messages shown, never their text. VRA02 when the report isn't
-- from a ride chat.
CREATE FUNCTION public.admin_get_report_chat_context(p_report_id uuid)
RETURNS TABLE (
    message_id uuid,
    seq bigint,
    kind text,
    sender_id uuid,
    sender_name text,
    body text,
    created_at timestamptz,
    is_reported boolean,
    hidden boolean
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
#variable_conflict use_column
DECLARE
    v_actor uuid := public.require_staff(false);
    v_report public.reports%ROWTYPE;
    v_center bigint;
    v_count integer;
BEGIN
    SELECT * INTO v_report FROM public.reports rp WHERE rp.id = p_report_id;
    IF NOT FOUND OR NOT v_report.from_ride_chat THEN
        RAISE EXCEPTION 'This report has no chat messages' USING ERRCODE = 'VRA02';
    END IF;
    IF v_report.message_id IS NOT NULL THEN
        SELECT m.seq INTO v_center FROM public.ride_messages m WHERE m.id = v_report.message_id;
    ELSE
        SELECT max(m.seq) INTO v_center FROM public.ride_messages m
        WHERE m.ride_id = v_report.ride_id AND m.sender_id = v_report.reported_user_id
          AND m.kind = 'text' AND m.created_at <= v_report.created_at;
    END IF;
    RETURN QUERY
    SELECT m.id, m.seq, m.kind, m.sender_id, p.display_name, m.body, m.created_at,
           m.id IS NOT DISTINCT FROM v_report.message_id, m.hidden_at IS NOT NULL
    FROM public.ride_messages m JOIN public.profiles p ON p.id = m.sender_id
    WHERE v_center IS NOT NULL AND m.ride_id = v_report.ride_id
      AND m.seq BETWEEN v_center - 5 AND v_center + 5
    ORDER BY m.seq;
    GET DIAGNOSTICS v_count = ROW_COUNT;
    PERFORM public.record_admin_action(
        v_actor, 'report_chat_viewed', 'report', p_report_id, NULL,
        jsonb_build_object('messages', v_count)
    );
END;
$$;

-- Hides a message from a chat report's ride (moderator+, a reason is required): everyone in
-- the chat sees "hidden by VROAM staff" instead of the text; staff still see it while it is
-- kept. Audited with the message id, never its text. Hiding again changes nothing.
CREATE FUNCTION public.admin_hide_ride_message(p_report_id uuid, p_message_id uuid, p_reason text)
RETURNS text
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_actor uuid := public.require_staff(false);
    v_reason text := public.require_admin_reason(p_reason);
    v_report public.reports%ROWTYPE;
    v_message public.ride_messages%ROWTYPE;
    v_seq bigint;
BEGIN
    SELECT * INTO v_report FROM public.reports rp WHERE rp.id = p_report_id;
    IF NOT FOUND OR NOT v_report.from_ride_chat THEN
        RAISE EXCEPTION 'This report has no chat messages' USING ERRCODE = 'VRA02';
    END IF;
    SELECT * INTO v_message FROM public.ride_messages m
    WHERE m.id = p_message_id AND m.ride_id = v_report.ride_id AND m.kind = 'text'
    FOR UPDATE;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'Message not found' USING ERRCODE = 'VRA02';
    END IF;
    IF v_message.hidden_at IS NOT NULL THEN
        RETURN 'hidden';
    END IF;
    UPDATE public.ride_messages m SET hidden_at = now(), hidden_by = v_actor WHERE m.id = p_message_id;
    PERFORM public.record_admin_action(
        v_actor, 'report_message_hidden', 'report', p_report_id, v_reason,
        jsonb_build_object('message_id', p_message_id)
    );
    -- Open chat screens reload, so the text disappears there too.
    SELECT c.last_seq INTO v_seq FROM public.ride_chats c WHERE c.ride_id = v_message.ride_id;
    PERFORM public.ride_chat_signal_readers(v_message.ride_id, 'refresh', v_seq);
    RETURN 'hidden';
END;
$$;

REVOKE ALL ON FUNCTION public.ride_chat_report_reason_label(text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.report_ride_chat(uuid, uuid, uuid, text, text) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.admin_get_report_chat_context(uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.admin_hide_ride_message(uuid, uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.report_ride_chat(uuid, uuid, uuid, text, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.admin_get_report_chat_context(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.admin_hide_ride_message(uuid, uuid, text) TO authenticated;
--rollback DROP FUNCTION public.admin_hide_ride_message(uuid, uuid, text);
--rollback DROP FUNCTION public.admin_get_report_chat_context(uuid);
--rollback DROP FUNCTION public.report_ride_chat(uuid, uuid, uuid, text, text);
--rollback DROP FUNCTION public.ride_chat_report_reason_label(text);
--rollback DROP INDEX public.reports_message_idx;
--rollback ALTER TABLE public.reports DROP COLUMN from_ride_chat, DROP COLUMN message_id;

--changeset vroam:064-ride-chat-push splitStatements:false
--comment: Chat pushes: one queue row per phone of each person who can read the chat (not the sender, not muted, not blocking the sender, not viewing), at most one per person per ride every 5 minutes. The push names the sender and the ride's destination, never the text; access is checked again when the push is sent.
ALTER TABLE public.push_deliveries
    ALTER COLUMN notification_id DROP NOT NULL,
    ADD COLUMN chat_ride_id uuid REFERENCES public.ride_chats(ride_id) ON DELETE CASCADE,
    ADD CONSTRAINT push_deliveries_one_source CHECK ((notification_id IS NULL) <> (chat_ride_id IS NULL));
CREATE UNIQUE INDEX push_deliveries_chat_queued_idx ON public.push_deliveries (chat_ride_id, device_id)
    WHERE chat_ride_id IS NOT NULL AND status = 'queued';

-- People who should get a push about a new message in the chat now: they can read it, aren't
-- the sender, haven't muted it, haven't blocked the sender and don't have it open (a viewing
-- heartbeat in the last 45 seconds). p_sender_id null when re-checking at send time.
CREATE FUNCTION public.ride_chat_push_recipients(p_ride_id uuid, p_sender_id uuid)
RETURNS SETOF uuid
LANGUAGE sql
STABLE
SET search_path = ''
AS $$
    SELECT m.user_id FROM public.ride_members m
    WHERE m.ride_id = p_ride_id AND m.status = 'active'
      AND m.user_id IS DISTINCT FROM p_sender_id
      AND public.ride_chat_can_read(p_ride_id, m.user_id)
      AND NOT EXISTS (SELECT 1 FROM public.ride_chat_mutes u WHERE u.ride_id = p_ride_id AND u.user_id = m.user_id)
      AND NOT EXISTS (SELECT 1 FROM public.user_blocks b WHERE b.blocker_id = m.user_id AND b.blocked_id = p_sender_id)
      AND NOT EXISTS (SELECT 1 FROM public.ride_chat_viewing v
                      WHERE v.ride_id = p_ride_id AND v.user_id = m.user_id AND v.seen_at > now() - interval '45 seconds');
$$;

-- The push's wording for one person: who wrote (one unread message) or how many are unread,
-- and the ride's destination. Null when they have nothing unread (they read it meanwhile).
CREATE FUNCTION public.ride_chat_push_text(p_ride_id uuid, p_user_id uuid, OUT title text, OUT body text)
LANGUAGE plpgsql
STABLE
SET search_path = ''
AS $$
DECLARE
    v_count integer;
    v_sender text;
    v_destination text;
BEGIN
    SELECT count(*)::integer,
           (array_agg(p.display_name ORDER BY m.seq DESC))[1]
    INTO v_count, v_sender
    FROM public.ride_messages m JOIN public.profiles p ON p.id = m.sender_id
    WHERE m.ride_id = p_ride_id AND m.kind = 'text' AND m.sender_id <> p_user_id
      AND m.hidden_at IS NULL AND m.body IS NOT NULL
      AND m.seq > COALESCE((SELECT x.last_read_seq FROM public.ride_chat_reads x
                            WHERE x.ride_id = p_ride_id AND x.user_id = p_user_id), 0)
      AND NOT EXISTS (SELECT 1 FROM public.user_blocks b WHERE b.blocker_id = p_user_id AND b.blocked_id = m.sender_id);
    IF v_count = 0 THEN
        RETURN;
    END IF;
    SELECT r.destination INTO v_destination FROM public.rides r WHERE r.id = p_ride_id;
    IF v_count = 1 THEN
        title := v_sender || ' wrote in your ride to ' || v_destination;
        body := 'Open the ride chat to read it.';
    ELSE
        title := 'New messages in your ride to ' || v_destination;
        body := v_count || ' new messages. Open the ride chat to read them.';
    END IF;
END;
$$;

CREATE FUNCTION public.queue_ride_chat_push()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
    WITH due AS (
        SELECT u.user_id FROM public.ride_chat_push_recipients(NEW.ride_id, NEW.sender_id) AS u(user_id)
        WHERE NOT EXISTS (SELECT 1 FROM public.ride_chat_push_state s
                          WHERE s.ride_id = NEW.ride_id AND s.user_id = u.user_id
                            AND s.last_pushed_at > now() - interval '5 minutes')
          AND EXISTS (SELECT 1 FROM public.push_devices d WHERE d.user_id = u.user_id AND d.enabled)
    ), stamped AS (
        INSERT INTO public.ride_chat_push_state AS s (ride_id, user_id, last_pushed_at)
        SELECT NEW.ride_id, due.user_id, now() FROM due
        ON CONFLICT (ride_id, user_id) DO UPDATE SET last_pushed_at = now()
        RETURNING s.user_id
    )
    INSERT INTO public.push_deliveries (chat_ride_id, device_id)
    SELECT NEW.ride_id, d.id FROM stamped JOIN public.push_devices d ON d.user_id = stamped.user_id AND d.enabled
    ON CONFLICT (chat_ride_id, device_id) WHERE chat_ride_id IS NOT NULL AND status = 'queued' DO NOTHING;
    IF FOUND THEN
        PERFORM public.request_push_dispatch('new');
    END IF;
    RETURN NULL;
END;
$$;
CREATE TRIGGER ride_messages_queue_chat_push
AFTER INSERT ON public.ride_messages
FOR EACH ROW WHEN (NEW.kind = 'text')
EXECUTE FUNCTION public.queue_ride_chat_push();

-- As in changeset 048, plus chat pushes: before claiming, chat rows whose person no longer
-- qualifies (lost access, muted, viewing, or read everything) are deleted; a claimed chat
-- row gets its wording now, type ride_chat and no notification id.
CREATE OR REPLACE FUNCTION public.claim_push_deliveries(p_limit integer DEFAULT 100)
RETURNS TABLE (
    delivery_id uuid,
    token text,
    title text,
    body text,
    notification_id uuid,
    notification_type text,
    ride_id uuid
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
#variable_conflict use_column
BEGIN
    DELETE FROM public.push_deliveries q
    WHERE (q.status = 'sending' AND q.lease_until < now())
       OR q.created_at < now() - interval '24 hours'
       OR EXISTS (SELECT 1 FROM public.push_devices d WHERE d.id = q.device_id AND NOT d.enabled)
       OR (q.chat_ride_id IS NOT NULL AND q.status = 'queued' AND NOT EXISTS (
               SELECT 1 FROM public.push_devices d
               WHERE d.id = q.device_id
                 AND d.user_id IN (SELECT public.ride_chat_push_recipients(q.chat_ride_id, NULL))
                 AND (public.ride_chat_push_text(q.chat_ride_id, d.user_id)).title IS NOT NULL));

    RETURN QUERY
    WITH due AS (
        SELECT q.id FROM public.push_deliveries q
        WHERE q.status = 'queued' AND q.next_attempt_at <= now()
        ORDER BY q.next_attempt_at, q.id
        LIMIT LEAST(GREATEST(COALESCE(p_limit, 100), 1), 100)
        FOR UPDATE SKIP LOCKED
    ), claimed AS (
        UPDATE public.push_deliveries q
        SET status = 'sending', attempts = q.attempts + 1, lease_until = now() + interval '2 minutes'
        FROM due WHERE q.id = due.id
        RETURNING q.id, q.notification_id, q.device_id, q.chat_ride_id
    )
    SELECT c.id, d.token, COALESCE(n.title, t.title), COALESCE(n.message, t.body), n.id,
           COALESCE(n.type, 'ride_chat'),
           CASE
               WHEN c.chat_ride_id IS NOT NULL THEN c.chat_ride_id
               WHEN n.entity_type = 'ride' THEN (SELECT r.id FROM public.rides r WHERE r.id = n.entity_id)
               WHEN n.entity_type = 'ride_request' THEN (SELECT x.ride_id FROM public.ride_requests x WHERE x.id = n.entity_id)
           END
    FROM claimed c
    JOIN public.push_devices d ON d.id = c.device_id
    LEFT JOIN public.notifications n ON n.id = c.notification_id
    LEFT JOIN LATERAL public.ride_chat_push_text(c.chat_ride_id, d.user_id) t ON c.chat_ride_id IS NOT NULL
    -- A chat row read in the meantime is left unsent; its lease runs out and it is deleted.
    WHERE c.notification_id IS NOT NULL OR t.title IS NOT NULL;
END;
$$;

REVOKE ALL ON FUNCTION public.ride_chat_push_recipients(uuid, uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.ride_chat_push_text(uuid, uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.queue_ride_chat_push() FROM PUBLIC, anon, authenticated;
--rollback CREATE OR REPLACE FUNCTION public.claim_push_deliveries(p_limit integer DEFAULT 100)
--rollback RETURNS TABLE (
--rollback     delivery_id uuid,
--rollback     token text,
--rollback     title text,
--rollback     body text,
--rollback     notification_id uuid,
--rollback     notification_type text,
--rollback     ride_id uuid
--rollback )
--rollback LANGUAGE plpgsql
--rollback SECURITY DEFINER
--rollback SET search_path = ''
--rollback AS $$
--rollback #variable_conflict use_column
--rollback BEGIN
--rollback     DELETE FROM public.push_deliveries q
--rollback     WHERE (q.status = 'sending' AND q.lease_until < now())
--rollback        OR q.created_at < now() - interval '24 hours'
--rollback        OR EXISTS (SELECT 1 FROM public.push_devices d WHERE d.id = q.device_id AND NOT d.enabled);
--rollback     RETURN QUERY
--rollback     WITH due AS (
--rollback         SELECT q.id FROM public.push_deliveries q
--rollback         WHERE q.status = 'queued' AND q.next_attempt_at <= now()
--rollback         ORDER BY q.next_attempt_at, q.id
--rollback         LIMIT LEAST(GREATEST(COALESCE(p_limit, 100), 1), 100)
--rollback         FOR UPDATE SKIP LOCKED
--rollback     ), claimed AS (
--rollback         UPDATE public.push_deliveries q
--rollback         SET status = 'sending', attempts = q.attempts + 1, lease_until = now() + interval '2 minutes'
--rollback         FROM due WHERE q.id = due.id
--rollback         RETURNING q.id, q.notification_id, q.device_id
--rollback     )
--rollback     SELECT c.id, d.token, n.title, n.message, n.id, n.type,
--rollback            CASE n.entity_type
--rollback                WHEN 'ride' THEN (SELECT r.id FROM public.rides r WHERE r.id = n.entity_id)
--rollback                WHEN 'ride_request' THEN (SELECT x.ride_id FROM public.ride_requests x WHERE x.id = n.entity_id)
--rollback            END
--rollback     FROM claimed c
--rollback     JOIN public.push_devices d ON d.id = c.device_id
--rollback     JOIN public.notifications n ON n.id = c.notification_id;
--rollback END;
--rollback $$;
--rollback DROP TRIGGER ride_messages_queue_chat_push ON public.ride_messages;
--rollback DROP FUNCTION public.queue_ride_chat_push();
--rollback DROP FUNCTION public.ride_chat_push_text(uuid, uuid);
--rollback DROP FUNCTION public.ride_chat_push_recipients(uuid, uuid);
--rollback DELETE FROM public.push_deliveries WHERE chat_ride_id IS NOT NULL;
--rollback DROP INDEX public.push_deliveries_chat_queued_idx;
--rollback ALTER TABLE public.push_deliveries DROP CONSTRAINT push_deliveries_one_source, DROP COLUMN chat_ride_id, ALTER COLUMN notification_id SET NOT NULL;

--changeset vroam:065-ride-chat-retention splitStatements:false
--comment: The daily ride chat deletion job and account deletion. Messages are deleted 10 days after the chat closes; reported messages 30 days after staff close the report, never earlier. A deleted account's message text is cleared unless an open report needs it. Only counts are recorded; rides, fares, payments, reports and audit rows are never deleted.

-- Deletes what the retention rules no longer allow, and returns and records the counts. Safe
-- to run any number of times. Run daily (docs/RIDE_CHAT.md has the pg_cron schedule).
CREATE FUNCTION public.purge_ride_chats()
RETURNS TABLE (messages_deleted integer, texts_cleared integer, chats_purged integer)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
#variable_conflict use_column
DECLARE
    v_cleared integer;
    v_deleted integer;
    v_chats integer;
BEGIN
    -- Text of deleted accounts, once no open report needs it.
    UPDATE public.ride_messages m SET body = NULL, body_cleared_at = now()
    WHERE m.kind = 'text' AND m.body IS NOT NULL
      AND EXISTS (SELECT 1 FROM public.account_deletions d WHERE d.user_id = m.sender_id)
      AND NOT EXISTS (SELECT 1 FROM public.reports rp
                      WHERE rp.message_id = m.id AND rp.status IN ('open', 'reviewing'));
    GET DIAGNOSTICS v_cleared = ROW_COUNT;

    -- Messages of chats past their 10 readable days, except reported ones still needed: an
    -- open report, or one closed less than 30 days ago.
    WITH expired AS (
        SELECT c.ride_id FROM public.ride_chats c JOIN public.rides r ON r.id = c.ride_id
        WHERE now() >= public.ride_chat_closes_at(c.ended_at, r.departure_time) + interval '10 days'
    ), gone AS (
        DELETE FROM public.ride_messages m USING expired e
        WHERE m.ride_id = e.ride_id
          AND NOT EXISTS (SELECT 1 FROM public.reports rp
                          WHERE rp.message_id = m.id
                            AND (rp.status IN ('open', 'reviewing') OR rp.resolved_at > now() - interval '30 days'))
        RETURNING m.ride_id
    )
    SELECT count(*)::integer, count(DISTINCT gone.ride_id)::integer INTO v_deleted, v_chats FROM gone;

    -- Read positions, mutes, viewing and push state of those chats are no longer needed.
    DELETE FROM public.ride_chat_reads x USING public.ride_chats c, public.rides r
    WHERE x.ride_id = c.ride_id AND r.id = c.ride_id
      AND now() >= public.ride_chat_closes_at(c.ended_at, r.departure_time) + interval '10 days';
    DELETE FROM public.ride_chat_mutes x USING public.ride_chats c, public.rides r
    WHERE x.ride_id = c.ride_id AND r.id = c.ride_id
      AND now() >= public.ride_chat_closes_at(c.ended_at, r.departure_time) + interval '10 days';
    DELETE FROM public.ride_chat_viewing x USING public.ride_chats c, public.rides r
    WHERE x.ride_id = c.ride_id AND r.id = c.ride_id
      AND now() >= public.ride_chat_closes_at(c.ended_at, r.departure_time) + interval '10 days';
    DELETE FROM public.ride_chat_push_state x USING public.ride_chats c, public.rides r
    WHERE x.ride_id = c.ride_id AND r.id = c.ride_id
      AND now() >= public.ride_chat_closes_at(c.ended_at, r.departure_time) + interval '10 days';

    INSERT INTO public.ride_chat_purge_runs (messages_deleted, texts_cleared, chats_purged)
    VALUES (v_deleted, v_cleared, v_chats);
    RETURN QUERY SELECT v_deleted, v_cleared, v_chats;
END;
$$;

-- Account deletion (changelog 014): the person's message text is cleared at once unless an
-- open report needs it (the daily job clears it after), and their chat settings, blocks
-- and read positions are removed. Their messages show as from "Deleted user".
CREATE FUNCTION public.clear_deleted_account_chat_data()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
    UPDATE public.ride_messages m SET body = NULL, body_cleared_at = now()
    WHERE m.sender_id = NEW.user_id AND m.kind = 'text' AND m.body IS NOT NULL
      AND NOT EXISTS (SELECT 1 FROM public.reports rp
                      WHERE rp.message_id = m.id AND rp.status IN ('open', 'reviewing'));
    DELETE FROM public.ride_chat_reads x WHERE x.user_id = NEW.user_id;
    DELETE FROM public.ride_chat_mutes x WHERE x.user_id = NEW.user_id;
    DELETE FROM public.ride_chat_viewing x WHERE x.user_id = NEW.user_id;
    DELETE FROM public.ride_chat_push_state x WHERE x.user_id = NEW.user_id;
    DELETE FROM public.user_blocks b WHERE b.blocker_id = NEW.user_id OR b.blocked_id = NEW.user_id;
    DELETE FROM public.chat_terms_acceptances t WHERE t.user_id = NEW.user_id;
    RETURN NULL;
END;
$$;
CREATE TRIGGER account_deletions_clear_chat
AFTER INSERT ON public.account_deletions
FOR EACH ROW EXECUTE FUNCTION public.clear_deleted_account_chat_data();

REVOKE ALL ON FUNCTION public.purge_ride_chats() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.clear_deleted_account_chat_data() FROM PUBLIC, anon, authenticated;
--rollback DROP TRIGGER account_deletions_clear_chat ON public.account_deletions;
--rollback DROP FUNCTION public.clear_deleted_account_chat_data();
--rollback DROP FUNCTION public.purge_ride_chats();
