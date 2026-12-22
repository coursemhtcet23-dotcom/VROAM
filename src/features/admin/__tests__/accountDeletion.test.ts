import {
  blockerCopy,
  parseBlockerHint,
  parseDeletionRequest,
  parseMyAccountDeletion,
} from '../accountDeletion';

const requestRow = {
  request_id: 'd1',
  user_id: 'u1',
  display_name: 'Alice Iyer',
  profile_photo_url: '  ',
  account_status: 'active',
  requested_at: '2026-12-22T07:00:00.123456+00:00',
  blockers: ['payment_payer'],
  is_staff: false,
};

describe('parseMyAccountDeletion', () => {
  it('reads a user who never asked, and a pending request', () => {
    expect(
      parseMyAccountDeletion({ status: null, requested_at: null, blockers: [], is_staff: false }),
    ).toEqual({ status: null, requestedAt: null, blockers: [], isStaff: false });
    expect(
      parseMyAccountDeletion({
        status: 'requested',
        requested_at: '2026-12-20T10:00:00Z',
        blockers: ['ride_creator'],
        is_staff: false,
      }),
    ).toEqual({
      status: 'requested',
      requestedAt: new Date('2026-12-20T10:00:00Z'),
      blockers: ['ride_creator'],
      isStaff: false,
    });
  });

  it.each([
    [{ status: 'gone', requested_at: null, blockers: [], is_staff: false }],
    [{ status: 'requested', requested_at: null, blockers: [], is_staff: false }],
    [{ status: null, requested_at: '2026-12-20T10:00:00Z', blockers: [], is_staff: false }],
    [{ status: null, requested_at: null, blockers: ['unknown'], is_staff: false }],
    [{ status: null, requested_at: null, blockers: [], is_staff: 'no' }],
    [null],
  ])('rejects an unexpected row %#', (row) => {
    expect(parseMyAccountDeletion(row)).toBeNull();
  });
});

describe('parseDeletionRequest', () => {
  it('reads a queue row and treats a blank photo as none', () => {
    expect(parseDeletionRequest(requestRow)).toEqual({
      requestId: 'd1',
      userId: 'u1',
      displayName: 'Alice Iyer',
      profilePhotoUrl: null,
      accountStatus: 'active',
      requestedAt: new Date('2026-12-22T07:00:00.123Z'),
      requestedAtRaw: '2026-12-22T07:00:00.123456+00:00',
      blockers: ['payment_payer'],
      isStaff: false,
    });
  });

  it('rejects missing fields and unknown blockers', () => {
    expect(parseDeletionRequest({ ...requestRow, blockers: ['x'] })).toBeNull();
    expect(parseDeletionRequest({ ...requestRow, is_staff: undefined })).toBeNull();
    expect(parseDeletionRequest({ ...requestRow, requested_at: 'not a date' })).toBeNull();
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
