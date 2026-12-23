import type { SplitMethod } from './rideDraft';
import type { RideStatus } from './ridesRepository';

/**
 * Fare entry and split display (Task 08). The database allocates every share exactly, in
 * whole paise (changelog 009, calculation version fare-v1); this module only parses what the
 * creator types into integer paise and formats the stored values. It never recalculates
 * shares, so what the screens show is always what the database committed or previewed.
 */

/** The largest fare ride_fares.actual_fare (numeric(10,2)) can store: ₹99,999,999.99. */
export const MAX_FARE_PAISE = 9_999_999_999;

/** One participant's share, as previewed or stored. */
export interface FareShare {
  memberId: string;
  /**
   * Null for another rider when the viewer is a rider: co-riders' profiles aren't shared
   * with riders yet (decision log #7, #12). The creator sees every name.
   */
  name: string | null;
  photoUrl: string | null;
  isCreator: boolean;
  /** True for the signed-in user's own share. */
  isViewer: boolean;
  /** Participant order used for remainder paise (joining order; the creator is first). */
  position: number;
  /** Recorded distance in hundredths of a km; distance split only. */
  distanceHundredths: number | null;
  amountPaise: number;
}

export interface FareSplit {
  farePaise: number;
  splitMethod: SplitMethod;
  calculationVersion: string;
  /** False for a preview the creator hasn't confirmed yet. */
  finalized: boolean;
  /** Sum of every participant's recorded distance, in hundredths of a km; distance split only. */
  totalDistanceHundredths: number | null;
  shares: FareShare[];
}

/** Fare can be entered once the ride has started and until it has been entered. */
export const canEnterFare = (status: RideStatus) => status === 'in_progress';

/** The fare and shares exist (they are written in the same step that leaves in_progress). */
export const isFareEntered = (status: RideStatus) =>
  status === 'awaiting_settlement' || status === 'completed';

export type FareInputResult =
  { ok: true; paise: number } | { ok: false; reason: 'empty' | 'format' | 'zero' | 'tooLarge' };

export const fareInputMessages: Record<Exclude<FareInputResult, { ok: true }>['reason'], string> = {
  empty: 'Enter the fare you paid the driver.',
  format: 'Use numbers only, with up to 2 decimal places (for example 684 or 684.50).',
  zero: 'The fare must be more than ₹0.',
  tooLarge: 'That amount is too large. Check the fare and try again.',
};

/**
 * Parses a typed rupee amount into whole paise without floating point: "684" → 68400,
 * "684.5" → 68450, "0.05" → 5. Spaces and Indian/Western thousands separators are ignored.
 */
export function parseFareInput(text: string): FareInputResult {
  const cleaned = text.replace(/[\s,₹]/g, '');
  if (cleaned === '') return { ok: false, reason: 'empty' };
  const match = /^(\d*)(?:\.(\d{0,2}))?$/.exec(cleaned);
  if (!match || (match[1] === '' && !match[2])) return { ok: false, reason: 'format' };
  const rupees = (match[1] ?? '').replace(/^0+(?=\d)/, '');
  if (rupees.length > 8) return { ok: false, reason: 'tooLarge' };
  const paise = Number(rupees || '0') * 100 + Number((match[2] ?? '').padEnd(2, '0'));
  if (paise < 1) return { ok: false, reason: 'zero' };
  if (paise > MAX_FARE_PAISE) return { ok: false, reason: 'tooLarge' };
  return { ok: true, paise };
}

/** 1234567 → "12,34,567" (Indian digit grouping). */
function groupIndian(whole: number): string {
  const digits = String(whole);
  if (digits.length <= 3) return digits;
  const last3 = digits.slice(-3);
  const rest = digits.slice(0, -3).replace(/\B(?=(\d{2})+(?!\d))/g, ',');
  return `${rest},${last3}`;
}

/**
 * Display policy for shares and totals (Figma 2:58): the nearest whole rupee, halves rounded
 * up. Exact amounts are always shown alongside in each calculation line.
 */
export function formatRupees(paise: number): string {
  return `₹${groupIndian(Math.floor((paise + 50) / 100))}`;
}

/** Exact amount: whole rupees when there are no paise ("₹684"), otherwise "₹268.05". */
export function formatExactRupees(paise: number): string {
  const whole = Math.floor(paise / 100);
  const rest = paise % 100;
  return rest === 0
    ? `₹${groupIndian(whole)}`
    : `₹${groupIndian(whole)}.${String(rest).padStart(2, '0')}`;
}

/**
 * 26805 → "268.05": the amount as a UPI app's amount field takes it (no ₹, no grouping, always
 * two decimals), matching the amount in the UPI payment link.
 */
export function formatUpiAmount(paise: number): string {
  return `${Math.floor(paise / 100)}.${String(paise % 100).padStart(2, '0')}`;
}

