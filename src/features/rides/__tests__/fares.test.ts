import { distanceFareSplit, fareShare, fareSplit } from '../../../../jest/rideFixtures';
import {
  calculationLine,
  canEnterFare,
  formatExactRupees,
  formatKm,
  formatRupees,
  formatUpiAmount,
  isFareEntered,
  MAX_FARE_PAISE,
  owedToCreatorPaise,
  parseFareInput,
  parseFareSplit,
  viewerShare,
} from '../fares';

describe('parseFareInput', () => {
  it.each([
    ['684', 68400],
    ['684.5', 68450],
    ['684.50', 68450],
    ['684.', 68400],
    ['.5', 50],
    ['0.05', 5],
    ['0.01', 1],
    [' 1,250 ', 125000],
    ['₹684', 68400],
    ['007', 700],
    ['99999999.99', MAX_FARE_PAISE],
  ])('parses %j to %d paise exactly', (text, paise) => {
    expect(parseFareInput(text)).toEqual({ ok: true, paise });
  });

  it('never goes through binary floating point (0.29 is 29 paise, not 28)', () => {
    expect(parseFareInput('0.29')).toEqual({ ok: true, paise: 29 });
    expect(parseFareInput('1.15')).toEqual({ ok: true, paise: 115 });
  });

  it.each([
    ['', 'empty'],
    ['   ', 'empty'],
    ['.', 'format'],
    ['684.505', 'format'],
    ['6.8.4', 'format'],
    ['-684', 'format'],
    ['abc', 'format'],
    ['1e3', 'format'],
    ['0', 'zero'],
    ['0.00', 'zero'],
    ['100000000', 'tooLarge'],
    ['999999999.99', 'tooLarge'],
  ])('refuses %j (%s)', (text, reason) => {
    expect(parseFareInput(text)).toEqual({ ok: false, reason });
  });
});

describe('display policy', () => {
  it('shows the Figma ₹684 shares as ₹236, ₹268 and ₹180, and ₹448 owed', () => {
    expect([23605, 26805, 17990].map(formatRupees)).toEqual(['₹236', '₹268', '₹180']);
    expect(formatRupees(44795)).toBe('₹448');
    expect(formatRupees(68400)).toBe('₹684');
  });

  it('rounds halves up and groups digits the Indian way', () => {
    expect(formatRupees(49)).toBe('₹0');
    expect(formatRupees(50)).toBe('₹1');
    expect(formatRupees(10_000_000)).toBe('₹1,00,000');
    expect(formatRupees(MAX_FARE_PAISE)).toBe('₹10,00,00,000');
  });

  it('shows exact amounts with paise only when there are any', () => {
    expect(formatExactRupees(68400)).toBe('₹684');
    expect(formatExactRupees(26805)).toBe('₹268.05');
    expect(formatExactRupees(17990)).toBe('₹179.90');
    expect(formatExactRupees(1)).toBe('₹0.01');
    expect(formatExactRupees(12_345_678)).toBe('₹1,23,456.78');
  });

  it('copies the amount as a UPI app takes it: no ₹, no grouping, two decimals', () => {
    expect(formatUpiAmount(26805)).toBe('268.05');
    expect(formatUpiAmount(68400)).toBe('684.00');
    expect(formatUpiAmount(1)).toBe('0.01');
    expect(formatUpiAmount(12_345_678)).toBe('123456.78');
  });

  it('formats recorded distances from hundredths of a km', () => {
    expect(formatKm(723)).toBe('7.23 km');
    expect(formatKm(2095)).toBe('20.95 km');
    expect(formatKm(5)).toBe('0.05 km');
  });
});

describe('calculationLine', () => {
  it('explains a distance share with its exact amount', () => {
    const split = distanceFareSplit();
    expect(split.shares.map((share) => calculationLine(split, share))).toEqual([
      '7.23 km ÷ 20.95 km × ₹684 = ₹236.05',
      '8.21 km ÷ 20.95 km × ₹684 = ₹268.05',
      '5.51 km ÷ 20.95 km × ₹684 = ₹179.90',
    ]);
  });

  it('explains an equal share', () => {
    const split = fareSplit();
    expect(calculationLine(split, split.shares[0]!)).toBe('₹684 ÷ 3 people = ₹228');
    const solo = fareSplit({
      shares: [fareShare({ isCreator: true, position: 1, amountPaise: 68400 })],
    });
    expect(calculationLine(solo, solo.shares[0]!)).toBe('₹684 ÷ 1 person = ₹684');
  });
});

