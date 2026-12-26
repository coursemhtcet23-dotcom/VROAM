import { validateUpiIdFormat } from '../onboarding/validation';
import { UPI_HANDLES, type UpiHandle } from './upiHandles';

/**
 * The two-part UPI ID input (VROAM-15): the name part, a fixed @, and a handle picked from
 * UPI_HANDLES or typed under "Other". The parts are joined into the one value that is saved
 * through set_my_upi_id; the database format check stays authoritative. None of this checks
 * that the ID exists or belongs to the user (docs/UPI_VALIDATION.md).
 */

export type HandleChoice =
  | { kind: 'none' }
  | { kind: 'listed'; handle: string }
  /** Not in the list: the user types the part after @ in `otherHandle`. */
  | { kind: 'other' };

export interface UpiIdDraft {
  name: string;
  choice: HandleChoice;
  otherHandle: string;
}

export interface UpiIdErrors {
  name?: string;
  handle?: string;
}

export const emptyUpiIdDraft: UpiIdDraft = { name: '', choice: { kind: 'none' }, otherHandle: '' };

/** The same per-part rules as docs/UPI_VALIDATION.md's shape check. */
const NAME_PART = /^[a-zA-Z0-9._-]+$/;
const HANDLE_PART = /^[a-zA-Z0-9.-]+$/;
const NAME_MIN = 2;
const NAME_MAX = 256;

const byHandle = new Map(UPI_HANDLES.map((entry) => [entry.handle, entry]));

/** The listed handle the user means, ignoring case, or undefined. */
export function findListedHandle(handle: string): UpiHandle | undefined {
  return byHandle.get(handle.trim().toLowerCase());
}

/**
 * Fills both parts from a saved UPI ID. Only an exact match selects a listed handle, so
 * showing the saved ID never rewrites it; anything else is shown under "Other" as saved.
 */
export function draftFromSavedUpiId(saved: string | null | undefined): UpiIdDraft {
  if (!saved) return emptyUpiIdDraft;
  const at = saved.indexOf('@');
  if (at < 0) return { ...emptyUpiIdDraft, name: saved };
  const name = saved.slice(0, at);
  const handle = saved.slice(at + 1);
  return byHandle.has(handle)
    ? { name, choice: { kind: 'listed', handle }, otherHandle: '' }
    : { name, choice: { kind: 'other' }, otherHandle: handle };
}

/**
 * True while the fields still show the saved UPI ID untouched. Screens then save nothing,
 * because checking the draft could tidy it (for example match an upper-case "Other" handle to
 * the listed one) and the saved value must not change unless the user enters a new one.
 */
export function isUntouchedSavedDraft(draft: UpiIdDraft, saved: string | null): boolean {
  const original = draftFromSavedUpiId(saved);
  return (
    draft.name === original.name &&
    draft.otherHandle === original.otherHandle &&
    draft.choice.kind === original.choice.kind &&
    (draft.choice.kind !== 'listed' ||
      (original.choice.kind === 'listed' && draft.choice.handle === original.choice.handle))
  );
}

/** The part after @ typed under "Other", without surrounding spaces or one leading @. */
export function normalizeOtherHandle(text: string): string {
  return text.trim().replace(/^@/, '').trim();
}

/** The handle the draft currently ends in ('' when none is chosen or typed). */
export function draftHandle(draft: UpiIdDraft): string {
  switch (draft.choice.kind) {
    case 'listed':
      return draft.choice.handle;
    case 'other':
      return normalizeOtherHandle(draft.otherHandle);
    default:
      return '';
  }
}

/**
 * A full UPI ID typed or pasted into the name field is split at the first @: the handle is
 * selected when listed, otherwise put under "Other". Anything after a second @ stays in the
 * handle so the format check can point it out.
 */
export function splitNameField(draft: UpiIdDraft): UpiIdDraft {
  const at = draft.name.indexOf('@');
  if (at < 0) return draft;
  const name = draft.name.slice(0, at);
  const rest = draft.name.slice(at + 1).trim();
  if (!rest) return { ...draft, name };
  const listed = findListedHandle(rest);
  return listed
    ? { name, choice: { kind: 'listed', handle: listed.handle }, otherHandle: '' }
    : { name, choice: { kind: 'other' }, otherHandle: rest };
}

