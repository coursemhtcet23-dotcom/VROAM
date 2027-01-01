// Push dispatch logic for the push-dispatch Edge Function (VROAM-16). Plain TypeScript with
// no Deno or npm imports, so Jest can test it; handler.ts wires it to the database and fetch.
//
// One run:
//   1. claim queued pushes (the database locks them, so two runs never take the same one),
//   2. send them to Expo in batches of 100 and record each ticket,
//   3. check receipts for pushes sent at least 15 minutes ago.
// Never logs device tokens, titles or messages.

export const EXPO_SEND_URL = 'https://exp.host/--/api/v2/push/send';
export const EXPO_RECEIPTS_URL = 'https://exp.host/--/api/v2/push/getReceipts';
export const ANDROID_CHANNEL_ID = 'ride-updates';
const SEND_BATCH = 100;
const RECEIPT_BATCH = 1000;
const REQUEST_TIMEOUT_MS = 15_000;

export type ClaimedDelivery = {
  delivery_id: string;
  token: string;
  title: string;
  body: string;
  /** Null for a ride chat push (VROAM-21), which has no inbox notification. */
  notification_id: string | null;
  notification_type: string;
  ride_id: string | null;
};

/** The type of a ride chat push (changeset 064). */
export const RIDE_CHAT_TYPE = 'ride_chat';

export type SentDelivery = { delivery_id: string; ticket_id: string };

export type Outcome = 'ok' | 'delivered' | 'pending' | 'retry' | 'failed' | 'device_not_registered';

export type DeliveryResult = {
  delivery_id: string;
  outcome: Outcome;
  ticket_id?: string;
  error?: string;
};

/** The four service_role database functions from changeset 048. */
export interface PushStore {
  claimDeliveries(limit: number): Promise<ClaimedDelivery[]>;
  recordTickets(results: DeliveryResult[]): Promise<void>;
  claimReceipts(limit: number): Promise<SentDelivery[]>;
  recordReceipts(results: DeliveryResult[]): Promise<void>;
}

export type FetchLike = (
  url: string,
  init: { method: string; headers: Record<string, string>; body: string; signal?: AbortSignal },
) => Promise<{ ok: boolean; status: number; json(): Promise<unknown> }>;

export type DispatchOptions = {
  store: PushStore;
  fetch: FetchLike;
  /** Optional Expo access token (only needed when Expo enhanced push security is on). */
  accessToken?: string;
  /** Upper bound on claim rounds per run, so one call can't run forever. */
  maxRounds?: number;
};

export type DispatchSummary = {
  claimed: number;
  sent: number;
  retried: number;
  failed: number;
  unregistered: number;
  uncertain: number;
  receiptsChecked: number;
};

/**
 * The Expo message for one claimed delivery: the title and message from the database,
 * unchanged. A ride chat push (who wrote and for which ride, never the text) carries no
 * notification id, and a tag per ride so a newer chat push replaces the one already shown.
 */
export function buildMessage(d: ClaimedDelivery) {
  const chat = d.notification_type === RIDE_CHAT_TYPE && d.ride_id !== null;
  return {
    to: d.token,
    title: d.title,
    body: d.body,
    sound: 'default',
    priority: 'high',
    channelId: ANDROID_CHANNEL_ID,
    ...(chat ? { tag: `ride-chat-${d.ride_id}` } : {}),
    data: {
      ...(d.notification_id ? { notificationId: d.notification_id } : {}),
      type: d.notification_type,
      ...(d.ride_id ? { rideId: d.ride_id } : {}),
    },
  };
}

const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);

/** Only short identifier-like error codes are kept (they are stored in last_error). */
function errorCode(details: unknown, fallback: string): string {
  const code = isRecord(details) ? details.error : undefined;
  return typeof code === 'string' && /^[A-Za-z_]{1,64}$/.test(code) ? code : fallback;
}

/** Classifies one Expo push ticket. */
export function classifyTicket(deliveryId: string, ticket: unknown): DeliveryResult {
  if (!isRecord(ticket)) return { delivery_id: deliveryId, outcome: 'failed', error: 'BadTicket' };
  if (ticket.status === 'ok' && typeof ticket.id === 'string' && ticket.id.length > 0) {
    return { delivery_id: deliveryId, outcome: 'ok', ticket_id: ticket.id };
  }
  return classifyError(deliveryId, ticket.details, 'TicketError');
}

/** Classifies one Expo push receipt; a missing receipt means it isn't ready yet. */
export function classifyReceipt(deliveryId: string, receipt: unknown): DeliveryResult {
  if (receipt === undefined) return { delivery_id: deliveryId, outcome: 'pending' };
  if (isRecord(receipt) && receipt.status === 'ok')
    return { delivery_id: deliveryId, outcome: 'delivered' };
  return classifyError(deliveryId, isRecord(receipt) ? receipt.details : undefined, 'ReceiptError');
}

function classifyError(deliveryId: string, details: unknown, fallback: string): DeliveryResult {
  const error = errorCode(details, fallback);
  if (error === 'DeviceNotRegistered')
    return { delivery_id: deliveryId, outcome: 'device_not_registered', error };
  // Expo or FCM was busy: try again later (the database limits attempts to 5).
  if (error === 'MessageRateExceeded' || error === 'TOO_MANY_REQUESTS') {
    return { delivery_id: deliveryId, outcome: 'retry', error };
  }
  // MessageTooBig, InvalidCredentials, MismatchSenderId and anything unknown won't fix itself.
  return { delivery_id: deliveryId, outcome: 'failed', error };
}

