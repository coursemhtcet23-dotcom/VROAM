import type { RideStatus } from './ridesRepository';
import { isPaymentStatus, type PaymentMethod, type PaymentStatus } from './settlement';

/**
 * Pay when you get off (docs/METER_SPLIT_SPEC.md, changelog 025). On a metered auto each
 * person pays for the part they travelled, when they get off, to the person paying the driver
 * (the collector). The database works out every amount; this module only validates what it
 * returns and words it. Amounts are integer paise.
 */

/** 'meter': people pay as they get off. 'total': one fare entered at the end (Uber). */
export type FareFlow = 'meter' | 'total';
export type MeterPersonState = 'on' | 'off' | 'later';
/** What happened to a request to pay the driver. 'moved': they pay the driver from now. */
export type CollectorAnswer = 'asked' | 'agreed' | 'moved' | 'declined';

/** What the amount being typed is for. */
export type MeterAction =
  /** The signed-in person gets off; someone else pays the driver. */
  | 'getOff'
  /** The collector records other people getting off or in. */
  | 'others'
  /** The collector gets off and someone else pays the driver. */
  | 'handOver'
  /** Someone takes over from a collector who already got off. */
  | 'takeOver'
  /** The end of the ride. */
  | 'finish'
  /** The collector corrects or undoes the latest stop. */
  | 'correct';

export interface MeterPerson {
  memberId: string;
  name: string;
  photoUrl: string | null;
  state: MeterPersonState;
  isMe: boolean;
  isCreator: boolean;
  isCollector: boolean;
  /** Asked to pay the driver next. */
  isProposed: boolean;
  /** Your own so far; everyone's once the ride has ended. */
  sharePaise: number | null;
}

export interface MeterStop {
  seq: number;
  amountPaise: number;
  estimated: boolean;
  final: boolean;
  offIds: string[];
  onIds: string[];
}

/** One amount between the signed-in person and someone else. */
export interface MeterDue {
  id: string;
  direction: 'you_owe' | 'owed_to_you';
  name: string;
  /** Their own part of the ride. */
  sharePaise: number;
  /** Other people's money they received and pass on. */
  passedOnPaise: number;
  status: PaymentStatus;
  method: PaymentMethod | null;
  /** The person you owe has a usable UPI ID. Never the ID itself. */
  upiAvailable: boolean;
}

export interface MeterRide {
  flow: 'meter';
  rideStatus: RideStatus;
  canSwitch: boolean;
  /** Sent with every change, so one made from an out-of-date screen is refused. */
  version: number;
  lastPaise: number;
  previousPaise: number;
  /** Someone has got on or off. */
  started: boolean;
  farePaise: number | null;
  /** Other people's money the signed-in person holds. */
  heldPaise: number;
  canCorrect: boolean;
  canUndo: boolean;
  proposalAccepted: boolean;
  people: MeterPerson[];
  me: MeterPerson;
  collector: MeterPerson;
  stops: MeterStop[];
  dues: MeterDue[];
}

export type MeterRideState =
  MeterRide | { flow: 'total'; rideStatus: RideStatus; canSwitch: boolean };

export interface MeterAmountInput {
  rideId: string;
  /** Same key for every retry of one change; see requestKey.ts. */
  requestKey: string;
  version: number;
  amountPaise: number;
}
export interface MeterStopInput extends MeterAmountInput {
  offIds: string[];
  onIds: string[];
  estimated: boolean;
}
export interface HandOverInput extends MeterAmountInput {
  alsoOffIds: string[];
  nextMemberId: string;
  agreedInPerson: boolean;
}

const asRecord = (value: unknown): Record<string, unknown> | null =>
  typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
const isCount = (value: unknown): value is number =>
  typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
const isIds = (value: unknown): value is string[] =>
  Array.isArray(value) && value.every((id) => typeof id === 'string');
const isStarted = (value: unknown): value is RideStatus =>
  value === 'in_progress' || value === 'awaiting_settlement' || value === 'completed';
const isRideStatus = (value: unknown): value is RideStatus =>
  isStarted(value) || value === 'open' || value === 'locked' || value === 'cancelled';

function parseList<T>(value: unknown, parse: (row: unknown) => T | null): T[] | null {
  if (!Array.isArray(value)) return null;
  const items: T[] = [];
  for (const row of value) {
    const item = parse(row);
    if (!item) return null;
    items.push(item);
  }
  return items;
}

function parsePerson(row: unknown): MeterPerson | null {
  const r = asRecord(row);
  if (
    !r ||
    typeof r.member_id !== 'string' ||
    typeof r.name !== 'string' ||
    (r.state !== 'on' && r.state !== 'off' && r.state !== 'later') ||
    typeof r.is_me !== 'boolean' ||
    typeof r.is_creator !== 'boolean' ||
    typeof r.is_collector !== 'boolean' ||
    typeof r.is_proposed !== 'boolean' ||
    (r.share_paise !== null && !isCount(r.share_paise))
  ) {
    return null;
  }
  return {
    memberId: r.member_id,
    name: r.name,
    photoUrl: typeof r.photo_url === 'string' ? r.photo_url : null,
    state: r.state,
    isMe: r.is_me,
    isCreator: r.is_creator,
    isCollector: r.is_collector,
    isProposed: r.is_proposed,
    sharePaise: r.share_paise,
  };
}

