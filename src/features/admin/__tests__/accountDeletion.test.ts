import { blockerCopy, parseBlockerHint, parseMyAccountDeletion } from '../accountDeletion';

describe('parseMyAccountDeletion', () => {
  it('reads a user who can delete, one with blockers, and an admin', () => {
    expect(parseMyAccountDeletion({ blockers: [], is_admin: false })).toEqual({
      blockers: [],
      isAdmin: false,
    });
    expect(
      parseMyAccountDeletion({ blockers: ['ride_creator', 'payment_receiver'], is_admin: false }),
    ).toEqual({ blockers: ['ride_creator', 'payment_receiver'], isAdmin: false });
    expect(parseMyAccountDeletion({ blockers: [], is_admin: true })).toEqual({
      blockers: [],
      isAdmin: true,
    });
  });

  it.each([
    [{ blockers: ['unknown'], is_admin: false }],
    [{ blockers: null, is_admin: false }],
    [{ blockers: [], is_admin: 'no' }],
    [{ blockers: [] }],
    [null],
    [[]],
  ])('rejects an unexpected row %#', (row) => {
    expect(parseMyAccountDeletion(row)).toBeNull();
  });
});

describe('parseBlockerHint', () => {
  it('reads the comma-separated hint and ignores unknown codes', () => {
    expect(parseBlockerHint('ride_creator,payment_receiver')).toEqual([
      'ride_creator',
      'payment_receiver',
    ]);
    expect(parseBlockerHint('ride_rider, something_new')).toEqual(['ride_rider']);
    expect(parseBlockerHint(null)).toEqual([]);
  });

  it('has guidance for every blocker', () => {
    for (const code of [
      'ride_creator',
      'ride_rider',
      'payment_payer',
      'payment_receiver',
    ] as const) {
      expect(blockerCopy[code].length).toBeGreaterThan(10);
    }
  });
});