type PostResult =
  | { kind: 'ok'; json: unknown }
  /** Expo definitely didn't accept the request (HTTP 429 or 5xx before any processing). */
  | { kind: 'retryable'; error: string }
  /** Expo refused the request (4xx): retrying the same request won't help. */
  | { kind: 'rejected'; error: string }
  /** No answer (network error or timeout): Expo may or may not have sent the pushes. */
  | { kind: 'unknown'; error: string };

async function postJson(opts: DispatchOptions, url: string, payload: unknown): Promise<PostResult> {
  const headers: Record<string, string> = {
    Accept: 'application/json',
    'Accept-Encoding': 'gzip, deflate',
    'Content-Type': 'application/json',
  };
  if (opts.accessToken) headers.Authorization = `Bearer ${opts.accessToken}`;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
  try {
    const res = await opts.fetch(url, {
      method: 'POST',
      headers,
      body: JSON.stringify(payload),
      signal: controller.signal,
    });
    if (res.status === 429 || res.status >= 500)
      return { kind: 'retryable', error: `HTTP_${res.status}` };
    if (!res.ok) return { kind: 'rejected', error: `HTTP_${res.status}` };
    return { kind: 'ok', json: await res.json() };
  } catch {
    return { kind: 'unknown', error: 'NetworkError' };
  } finally {
    clearTimeout(timer);
  }
}

function chunk<T>(items: T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size));
  return out;
}

/** Sends one batch and returns one result per delivery, in the same order. */
export async function sendBatch(
  opts: DispatchOptions,
  batch: ClaimedDelivery[],
): Promise<DeliveryResult[]> {
  const response = await postJson(opts, EXPO_SEND_URL, batch.map(buildMessage));
  if (response.kind === 'retryable') {
    return batch.map((d) => ({
      delivery_id: d.delivery_id,
      outcome: 'retry',
      error: response.error,
    }));
  }
  if (response.kind === 'unknown') {
    // Expo may already have sent these. Sending again could show the push twice, so it is
    // dropped instead (at most one push per phone; the inbox still has the notification).
    return batch.map((d) => ({
      delivery_id: d.delivery_id,
      outcome: 'failed',
      error: response.error,
    }));
  }
  if (response.kind === 'rejected') {
    return batch.map((d) => ({
      delivery_id: d.delivery_id,
      outcome: 'failed',
      error: response.error,
    }));
  }
  const tickets = isRecord(response.json) ? response.json.data : undefined;
  if (!Array.isArray(tickets) || tickets.length !== batch.length) {
    return batch.map((d) => ({
      delivery_id: d.delivery_id,
      outcome: 'failed',
      error: 'BadResponse',
    }));
  }
  return batch.map((d, i) => classifyTicket(d.delivery_id, tickets[i]));
}

/** Checks receipts for one batch of sent deliveries. */
export async function checkReceipts(
  opts: DispatchOptions,
  batch: SentDelivery[],
): Promise<DeliveryResult[]> {
  const response = await postJson(opts, EXPO_RECEIPTS_URL, { ids: batch.map((d) => d.ticket_id) });
  if (response.kind !== 'ok') {
    // Leave them as sent; the lease expires and a later run checks again.
    return batch.map((d) => ({ delivery_id: d.delivery_id, outcome: 'pending' }));
  }
  const receipts =
    isRecord(response.json) && isRecord(response.json.data) ? response.json.data : {};
  return batch.map((d) => classifyReceipt(d.delivery_id, receipts[d.ticket_id]));
}

/** One dispatcher run. Database errors are thrown to the caller; Expo errors are recorded. */
export async function dispatch(opts: DispatchOptions): Promise<DispatchSummary> {
  const summary: DispatchSummary = {
    claimed: 0,
    sent: 0,
    retried: 0,
    failed: 0,
    unregistered: 0,
    uncertain: 0,
    receiptsChecked: 0,
  };
  const maxRounds = opts.maxRounds ?? 10;

  for (let round = 0; round < maxRounds; round += 1) {
    const claimed = await opts.store.claimDeliveries(SEND_BATCH);
    if (claimed.length === 0) break;
    summary.claimed += claimed.length;
    for (const batch of chunk(claimed, SEND_BATCH)) {
      const results = await sendBatch(opts, batch);
      await opts.store.recordTickets(results);
      for (const r of results) {
        if (r.outcome === 'ok') summary.sent += 1;
        else if (r.outcome === 'retry') summary.retried += 1;
        else if (r.outcome === 'device_not_registered') summary.unregistered += 1;
        else if (r.error === 'NetworkError') summary.uncertain += 1;
        else summary.failed += 1;
      }
    }
    if (claimed.length < SEND_BATCH) break;
  }

  const due = await opts.store.claimReceipts(RECEIPT_BATCH);
  for (const batch of chunk(due, RECEIPT_BATCH)) {
    const results = await checkReceipts(opts, batch);
    await opts.store.recordReceipts(results);
    summary.receiptsChecked += batch.length;
    summary.unregistered += results.filter((r) => r.outcome === 'device_not_registered').length;
  }
  return summary;
}
