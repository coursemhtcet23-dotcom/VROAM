// Shared setup for the ride chat database tests (changelog 018, VROAM-21): people, a fresh
// database with every changeset applied, and helpers that call the client functions as each
// person. All names, places and messages are made up.
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';

import { applyChangesets, asCaller, createDatabase, loadChangesets, SUPABASE_AUTH_SIGN_IN_TABLES, TEST_PINS } from './harness.mjs';

export const changesets = loadChangesets();
export const vroam21 = changesets.filter((cs) => cs.file.endsWith('018-ride-chat.sql'));
export const TERMS = 'ride-chat-2026-12';

export const ids = {
  admin: '00000000-0000-4000-8000-000000000001', // VROAM admin (staff)
  mod: '00000000-0000-4000-8000-000000000002', // VROAM moderator (staff)
  cara: '00000000-0000-4000-8000-0000000000ca', // ride creator
  alice: '00000000-0000-4000-8000-00000000000a', // accepted rider
  amy: '00000000-0000-4000-8000-0000000000a2', // accepted rider
  bob: '00000000-0000-4000-8000-00000000000b', // pending requester
  rita: '00000000-0000-4000-8000-0000000000bb', // rejected requester
  walt: '00000000-0000-4000-8000-0000000000bc', // withdrew their request
  dave: '00000000-0000-4000-8000-00000000000d', // community member, not on the ride
  olga: '00000000-0000-4000-8000-0000000000aa', // outsider: other community
  a: '40000000-0000-4000-8000-00000000000a',
  b: '40000000-0000-4000-8000-00000000000b',
};
export const NAMES = {
  [ids.admin]: 'Admin',
  [ids.mod]: 'Moderator',
  [ids.cara]: 'Cara Shah',
  [ids.alice]: 'Alice Iyer',
  [ids.amy]: 'Amy Das',
  [ids.bob]: 'Bob Mehta',
  [ids.rita]: 'Rita Nair',
  [ids.walt]: 'Walt Pinto',
  [ids.dave]: 'Dave Rao',
  [ids.olga]: 'Olga',
};
export const hoursFromNow = (hours) => new Date(Date.now() + hours * 3_600_000).toISOString();
export const DAY = 86_400_000;
export const MINUTE = 60_000;
export const ago = (ms) => new Date(Date.now() - ms).toISOString();
// Made-up points around Mumbai.
const START = [19.2289, 72.857208];
const END = [19.022978, 72.856978];
const STAFF = new Set([ids.admin, ids.mod]);

/**
 * A database with every changeset, the people above (staff roles included), service_role (the
 * Edge Function's role) and everyone's acceptance of the current chat terms, unless `terms`
 * is false.
 */
export async function freshDatabase({ terms = true } = {}) {
  const db = await createDatabase();
  await db.exec(`CREATE ROLE service_role NOLOGIN; GRANT USAGE ON SCHEMA public TO service_role;`);
  await db.exec(SUPABASE_AUTH_SIGN_IN_TABLES);
  await applyChangesets(db, changesets);
  const people = Object.entries(NAMES);
  const communityB = new Set([ids.olga]);
  await db.exec(`
    INSERT INTO auth.users (id) VALUES ${people.map(([id]) => `('${id}')`).join(', ')};
    INSERT INTO public.profiles (id, display_name) VALUES ${people.map(([id, name]) => `('${id}', '${name}')`).join(', ')};
    INSERT INTO public.admin_roles (user_id, role) VALUES ('${ids.admin}', 'admin'), ('${ids.mod}', 'moderator');
    INSERT INTO public.communities (id, name, type, access_type, status, created_by) VALUES
      ('${ids.a}', 'Alpha', 'college', 'open', 'active', '${ids.admin}'),
      ('${ids.b}', 'Beta', 'college', 'open', 'active', '${ids.admin}');
    INSERT INTO public.community_members (community_id, user_id, status) VALUES
      ${people
        .filter(([id]) => !STAFF.has(id))
        .map(([id]) => `('${communityB.has(id) ? ids.b : ids.a}', '${id}', 'active')`)
        .join(', ')};
  `);
  if (terms) {
    await db.exec(`INSERT INTO public.chat_terms_acceptances (user_id, terms_version) VALUES
      ${people.map(([id]) => `('${id}', '${TERMS}')`).join(', ')};`);
  }
  return db;
}