function parseStop(row: unknown): MeterStop | null {
  const r = asRecord(row);
  if (
    !r ||
    !isCount(r.seq) ||
    !isCount(r.amount_paise) ||
    typeof r.estimated !== 'boolean' ||
    typeof r.final !== 'boolean' ||
    !isIds(r.off) ||
    !isIds(r.on)
  ) {
    return null;
  }
  return {
    seq: r.seq,
    amountPaise: r.amount_paise,
    estimated: r.estimated,
    final: r.final,
    offIds: r.off,
    onIds: r.on,
  };
}

function parseDue(row: unknown): MeterDue | null {
  const r = asRecord(row);
  if (
    !r ||
    typeof r.id !== 'string' ||
    (r.direction !== 'you_owe' && r.direction !== 'owed_to_you') ||
    typeof r.name !== 'string' ||
    !isCount(r.share_paise) ||
    !isCount(r.passed_on_paise) ||
    !isPaymentStatus(r.status) ||
    (r.method !== null && r.method !== 'upi' && r.method !== 'cash') ||
    typeof r.upi_available !== 'boolean'
  ) {
    return null;
  }
  return {
    id: r.id,
    direction: r.direction,
    name: r.name,
    sharePaise: r.share_paise,
    passedOnPaise: r.passed_on_paise,
    status: r.status,
    method: r.method,
    upiAvailable: r.upi_available,
  };
}

/**
 * Validates get_meter_ride. Refuses a ride without exactly one of you and one collector, or
 * an ended ride whose shares don't add up to its fare, so wrong amounts are never shown.
 */
export function parseMeterRide(value: unknown): MeterRideState | null {
  const r = asRecord(value);
  if (!r || typeof r.can_switch !== 'boolean') return null;
  if (r.flow === 'total') {
    return isRideStatus(r.ride_status)
      ? { flow: 'total', rideStatus: r.ride_status, canSwitch: r.can_switch }
      : null;
  }
  const people = parseList(r.people, parsePerson);
  const stops = parseList(r.stops, parseStop);
  const dues = parseList(r.dues, parseDue);
  if (
    r.flow !== 'meter' ||
    !isRideStatus(r.ride_status) ||
    !isCount(r.version) ||
    !isCount(r.last_paise) ||
    !isCount(r.previous_paise) ||
    typeof r.started !== 'boolean' ||
    (r.fare_paise !== null && !isCount(r.fare_paise)) ||
    !isCount(r.held_paise) ||
    typeof r.can_correct !== 'boolean' ||
    typeof r.can_undo !== 'boolean' ||
    typeof r.proposal_accepted !== 'boolean' ||
    !people ||
    !stops ||
    !dues
  ) {
    return null;
  }
  const [me, secondMe] = people.filter((p) => p.isMe);
  const [collector, secondCollector] = people.filter((p) => p.isCollector);
  if (!me || secondMe || !collector || secondCollector) return null;
  if (
    r.fare_paise !== null &&
    people.reduce((sum, p) => sum + (p.sharePaise ?? 0), 0) !== r.fare_paise
  ) {
    return null;
  }
  return {
    flow: 'meter',
    rideStatus: r.ride_status,
    canSwitch: r.can_switch,
    version: r.version,
    lastPaise: r.last_paise,
    previousPaise: r.previous_paise,
    started: r.started,
    farePaise: r.fare_paise,
    heldPaise: r.held_paise,
    canCorrect: r.can_correct,
    canUndo: r.can_undo,
    proposalAccepted: r.proposal_accepted,
    people,
    me,
    collector,
    stops,
    dues,
  };
}

export const dueTotal = (due: Pick<MeterDue, 'sharePaise' | 'passedOnPaise'>) =>
  due.sharePaise + due.passedOnPaise;

/** Everyone in the auto except the signed-in person. */
export const othersInAuto = (ride: MeterRide) =>
  ride.people.filter((p) => p.state === 'on' && !p.isMe);

/** "Asha", "Asha and Bina", "Asha, Bina and Dev". */
export function listNames(names: readonly string[]): string {
  const last = names[names.length - 1] ?? '';
  return names.length < 2 ? last : `${names.slice(0, -1).join(', ')} and ${last}`;
}

/** What happened at a stop: "Asha got off", "Bina got in · Asha got off". */
export function stopLine(ride: MeterRide, stop: MeterStop): string {
  const named = (ids: string[]) =>
    listNames(
      ride.people.filter((p) => ids.includes(p.memberId)).map((p) => (p.isMe ? 'You' : p.name)),
    );
  if (stop.final) return 'End of ride';
  return [
    ...(stop.onIds.length > 0 ? [`${named(stop.onIds)} got in`] : []),
    ...(stop.offIds.length > 0 ? [`${named(stop.offIds)} got off`] : []),
  ].join(' · ');
}
