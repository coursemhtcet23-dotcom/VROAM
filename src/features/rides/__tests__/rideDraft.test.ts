import {
  emptyDraft,
  hasErrors,
  validateAudience,
  validateDetails,
  type RideDraft,
} from '../rideDraft';

const now = new Date('2026-12-21T04:00:00Z');
const valid = (overrides: Partial<RideDraft> = {}): RideDraft => ({
  ...emptyDraft(),
  communityIds: ['c1'],
  origin: 'Borivali West',
  destination: 'NMIMS (Via Park)',
  departure: new Date('2026-12-21T06:00:00Z'),
  ...overrides,
});

describe('validateDetails', () => {
  it('accepts a complete draft with optional fields empty', () => {
    expect(validateDetails(valid(), now)).toEqual({});
  });

  it('defaults to 4 people, a cab and equal split, with no Women Only field', () => {
    expect(emptyDraft()).toMatchObject({ seats: 4, rideType: 'cab', splitMethod: 'equal' });
    expect(Object.keys(emptyDraft())).not.toContain('genderPreference');
  });

  it('attaches each problem to its field', () => {
    const errors = validateDetails(
      valid({ origin: ' ', destination: '', departure: null, meetingPoint: 'm'.repeat(121) }),
      now,
    );
    expect(Object.keys(errors).sort()).toEqual(
      ['departure', 'destination', 'meetingPoint', 'origin'].sort(),
    );
  });

  it('rejects the same origin and destination regardless of case and spacing', () => {
    expect(validateDetails(valid({ destination: '  borivali WEST ' }), now).destination).toMatch(
      /different/,
    );
  });

  it('enforces the departure window', () => {
    expect(validateDetails(valid({ departure: now }), now).departure).toMatch(/future/);
    expect(
      validateDetails(valid({ departure: new Date('2027-01-21T04:00:01Z') }), now).departure,
    ).toMatch(/30 days/);
    expect(
      validateDetails(valid({ departure: new Date('2027-01-20T04:00:00Z') }), now).departure,
    ).toBeUndefined();
  });

  it.each([
    [0, true],
    [1, false],
    [4, false],
    [5, true],
    [2.5, true],
  ])('seat count %p invalid: %p', (seats, invalid) => {
    expect(Boolean(validateDetails(valid({ seats }), now).seats)).toBe(invalid);
  });

  it('refuses distance split until it is approved', () => {
    expect(validateDetails(valid({ splitMethod: 'distance' }), now).splitMethod).toMatch(
      /isn’t available/,
    );
  });

  it('limits route labels, meeting point and note lengths', () => {
    const errors = validateDetails(
      valid({ origin: 'o'.repeat(121), meetingPoint: 'm'.repeat(120), notes: 'n'.repeat(501) }),
      now,
    );
    expect(errors.origin).toBeDefined();
    expect(errors.meetingPoint).toBeUndefined();
    expect(errors.notes).toBeDefined();
    expect(hasErrors(errors)).toBe(true);
  });
});

describe('validateAudience', () => {
  it('requires at least one community', () => {
    expect(validateAudience([])).toMatch(/at least one/);
    expect(validateAudience(['c1'])).toBeNull();
  });
});