export function helpers(db) {
  const call = (userId, sql, params) => asCaller(db, userId, (tx) => tx.query(sql, params));
  const scalar = (userId, sql, params) => call(userId, sql, params).then((r) => Object.values(r.rows[0])[0]);
  const owner = async (sql, params) => (await db.query(sql, params)).rows;
  const asService = (sql, params) =>
    db.transaction(async (tx) => {
      await tx.exec('SET LOCAL ROLE service_role');
      return (await tx.query(sql, params)).rows;
    });

  const createRide = (seats = 4, creator = ids.cara) =>
    scalar(
      creator,
      'SELECT public.create_ride_with_locations($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14)',
      [randomUUID(), 'Borivali East', 'VJTI Campus', hoursFromNow(3), seats, 'cab', 'equal', 'Gate 1', null, [ids.a], ...START, ...END],
    );
  const request = async (rider, ride) =>
    (
      await call(rider, 'SELECT * FROM public.request_to_join_with_shared_locations($1, $2, $3, $4, $5, $6, $7, $8, $9)', [
        randomUUID(),
        ride,
        'Kandivali',
        'Dadar',
        ...TEST_PINS,
        false,
      ])
    ).rows[0].request_id;
  const respond = (requestId, accept) => scalar(ids.cara, 'SELECT public.respond_to_join_request($1, $2)', [requestId, accept]);
  const join = async (rider, ride) => assert.equal(await respond(await request(rider, ride), true), 'accepted');
  const seatOf = async (ride, userId) =>
    (await owner('SELECT id FROM public.ride_members WHERE ride_id = $1 AND user_id = $2 AND status = $3', [ride, userId, 'active']))[0].id;
  const leave = (userId, ride) => scalar(userId, 'SELECT public.leave_ride($1)', [ride]);
  const remove = async (ride, userId) => scalar(ids.cara, 'SELECT public.remove_ride_member($1)', [await seatOf(ride, userId)]);

  /** A ride with Alice and Amy accepted, Bob pending, Rita rejected and Walt withdrawn. */
  const busyRide = async () => {
    const ride = await createRide();
    await join(ids.alice, ride);
    await join(ids.amy, ride);
    await request(ids.bob, ride);
    assert.equal(await respond(await request(ids.rita, ride), false), 'rejected');
    const walt = await request(ids.walt, ride);
    await call(ids.walt, 'SELECT public.withdraw_join_request($1)', [walt]);
    return ride;
  };

  const send = (userId, ride, body, clientId = randomUUID()) =>
    call(userId, 'SELECT * FROM public.send_ride_message($1, $2, $3)', [ride, clientId, body]).then((r) => r.rows[0]);
  const list = (userId, ride, { after = null, before = null, limit = null } = {}) =>
    call(userId, 'SELECT * FROM public.list_ride_messages($1, $2, $3, COALESCE($4, 50))', [ride, after, before, limit]).then(
      (r) => r.rows,
    );
  /** Compact list view: "kind:name:body" per line, with the state when it isn't visible. */
  const lines = async (userId, ride, options) =>
    (await list(userId, ride, options)).map((m) =>
      [m.kind, m.sender_name, m.body, m.state === 'visible' ? null : `(${m.state})`].filter((x) => x !== null).join(':'),
    );
  const summary = (userId, ride) =>
    call(userId, 'SELECT * FROM public.get_ride_chat_summary($1)', [ride]).then((r) => r.rows[0]);
  const markRead = (userId, ride, seq) => scalar(userId, 'SELECT public.mark_ride_chat_read($1, $2)', [ride, seq]);
  const acceptTerms = (userId, version = TERMS) => scalar(userId, 'SELECT public.accept_ride_chat_terms($1)', [version]);
  const mute = (userId, ride, muted = true) => scalar(userId, 'SELECT public.set_ride_chat_muted($1, $2)', [ride, muted]);
  const viewing = (userId, ride, on = true) => call(userId, 'SELECT public.set_ride_chat_viewing($1, $2)', [ride, on]);
  const block = (userId, other, blocked = true) => scalar(userId, 'SELECT public.set_user_blocked($1, $2)', [other, blocked]);
  const report = (userId, ride, { message = null, person = null, reason = 'harassment', details = null } = {}) =>
    scalar(userId, 'SELECT public.report_ride_chat($1, $2, $3, $4, $5)', [ride, message, person, reason, details]);

  const lastSignalId = async () => Number((await owner('SELECT COALESCE(max(id), 0) AS id FROM realtime.messages'))[0].id);
  /**
   * Chat signals sent after `since`, as "event:userId" strings, plus the raw rows. The ride,
   * feed and notification signals on the same channel (VROAM-25) are checked in
   * liveUpdates.dbtest.mjs.
   */
  const signalsSince = async (since) => {
    const rows = await owner(
      `SELECT topic, event, payload, private FROM realtime.messages
       WHERE id > $1 AND event IN ('message', 'access', 'closed', 'refresh') ORDER BY id`,
      [since],
    );
    return { rows, list: rows.map((r) => `${r.event}:${r.topic.replace('ride-chat-user:', '')}`) };
  };

  const startRide = (ride) => scalar(ids.cara, 'SELECT public.start_ride($1)', [ride]);
  const finalize = (ride, fare = 60000) => scalar(ids.cara, 'SELECT public.finalize_ride_fare($1, $2)', [ride, fare]);
  const payAndConfirm = async (ride, rider) => {
    await scalar(rider, 'SELECT public.report_payment($1, $2)', [ride, 'cash']);
    const [payment] = await owner(
      `SELECT p.id FROM public.payments p JOIN public.fare_shares s ON s.id = p.fare_share_id
       WHERE s.ride_id = $1 AND p.payer_id = $2`,
      [ride, rider],
    );
    await scalar(ids.cara, 'SELECT public.confirm_payment($1)', [payment.id]);
  };
  const complete = (ride) => scalar(ids.cara, 'SELECT public.complete_ride($1)', [ride]);
  const cancelRide = (ride) => scalar(ids.cara, 'SELECT public.cancel_ride($1)', [ride]);
  const status = async (ride) => (await owner('SELECT status FROM public.rides WHERE id = $1', [ride]))[0].status;

  return {
    call,
    scalar,
    owner,
    asService,
    createRide,
    request,
    respond,
    join,
    leave,
    remove,
    busyRide,
    send,
    list,
    lines,
    summary,
    markRead,
    acceptTerms,
    mute,
    viewing,
    block,
    report,
    lastSignalId,
    signalsSince,
    startRide,
    finalize,
    payAndConfirm,
    complete,
    cancelRide,
    status,
  };
}
