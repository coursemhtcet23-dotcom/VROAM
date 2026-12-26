/**
 * Client-side mirrors of backend input checks, for immediate feedback only. The database
 * (changelog 002) is authoritative and rejects invalid values on every write path.
 */

export const DISPLAY_NAME_MAX_LENGTH = 80;

/**
 * Same shape rule as docs/UPI_VALIDATION.md. The database constraint
 * (user_private_details_upi_id_format, changeset 011) expresses it without the {2,256}
 * quantifier because PostgreSQL limits repetition bounds to 255.
 */
const UPI_ID_PATTERN = /^[a-zA-Z0-9._-]{2,256}@[a-zA-Z0-9.-]+$/;

/** Indian mobile number: 10 digits starting 6–9, as entered after the +91 prefix. */
const INDIAN_MOBILE_PATTERN = /^[6-9][0-9]{9}$/;

export type ValidationResult<T> = { ok: true; value: T } | { ok: false; message: string };

export function validateDisplayName(input: string): ValidationResult<string> {
  const value = input.trim();
  if (!value) return { ok: false, message: 'Enter your name.' };
  if (value.length > DISPLAY_NAME_MAX_LENGTH) {
    return { ok: false, message: `Use ${DISPLAY_NAME_MAX_LENGTH} characters or fewer.` };
  }
  return { ok: true, value };
}

/**
 * Required phone number (VROAM-25). Accepts "98765 43210", "+91 98765 43210" or "09876543210"
 * and returns E.164 (+919876543210). Format check only: not verified.
 */
export function normalizeIndianPhone(input: string): ValidationResult<string> {
  const compact = input.replace(/[\s()-]/g, '');
  if (!compact) return { ok: false, message: 'Enter your phone number.' };
  const local = compact.replace(/^(\+91|0091|91(?=[6-9][0-9]{9}$)|0(?=[6-9][0-9]{9}$))/, '');
  if (!INDIAN_MOBILE_PATTERN.test(local)) {
    return { ok: false, message: 'Enter a 10-digit Indian mobile number.' };
  }
  return { ok: true, value: `+91${local}` };
}

/** Formats a stored +91 number for the input field (digits after the prefix). */
export function phoneForInput(stored: string | null | undefined): string {
  if (!stored) return '';
  return stored.startsWith('+91') ? stored.slice(3) : stored;
}

/**
 * Optional UPI ID, format check only. Trims surrounding whitespace and otherwise preserves
 * the value. Passing this check does NOT mean the ID exists, is active, or belongs to the user.
 */
export function validateUpiIdFormat(input: string): ValidationResult<string | null> {
  const value = input.trim();
  if (!value) return { ok: true, value: null };
  if (!UPI_ID_PATTERN.test(value)) {
    return { ok: false, message: 'Enter a UPI ID in the format name@bank, without spaces.' };
  }
  return { ok: true, value };
}
