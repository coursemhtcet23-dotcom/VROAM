import { UPI_HANDLES, UPI_HANDLES_LAST_CHECKED } from '../upiHandles';
import {
  draftFromSavedUpiId,
  emptyUpiIdDraft,
  filterUpiHandles,
  findListedHandle,
  isUntouchedSavedDraft,
  normalizeOtherHandle,
  previewUpiId,
  resolveOtherHandle,
  splitNameField,
  validateRequiredUpiIdDraft,
  validateUpiIdDraft,
  type UpiIdDraft,
} from '../upiId';

// Example values only; none is a real person's UPI ID.
const listed = (name: string, handle: string): UpiIdDraft => ({
  name,
  choice: { kind: 'listed', handle },
  otherHandle: '',
});
const other = (name: string, otherHandle: string): UpiIdDraft => ({
  name,
  choice: { kind: 'other' },
  otherHandle,
});

describe('UPI handle list', () => {
  it('has unique lower-case handles that pass the handle format rule', () => {
    const handles = UPI_HANDLES.map((entry) => entry.handle);
    expect(new Set(handles).size).toBe(handles.length);
    for (const handle of handles) expect(handle).toMatch(/^[a-z0-9.-]+$/);
  });

  it('shows Google Pay, PhonePe, Paytm and BHIM first, in that order', () => {
    const featuredApps = UPI_HANDLES.filter((entry) => entry.featured).map((entry) => entry.app);
    expect([...new Set(featuredApps)]).toEqual(['Google Pay', 'PhonePe', 'Paytm', 'BHIM']);
    const firstOther = UPI_HANDLES.findIndex((entry) => !entry.featured);
    expect(UPI_HANDLES.slice(firstOther).some((entry) => entry.featured)).toBe(false);
  });

  it('records when it was last checked', () => {
    expect(UPI_HANDLES_LAST_CHECKED).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  });
});

describe('filterUpiHandles', () => {
  it('returns the whole list, featured first, for an empty search', () => {
    expect(filterUpiHandles('  ')).toBe(UPI_HANDLES);
  });

  it('searches by handle, ignoring case and a leading @', () => {
    expect(filterUpiHandles('@OKSBI').map((entry) => entry.handle)).toEqual(['oksbi']);
  });

  it('searches by app name', () => {
    expect(filterUpiHandles('phonepe').map((entry) => entry.handle)).toEqual(['ybl', 'ibl', 'axl']);
  });

  it('searches by bank name, keeping featured handles first', () => {
    const handles = filterUpiHandles('hdfc').map((entry) => entry.handle);
    expect(handles).toEqual(['okhdfcbank', 'pthdfc', 'inhdfc']);
  });

  it('returns nothing when no handle, app or bank matches', () => {
    expect(filterUpiHandles('zzqx')).toEqual([]);
  });
});

describe('draftFromSavedUpiId', () => {
  it('is empty when nothing is saved', () => {
    expect(draftFromSavedUpiId(null)).toEqual(emptyUpiIdDraft);
  });

  it('selects a listed handle', () => {
    expect(draftFromSavedUpiId('test.name@okaxis')).toEqual(listed('test.name', 'okaxis'));
  });

  it('shows an unlisted handle under Other, exactly as saved', () => {
    expect(draftFromSavedUpiId('test.name@examplebank')).toEqual(other('test.name', 'examplebank'));
  });

  it('shows the saved text as saved, even when only the case differs from the list', () => {
    const draft = draftFromSavedUpiId('Test.Name@OKAXIS');
    expect(draft).toEqual(other('Test.Name', 'OKAXIS'));
    // Untouched, the screens save nothing, so the saved value can't be rewritten.
    expect(isUntouchedSavedDraft(draft, 'Test.Name@OKAXIS')).toBe(true);
  });
});

describe('isUntouchedSavedDraft', () => {
  it('is false once either part changes', () => {
    const saved = 'test.name@okaxis';
    expect(isUntouchedSavedDraft(draftFromSavedUpiId(saved), saved)).toBe(true);
    expect(isUntouchedSavedDraft(listed('test.name', 'oksbi'), saved)).toBe(false);
    expect(isUntouchedSavedDraft(listed('other.name', 'okaxis'), saved)).toBe(false);
    expect(isUntouchedSavedDraft(emptyUpiIdDraft, saved)).toBe(false);
  });

  it('treats an empty input as untouched when nothing is saved', () => {
    expect(isUntouchedSavedDraft(emptyUpiIdDraft, null)).toBe(true);
  });
});

describe('splitNameField', () => {
  it('splits a full UPI ID with a listed handle and selects it', () => {
    expect(splitNameField({ ...emptyUpiIdDraft, name: 'test.name@YBL' })).toEqual(
      listed('test.name', 'ybl'),
    );
  });

  it('puts an unlisted handle under Other', () => {
    expect(splitNameField({ ...emptyUpiIdDraft, name: 'test.name@examplebank' })).toEqual(
      other('test.name', 'examplebank'),
    );
  });

  it('keeps anything after a second @ in the handle so the check can flag it', () => {
    expect(splitNameField({ ...emptyUpiIdDraft, name: 'test@upi@bank' })).toEqual(
      other('test', 'upi@bank'),
    );
  });

  it('drops a trailing @ and keeps the chosen handle', () => {
    expect(splitNameField(listed('test.name@', 'oksbi'))).toEqual(listed('test.name', 'oksbi'));
  });

  it('leaves a name without @ unchanged', () => {
    const draft = listed('test.name', 'oksbi');
    expect(splitNameField(draft)).toBe(draft);
  });
});