/** 723 → "7.23 km". */
export function formatKm(hundredths: number): string {
  return `${Math.floor(hundredths / 100)}.${String(hundredths % 100).padStart(2, '0')} km`;
}

/**
 * How one share was worked out, with its exact amount:
 * "7.23 km ÷ 20.95 km × ₹684 = ₹236.05" or "₹684 ÷ 3 people = ₹228".
 */
export function calculationLine(split: FareSplit, share: FareShare): string {
  const fare = formatExactRupees(split.farePaise);
  const exact = formatExactRupees(share.amountPaise);
  if (
    split.splitMethod === 'distance' &&
    share.distanceHundredths !== null &&
    split.totalDistanceHundredths !== null
  ) {
    return `${formatKm(share.distanceHundredths)} ÷ ${formatKm(split.totalDistanceHundredths)} × ${fare} = ${exact}`;
  }
  const people = split.shares.length;
  return `${fare} ÷ ${people} ${people === 1 ? 'person' : 'people'} = ${exact}`;
}

/** What the other riders reimburse the creator: every share except the creator's own. */
export const owedToCreatorPaise = (split: FareSplit) =>
  split.shares.reduce((sum, share) => (share.isCreator ? sum : sum + share.amountPaise), 0);

export const creatorShare = (split: FareSplit) => split.shares.find((share) => share.isCreator);
export const viewerShare = (split: FareSplit) => split.shares.find((share) => share.isViewer);

const toInteger = (value: unknown): number | null => {
  const n = typeof value === 'string' ? Number(value) : value;
  return typeof n === 'number' && Number.isSafeInteger(n) ? n : null;
};

interface ParsedRow {
  share: FareShare;
  farePaise: number;
  splitMethod: SplitMethod;
  calculationVersion: string;
  finalized: boolean;
  totalDistanceHundredths: number | null;
}

function parseFareRow(row: unknown): ParsedRow | null {
  if (typeof row !== 'object' || row === null) return null;
  const r = row as Record<string, unknown>;
  const position = toInteger(r.share_position);
  const amount = toInteger(r.amount_paise);
  const fare = toInteger(r.fare_paise);
  const distance = r.distance_hundredths === null ? null : toInteger(r.distance_hundredths);
  const total =
    r.total_distance_hundredths === null ? null : toInteger(r.total_distance_hundredths);
  if (
    typeof r.member_id !== 'string' ||
    (typeof r.display_name !== 'string' && r.display_name !== null) ||
    typeof r.is_creator !== 'boolean' ||
    typeof r.is_viewer !== 'boolean' ||
    position === null ||
    amount === null ||
    amount < 0 ||
    fare === null ||
    fare < 1 ||
    (r.distance_hundredths !== null && distance === null) ||
    (r.total_distance_hundredths !== null && total === null) ||
    (r.split_method !== 'equal' && r.split_method !== 'distance') ||
    typeof r.calculation_version !== 'string' ||
    typeof r.finalized !== 'boolean'
  ) {
    return null;
  }
  return {
    share: {
      memberId: r.member_id,
      name: typeof r.display_name === 'string' ? r.display_name : null,
      photoUrl: typeof r.photo_url === 'string' ? r.photo_url : null,
      isCreator: r.is_creator,
      isViewer: r.is_viewer,
      position,
      distanceHundredths: distance,
      amountPaise: amount,
    },
    farePaise: fare,
    splitMethod: r.split_method,
    calculationVersion: r.calculation_version,
    finalized: r.finalized,
    totalDistanceHundredths: total,
  };
}

/**
 * Validates preview_ride_fare / get_ride_fare rows (one per participant) into one split.
 * Returns null for malformed data, rows that disagree on the fare, or shares that don't add
 * up to the fare exactly, so an inconsistent breakdown is never shown. Exported for tests.
 */
export function parseFareSplit(rows: unknown): FareSplit | null {
  if (!Array.isArray(rows) || rows.length === 0) return null;
  const parsed: ParsedRow[] = [];
  for (const row of rows) {
    const item = parseFareRow(row);
    if (!item) return null;
    parsed.push(item);
  }
  const [first] = parsed;
  if (!first) return null;
  const consistent = parsed.every(
    (p) =>
      p.farePaise === first.farePaise &&
      p.splitMethod === first.splitMethod &&
      p.calculationVersion === first.calculationVersion &&
      p.finalized === first.finalized &&
      p.totalDistanceHundredths === first.totalDistanceHundredths,
  );
  const shares = parsed.map((p) => p.share).sort((a, b) => a.position - b.position);
  const total = shares.reduce((sum, share) => sum + share.amountPaise, 0);
  if (!consistent || total !== first.farePaise) return null;
  if (shares.filter((share) => share.isCreator).length !== 1) return null;
  return {
    farePaise: first.farePaise,
    splitMethod: first.splitMethod,
    calculationVersion: first.calculationVersion,
    finalized: first.finalized,
    totalDistanceHundredths: first.totalDistanceHundredths,
    shares,
  };
}
