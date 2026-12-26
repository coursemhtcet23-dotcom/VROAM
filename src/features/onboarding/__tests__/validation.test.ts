import {
  normalizeIndianPhone,
  phoneForInput,
  validateDisplayName,
  validateUpiIdFormat,
} from '../validation';

describe('validateUpiIdFormat (format only, docs/UPI_VALIDATION.md)', () => {
  it.each(['rahul@oksbi', '9876543210@ybl', 'user.name@okaxis'])('accepts %s', (value) => {
    expect(validateUpiIdFormat(value)).toEqual({ ok: true, value });
  });

  it.each(['rahul@', '@oksbi', 'rahul@upi@bank', 'ra hul@oksbi', 'r@oksbi'])(
    'rejects %s',
    (value) => {
      expect(validateUpiIdFormat(value).ok).toBe(false);
    },
  );

  it('trims surrounding whitespace and otherwise preserves the value', () => {
    expect(validateUpiIdFormat('  User.Name@OkAxis \n')).toEqual({
      ok: true,
      value: 'User.Name@OkAxis',
    });
  });

  it('treats empty input as "no UPI ID" because it is optional', () => {
    expect(validateUpiIdFormat('   ')).toEqual({ ok: true, value: null });
  });
});

describe('normalizeIndianPhone', () => {
  it.each([
    ['9876543210', '+919876543210'],
    ['98765 43210', '+919876543210'],
    ['+91 98765 43210', '+919876543210'],
    ['09876543210', '+919876543210'],
    ['919876543210', '+919876543210'],
  ])('normalises %s', (input, expected) => {
    expect(normalizeIndianPhone(input)).toEqual({ ok: true, value: expected });
  });

  it.each(['12345', '5876543210', '98765432101', 'abcdefghij'])('rejects %s', (input) => {
    expect(normalizeIndianPhone(input).ok).toBe(false);
  });

  it('requires a phone number (VROAM-25)', () => {
    expect(normalizeIndianPhone('')).toEqual({ ok: false, message: 'Enter your phone number.' });
    expect(normalizeIndianPhone('  ')).toEqual({ ok: false, message: 'Enter your phone number.' });
  });

  it('formats a stored number for editing', () => {
    expect(phoneForInput('+919876543210')).toBe('9876543210');
    expect(phoneForInput(null)).toBe('');
  });
});

describe('validateDisplayName', () => {
  it('requires a non-blank name', () => {
    expect(validateDisplayName('   ').ok).toBe(false);
  });

  it('limits the length to match the database check', () => {
    expect(validateDisplayName('a'.repeat(81)).ok).toBe(false);
    expect(validateDisplayName(` ${'a'.repeat(80)} `)).toEqual({ ok: true, value: 'a'.repeat(80) });
  });
});