describe('totals', () => {
  it('excludes the creator’s own share from the amount owed to the creator', () => {
    expect(owedToCreatorPaise(distanceFareSplit())).toBe(44795);
    expect(owedToCreatorPaise(fareSplit())).toBe(45600);
    expect(
      owedToCreatorPaise(
        fareSplit({ shares: [fareShare({ isCreator: true, position: 1, amountPaise: 68400 })] }),
      ),
    ).toBe(0);
  });

  it('finds the viewer’s share', () => {
    expect(viewerShare(fareSplit())?.name).toBe('Dhruv Shah');
  });
});

describe('lifecycle helpers', () => {
  it('allows fare entry only while in progress', () => {
    expect(canEnterFare('in_progress')).toBe(true);
    for (const status of [
      'open',
      'locked',
      'awaiting_settlement',
      'completed',
      'cancelled',
    ] as const)
      expect(canEnterFare(status)).toBe(false);
    expect(isFareEntered('awaiting_settlement')).toBe(true);
    expect(isFareEntered('completed')).toBe(true);
    expect(isFareEntered('in_progress')).toBe(false);
  });
});

describe('parseFareSplit', () => {
  const row = (overrides: Record<string, unknown> = {}) => ({
    member_id: 'm1',
    display_name: 'Dhruv Shah',
    photo_url: null,
    is_creator: true,
    is_viewer: true,
    share_position: 1,
    distance_hundredths: 723,
    total_distance_hundredths: 2095,
    amount_paise: 23605,
    fare_paise: 68400,
    split_method: 'distance',
    calculation_version: 'fare-v1',
    finalized: true,
    ...overrides,
  });
  const rows = () => [
    row(),
    row({
      member_id: 'm3',
      display_name: 'Mahir Mehta',
      is_creator: false,
      is_viewer: false,
      share_position: 3,
      distance_hundredths: 551,
      amount_paise: 17990,
    }),
    row({
      member_id: 'm2',
      display_name: 'Akanksha Iyer',
      is_creator: false,
      is_viewer: false,
      share_position: 2,
      distance_hundredths: 821,
      amount_paise: 26805,
    }),
  ];

  it('builds one split in participant order', () => {
    expect(parseFareSplit(rows())).toEqual(
      distanceFareSplit({
        shares: distanceFareSplit().shares.map((share, i) => ({ ...share, memberId: `m${i + 1}` })),
      }),
    );
  });

  it('accepts a hidden co-rider name', () => {
    const split = parseFareSplit(
      rows().map((r) => (r.is_creator ? r : { ...r, display_name: null })),
    );
    expect(split?.shares.map((s) => s.name)).toEqual(['Dhruv Shah', null, null]);
  });

  it('accepts integers sent as strings (bigint columns)', () => {
    const split = parseFareSplit(
      rows().map((r) => ({ ...r, amount_paise: String(r.amount_paise), fare_paise: '68400' })),
    );
    expect(split?.shares.map((s) => s.amountPaise)).toEqual([23605, 26805, 17990]);
  });

  it('accepts an equal split with no distances', () => {
    const split = parseFareSplit(
      [22800, 22800, 22800].map((amount, i) =>
        row({
          member_id: `m${i}`,
          is_creator: i === 0,
          share_position: i + 1,
          amount_paise: amount,
          split_method: 'equal',
          distance_hundredths: null,
          total_distance_hundredths: null,
        }),
      ),
    );
    expect(split?.splitMethod).toBe('equal');
    expect(split?.totalDistanceHundredths).toBeNull();
  });

  it.each([
    ['no rows', []],
    ['not an array', null],
    ['shares that don’t add up to the fare', [row({ amount_paise: 68399 })]],
    [
      'rows that disagree on the fare',
      [
        row({ amount_paise: 100, fare_paise: 100 }),
        row({ is_creator: false, amount_paise: 0, fare_paise: 200 }),
      ],
    ],
    ['no creator share', [row({ is_creator: false, amount_paise: 68400 })]],
    [
      'two creator shares',
      [row({ amount_paise: 34200 }), row({ member_id: 'm2', amount_paise: 34200 })],
    ],
    ['a fractional amount', [row({ amount_paise: 68399.5 })]],
    ['a negative amount', [row({ amount_paise: -1 })]],
    ['an unknown split method', [row({ amount_paise: 68400, split_method: 'weighted' })]],
  ])('refuses %s', (_label, input) => {
    expect(parseFareSplit(input)).toBeNull();
  });
});
