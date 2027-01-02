--liquibase formatted sql

-- Fixes "Payment details didn't load" right after starting a ride (changelog 025).
--
--   091  get_meter_ride: until someone gets on or off, last_seq is empty, so can_correct came
--        back as null instead of false for the person paying the driver, and the app refuses a
--        response with a missing value. Only that line changes; the rollback restores 025's.
--        Nothing in the app changes, so builds already installed work once this has run.

--changeset vroam:091-meter-ride-can-correct splitStatements:false rollbackSplitStatements:false
--comment: get_meter_ride returns can_correct false, never null, before the first stop.
CREATE OR REPLACE FUNCTION public.get_meter_ride(p_ride_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_me uuid := auth.uid();
    v_ride public.rides%ROWTYPE;
    v_meter public.meter_rides%ROWTYPE;
    v_collector uuid;
BEGIN
    IF v_me IS NULL THEN
        RAISE EXCEPTION 'Not signed in' USING ERRCODE = '28000';
    END IF;
    SELECT * INTO v_ride FROM public.rides r WHERE r.id = p_ride_id AND EXISTS (
        SELECT 1 FROM public.ride_members m WHERE m.ride_id = r.id AND m.user_id = v_me AND m.status = 'active');
    IF NOT FOUND THEN
        RAISE EXCEPTION 'Ride not found' USING ERRCODE = 'VRR10';
    END IF;
    SELECT * INTO v_meter FROM public.meter_rides mr WHERE mr.ride_id = p_ride_id;
    v_collector := COALESCE(v_meter.collector_id, v_ride.creator_id);
    IF public.meter_flow(p_ride_id) = 'total' THEN
        RETURN jsonb_build_object('flow', 'total', 'ride_status', v_ride.status,
            'can_switch', COALESCE(v_meter.supported, false) AND v_ride.status = 'in_progress' AND v_ride.creator_id = v_me);
    END IF;
    RETURN jsonb_build_object(
        'flow', 'meter',
        'ride_status', v_ride.status,
        'can_switch', v_ride.status = 'in_progress' AND v_ride.creator_id = v_me AND COALESCE(v_meter.last_seq, 0) = 0,
        'version', v_meter.version,
        'last_paise', COALESCE((SELECT s.amount_paise FROM public.meter_stops s
                                WHERE s.ride_id = p_ride_id AND s.seq = v_meter.last_seq AND s.replaced_at IS NULL), 0),
        'previous_paise', COALESCE((SELECT s.amount_paise FROM public.meter_stops s
                                WHERE s.ride_id = p_ride_id AND s.seq = v_meter.last_seq - 1 AND s.replaced_at IS NULL), 0),
        'started', COALESCE(v_meter.last_seq, 0) >= 1,
        'fare_paise', v_meter.fare_paise,
        'held_paise', GREATEST(public.meter_held(p_ride_id, v_me), 0),
        'can_correct', v_collector = v_me AND v_ride.status = 'in_progress' AND COALESCE(v_meter.last_seq, 0) >= 1 AND NOT EXISTS (
            SELECT 1 FROM public.meter_dues d JOIN public.meter_stops s ON s.id = d.stop_id
            WHERE s.ride_id = p_ride_id AND s.seq = v_meter.last_seq AND s.replaced_at IS NULL AND d.status = 'confirmed'),
        'can_undo', COALESCE((SELECT NOT s.handover FROM public.meter_stops s
                              WHERE s.ride_id = p_ride_id AND s.seq = v_meter.last_seq AND s.replaced_at IS NULL), false),
        'proposal_accepted', COALESCE(v_meter.proposal_accepted, false),
        'people', (SELECT jsonb_agg(jsonb_build_object(
                'member_id', p.ride_member_id,
                'name', pr.display_name,
                'photo_url', pr.profile_photo_url,
                'state', p.state,
                'is_me', p.user_id = v_me,
                'is_creator', p.user_id = v_ride.creator_id,
                'is_collector', p.user_id = v_collector,
                'is_proposed', p.user_id IS NOT DISTINCT FROM v_meter.proposed_collector_id,
                'share_paise', CASE WHEN p.user_id = v_me OR v_meter.finished_at IS NOT NULL
                                    THEN public.meter_share(p_ride_id, p.ride_member_id) END)
                ORDER BY p.place)
            FROM public.meter_people(p_ride_id) p JOIN public.profiles pr ON pr.id = p.user_id),
        'stops', COALESCE((SELECT jsonb_agg(jsonb_build_object(
                'seq', s.seq, 'amount_paise', s.amount_paise, 'estimated', s.estimated, 'final', s.final,
                'off', (SELECT COALESCE(jsonb_agg(sp.ride_member_id), '[]'::jsonb) FROM public.meter_stop_people sp
                        WHERE sp.stop_id = s.id AND sp.change = 'off'),
                'on', (SELECT COALESCE(jsonb_agg(sp.ride_member_id), '[]'::jsonb) FROM public.meter_stop_people sp
                       WHERE sp.stop_id = s.id AND sp.change = 'on'))
                ORDER BY s.seq)
            FROM public.meter_stops s WHERE s.ride_id = p_ride_id AND s.replaced_at IS NULL AND s.seq >= 1), '[]'::jsonb),
        'dues', COALESCE((SELECT jsonb_agg(jsonb_build_object(
                'id', d.id,
                'direction', CASE WHEN d.from_user_id = v_me THEN 'you_owe' ELSE 'owed_to_you' END,
                'name', CASE WHEN d.from_user_id = v_me THEN public.meter_name(d.to_user_id)
                             ELSE public.meter_name(d.from_user_id) END,
                'share_paise', d.share_paise, 'passed_on_paise', d.passed_on_paise,
                'status', d.status, 'method', d.method,
                'upi_available', d.from_user_id = v_me AND public.meter_upi_of(d.to_user_id) IS NOT NULL)
                ORDER BY d.created_at DESC, d.id)
            FROM public.meter_dues d
            WHERE d.ride_id = p_ride_id AND v_me IN (d.from_user_id, d.to_user_id) AND d.status <> 'replaced'), '[]'::jsonb)
    );
END;
$$;
--rollback CREATE OR REPLACE FUNCTION public.get_meter_ride(p_ride_id uuid)
--rollback RETURNS jsonb
--rollback LANGUAGE plpgsql
--rollback STABLE
--rollback SECURITY DEFINER
--rollback SET search_path = ''
--rollback AS $$
--rollback DECLARE
--rollback     v_me uuid := auth.uid();
--rollback     v_ride public.rides%ROWTYPE;
--rollback     v_meter public.meter_rides%ROWTYPE;
--rollback     v_collector uuid;
--rollback BEGIN
--rollback     IF v_me IS NULL THEN
--rollback         RAISE EXCEPTION 'Not signed in' USING ERRCODE = '28000';
--rollback     END IF;
--rollback     SELECT * INTO v_ride FROM public.rides r WHERE r.id = p_ride_id AND EXISTS (
--rollback         SELECT 1 FROM public.ride_members m WHERE m.ride_id = r.id AND m.user_id = v_me AND m.status = 'active');
--rollback     IF NOT FOUND THEN
--rollback         RAISE EXCEPTION 'Ride not found' USING ERRCODE = 'VRR10';
--rollback     END IF;
--rollback     SELECT * INTO v_meter FROM public.meter_rides mr WHERE mr.ride_id = p_ride_id;
--rollback     v_collector := COALESCE(v_meter.collector_id, v_ride.creator_id);
--rollback     IF public.meter_flow(p_ride_id) = 'total' THEN
--rollback         RETURN jsonb_build_object('flow', 'total', 'ride_status', v_ride.status,
--rollback             'can_switch', COALESCE(v_meter.supported, false) AND v_ride.status = 'in_progress' AND v_ride.creator_id = v_me);
--rollback     END IF;
--rollback     RETURN jsonb_build_object(
--rollback         'flow', 'meter',
--rollback         'ride_status', v_ride.status,
--rollback         'can_switch', v_ride.status = 'in_progress' AND v_ride.creator_id = v_me AND COALESCE(v_meter.last_seq, 0) = 0,
--rollback         'version', v_meter.version,
--rollback         'last_paise', COALESCE((SELECT s.amount_paise FROM public.meter_stops s
--rollback                                 WHERE s.ride_id = p_ride_id AND s.seq = v_meter.last_seq AND s.replaced_at IS NULL), 0),
--rollback         'previous_paise', COALESCE((SELECT s.amount_paise FROM public.meter_stops s
--rollback                                 WHERE s.ride_id = p_ride_id AND s.seq = v_meter.last_seq - 1 AND s.replaced_at IS NULL), 0),
--rollback         'started', COALESCE(v_meter.last_seq, 0) >= 1,
--rollback         'fare_paise', v_meter.fare_paise,
--rollback         'held_paise', GREATEST(public.meter_held(p_ride_id, v_me), 0),
--rollback         'can_correct', v_collector = v_me AND v_ride.status = 'in_progress' AND v_meter.last_seq >= 1 AND NOT EXISTS (
--rollback             SELECT 1 FROM public.meter_dues d JOIN public.meter_stops s ON s.id = d.stop_id
--rollback             WHERE s.ride_id = p_ride_id AND s.seq = v_meter.last_seq AND s.replaced_at IS NULL AND d.status = 'confirmed'),
--rollback         'can_undo', COALESCE((SELECT NOT s.handover FROM public.meter_stops s
--rollback                               WHERE s.ride_id = p_ride_id AND s.seq = v_meter.last_seq AND s.replaced_at IS NULL), false),
--rollback         'proposal_accepted', COALESCE(v_meter.proposal_accepted, false),
--rollback         'people', (SELECT jsonb_agg(jsonb_build_object(
--rollback                 'member_id', p.ride_member_id,
--rollback                 'name', pr.display_name,
--rollback                 'photo_url', pr.profile_photo_url,
--rollback                 'state', p.state,
--rollback                 'is_me', p.user_id = v_me,
--rollback                 'is_creator', p.user_id = v_ride.creator_id,
--rollback                 'is_collector', p.user_id = v_collector,
--rollback                 'is_proposed', p.user_id IS NOT DISTINCT FROM v_meter.proposed_collector_id,
--rollback                 'share_paise', CASE WHEN p.user_id = v_me OR v_meter.finished_at IS NOT NULL
--rollback                                     THEN public.meter_share(p_ride_id, p.ride_member_id) END)
--rollback                 ORDER BY p.place)
--rollback             FROM public.meter_people(p_ride_id) p JOIN public.profiles pr ON pr.id = p.user_id),
--rollback         'stops', COALESCE((SELECT jsonb_agg(jsonb_build_object(
--rollback                 'seq', s.seq, 'amount_paise', s.amount_paise, 'estimated', s.estimated, 'final', s.final,
--rollback                 'off', (SELECT COALESCE(jsonb_agg(sp.ride_member_id), '[]'::jsonb) FROM public.meter_stop_people sp
--rollback                         WHERE sp.stop_id = s.id AND sp.change = 'off'),
--rollback                 'on', (SELECT COALESCE(jsonb_agg(sp.ride_member_id), '[]'::jsonb) FROM public.meter_stop_people sp
--rollback                        WHERE sp.stop_id = s.id AND sp.change = 'on'))
--rollback                 ORDER BY s.seq)
--rollback             FROM public.meter_stops s WHERE s.ride_id = p_ride_id AND s.replaced_at IS NULL AND s.seq >= 1), '[]'::jsonb),
--rollback         'dues', COALESCE((SELECT jsonb_agg(jsonb_build_object(
--rollback                 'id', d.id,
--rollback                 'direction', CASE WHEN d.from_user_id = v_me THEN 'you_owe' ELSE 'owed_to_you' END,
--rollback                 'name', CASE WHEN d.from_user_id = v_me THEN public.meter_name(d.to_user_id)
--rollback                              ELSE public.meter_name(d.from_user_id) END,
--rollback                 'share_paise', d.share_paise, 'passed_on_paise', d.passed_on_paise,
--rollback                 'status', d.status, 'method', d.method,
--rollback                 'upi_available', d.from_user_id = v_me AND public.meter_upi_of(d.to_user_id) IS NOT NULL)
--rollback                 ORDER BY d.created_at DESC, d.id)
--rollback             FROM public.meter_dues d
--rollback             WHERE d.ride_id = p_ride_id AND v_me IN (d.from_user_id, d.to_user_id) AND d.status <> 'replaced'), '[]'::jsonb)
--rollback     );
--rollback END;
--rollback $$;