/**
 * Tidies an "Other" handle (drops a leading @) and, when it is already in the list, selects
 * the listed one instead. `matched` names that handle so the screen can say so.
 */
export function resolveOtherHandle(draft: UpiIdDraft): { draft: UpiIdDraft; matched?: string } {
  if (draft.choice.kind !== 'other') return { draft };
  const handle = normalizeOtherHandle(draft.otherHandle);
  const listed = handle ? findListedHandle(handle) : undefined;
  if (listed) {
    return {
      draft: { ...draft, choice: { kind: 'listed', handle: listed.handle }, otherHandle: '' },
      matched: listed.handle,
    };
  }
  return { draft: { ...draft, otherHandle: handle } };
}

/** Both parts joined, for the preview; null until both have something in them. */
export function previewUpiId(draft: UpiIdDraft): string | null {
  const split = splitNameField(draft);
  const name = split.name.trim();
  const handle = draftHandle(split);
  return name && handle ? `${name}@${handle}` : null;
}

export type UpiIdDraftResult =
  | { ok: true; value: string | null; draft: UpiIdDraft; matched?: string }
  | { ok: false; errors: UpiIdErrors; draft: UpiIdDraft; matched?: string };

/**
 * Checks the draft and joins it into the value to save (null when both parts are empty).
 * Both parts are required once either is filled in. Returns the tidied draft so the screen
 * shows what will be saved.
 */
export function validateUpiIdDraft(input: UpiIdDraft): UpiIdDraftResult {
  const { draft, matched } = resolveOtherHandle(splitNameField(input));
  const name = draft.name.trim();
  const handle = draftHandle(draft);
  const fail = (errors: UpiIdErrors): UpiIdDraftResult => ({ ok: false, errors, draft, matched });

  if (!name && !handle) return { ok: true, value: null, draft, matched };

  const errors: UpiIdErrors = {};
  if (!name) errors.name = 'Enter the part before @.';
  else if (!NAME_PART.test(name)) {
    errors.name =
      'Use only letters, numbers, dots, hyphens and underscores before @, with no spaces.';
  } else if (name.length < NAME_MIN) errors.name = 'The part before @ needs at least 2 characters.';
  else if (name.length > NAME_MAX) errors.name = 'The part before @ is too long.';

  if (!handle) {
    errors.handle =
      draft.choice.kind === 'other' ? 'Enter the part after @.' : 'Choose the part after @.';
  } else if (handle.includes('@')) {
    errors.handle = 'A UPI ID has only one @. Check the part after @.';
  } else if (!HANDLE_PART.test(handle)) {
    errors.handle =
      'Use only letters, numbers, dots and hyphens after @, with no spaces. Check the spelling.';
  }
  if (errors.name || errors.handle) return fail(errors);

  const joined = validateUpiIdFormat(`${name}@${handle}`);
  if (!joined.ok) return fail({ name: joined.message });
  return { ok: true, value: joined.value, draft, matched };
}

export type RequiredUpiIdResult =
  | { ok: true; value: string; draft: UpiIdDraft; matched?: string }
  | { ok: false; errors: UpiIdErrors; draft: UpiIdDraft; matched?: string };

/** As validateUpiIdDraft, but an empty UPI ID is an error (required since VROAM-25). */
export function validateRequiredUpiIdDraft(input: UpiIdDraft): RequiredUpiIdResult {
  const result = validateUpiIdDraft(input);
  if (!result.ok) return result;
  if (result.value === null) {
    return {
      ok: false,
      errors: { name: 'Enter your UPI ID.' },
      draft: result.draft,
      matched: result.matched,
    };
  }
  return { ...result, value: result.value };
}

/**
 * Handles matching a search by handle, app or bank name, in list order (featured first).
 * A leading @ in the search is ignored.
 */
export function filterUpiHandles(query: string): readonly UpiHandle[] {
  const q = query.trim().toLowerCase().replace(/^@/, '');
  if (!q) return UPI_HANDLES;
  return UPI_HANDLES.filter(
    (entry) =>
      entry.handle.includes(q) ||
      entry.app.toLowerCase().includes(q) ||
      (entry.bank?.toLowerCase().includes(q) ?? false),
  );
}