describe('Other handle', () => {
  it('ignores one leading @ and surrounding spaces', () => {
    expect(normalizeOtherHandle('  @examplebank ')).toBe('examplebank');
  });

  it('selects the listed handle when the typed one is in the list', () => {
    expect(resolveOtherHandle(other('test.name', '@OkIcici'))).toEqual({
      draft: listed('test.name', 'okicici'),
      matched: 'okicici',
    });
  });

  it('keeps an unlisted handle under Other, tidied', () => {
    expect(resolveOtherHandle(other('test.name', '@examplebank'))).toEqual({
      draft: other('test.name', 'examplebank'),
    });
  });

  it('finds listed handles regardless of case', () => {
    expect(findListedHandle(' UPI ')?.app).toBe('BHIM');
    expect(findListedHandle('examplebank')).toBeUndefined();
  });
});

describe('previewUpiId', () => {
  it('joins both parts once both are filled in', () => {
    expect(previewUpiId(listed('test.name', 'oksbi'))).toBe('test.name@oksbi');
    expect(previewUpiId(other('test.name', '@examplebank'))).toBe('test.name@examplebank');
  });

  it('shows nothing while a part is missing', () => {
    expect(previewUpiId(listed('', 'oksbi'))).toBeNull();
    expect(previewUpiId(other('test.name', ''))).toBeNull();
  });
});

describe('validateUpiIdDraft', () => {
  it('accepts an empty input as no UPI ID', () => {
    expect(validateUpiIdDraft(emptyUpiIdDraft)).toMatchObject({ ok: true, value: null });
    expect(validateUpiIdDraft(other('', ''))).toMatchObject({ ok: true, value: null });
  });

  it('joins a listed handle', () => {
    expect(validateUpiIdDraft(listed(' test.name ', 'oksbi'))).toMatchObject({
      ok: true,
      value: 'test.name@oksbi',
    });
  });

  it('joins an unlisted Other handle with a leading @', () => {
    expect(validateUpiIdDraft(other('test.name', '@examplebank'))).toMatchObject({
      ok: true,
      value: 'test.name@examplebank',
    });
  });

  it('selects a listed handle typed under Other and says so', () => {
    expect(validateUpiIdDraft(other('test.name', 'ybl'))).toMatchObject({
      ok: true,
      value: 'test.name@ybl',
      draft: listed('test.name', 'ybl'),
      matched: 'ybl',
    });
  });

  it('splits a pasted full UPI ID', () => {
    expect(validateUpiIdDraft({ ...emptyUpiIdDraft, name: 'test.name@examplebank' })).toMatchObject(
      { ok: true, value: 'test.name@examplebank', draft: other('test.name', 'examplebank') },
    );
  });

  it('requires the handle when only the name is filled in', () => {
    expect(validateUpiIdDraft({ ...emptyUpiIdDraft, name: 'test.name' })).toMatchObject({
      ok: false,
      errors: { handle: 'Choose the part after @.' },
    });
  });

  it('requires the name when only the handle is chosen', () => {
    expect(validateUpiIdDraft(listed('', 'oksbi'))).toMatchObject({
      ok: false,
      errors: { name: 'Enter the part before @.' },
    });
  });

  it('requires the Other handle when Other is empty', () => {
    expect(validateUpiIdDraft(other('test.name', ' @ '))).toMatchObject({
      ok: false,
      errors: { handle: 'Enter the part after @.' },
    });
  });

  it('rejects invalid characters in either part', () => {
    expect(validateUpiIdDraft(listed('test name', 'oksbi'))).toMatchObject({
      ok: false,
      errors: { name: expect.stringContaining('letters, numbers') },
    });
    expect(validateUpiIdDraft(other('test.name', 'example_bank'))).toMatchObject({
      ok: false,
      errors: { handle: expect.stringContaining('Check the spelling') },
    });
  });

  it('rejects a second @', () => {
    expect(validateUpiIdDraft({ ...emptyUpiIdDraft, name: 'test@upi@bank' })).toMatchObject({
      ok: false,
      errors: { handle: 'A UPI ID has only one @. Check the part after @.' },
    });
  });

  it('rejects a one-character name part', () => {
    expect(validateUpiIdDraft(listed('t', 'oksbi'))).toMatchObject({
      ok: false,
      errors: { name: 'The part before @ needs at least 2 characters.' },
    });
  });
});

describe('validateRequiredUpiIdDraft (VROAM-25)', () => {
  it('refuses an empty UPI ID and passes other errors and valid values through', () => {
    expect(validateRequiredUpiIdDraft(emptyUpiIdDraft)).toMatchObject({
      ok: false,
      errors: { name: 'Enter your UPI ID.' },
    });
    expect(validateRequiredUpiIdDraft({ ...emptyUpiIdDraft, name: 'test.name' })).toMatchObject({
      ok: false,
      errors: { handle: 'Choose the part after @.' },
    });
    expect(validateRequiredUpiIdDraft({ ...emptyUpiIdDraft, name: 'test.name@ybl' })).toMatchObject(
      { ok: true, value: 'test.name@ybl' },
    );
  });
});
