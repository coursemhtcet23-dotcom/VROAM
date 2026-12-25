import {
  needsPayment,
  parseMyPayment,
  parsePaymentQr,
  parseSettlement,
  parseUpiHandoff,
  paymentStatusCopy,
  upiPaymentUrl,
} from '../settlement';

const myPaymentRow = (overrides: Record<string, unknown> = {}) => ({
  fare_share_id: 'share-1',
  amount_paise: 26805,
  fare_paise: 68400,
  owed_to_creator_paise: 44795,
  creator_name: 'Dhruv Shah',
  creator_photo_url: null,
  payment_id: null,
  status: 'unpaid',
  method: null,
  reported_at: null,
  confirmed_at: null,
  payee_upi_available: true,
  ride_status: 'awaiting_settlement',
  ...overrides,
});

const handoffRow = (overrides: Record<string, unknown> = {}) => ({
  payment_id: 'p1',
  payee_upi_id: 'dhruv.test@oksbi',
  payee_name: 'Dhruv Shah',
  amount: '268.05',
  note: 'VROAM ride to NMIMS',
  ...overrides,
});

const qrRow = (overrides: Record<string, unknown> = {}) => ({
  fare_share_id: 'share-1',
  rider_name: 'Asha Rao',
  payee_upi_id: 'dhruv.test@oksbi',
  payee_name: 'Dhruv Shah',
  amount: '268.05',
  note: 'VROAM ride share',
  ...overrides,
});

const paymentRow = (overrides: Record<string, unknown> = {}) => ({
  fare_share_id: 'share-1',
  payment_id: null,
  rider_name: 'Akanksha Iyer',
  rider_photo_url: null,
  amount_paise: 26805,
  status: 'unpaid',
  method: null,
  reported_at: null,
  confirmed_at: null,
  ...overrides,
});

/** The ₹684 distance example: creator 23605, riders 26805 + 17990. */
const settlementRow = (overrides: Record<string, unknown> = {}) => ({
  ride_status: 'awaiting_settlement',
  fare_entered: true,
  fare_paise: 68400,
  creator_share_paise: 23605,
  owed_paise: 44795,
  reported_paise: 26805,
  collected_paise: 17990,
  disputed_paise: 0,
  remaining_paise: 26805,
  can_complete: false,
  payments: [
    paymentRow({
      payment_id: 'p1',
      status: 'payer_reported',
      method: 'upi',
      reported_at: '2026-12-22T10:00:00Z',
    }),
    paymentRow({
      fare_share_id: 'share-2',
      payment_id: 'p2',
      rider_name: 'Mahir Mehta',
      amount_paise: 17990,
      status: 'confirmed',
      method: 'cash',
      reported_at: '2026-12-22T09:00:00Z',
      confirmed_at: '2026-12-22T09:30:00Z',
    }),
  ],
  ...overrides,
});

describe('parseMyPayment', () => {
  it('reads an unpaid share without any UPI ID', () => {
    const payment = parseMyPayment(myPaymentRow());
    expect(payment).toMatchObject({
      amountPaise: 26805,
      owedToCreatorPaise: 44795,
      status: 'unpaid',
      paymentId: null,
      payeeUpiAvailable: true,
    });
    expect(JSON.stringify(payment)).not.toContain('@');
  });

  it('reads a reported payment with dates', () => {
    expect(
      parseMyPayment(
        myPaymentRow({
          payment_id: 'p1',
          status: 'payer_reported',
          method: 'cash',
          reported_at: '2026-12-22T10:00:00Z',
        }),
      ),
    ).toMatchObject({ status: 'payer_reported', method: 'cash', reportedAt: expect.any(Date) });
  });

  it.each([
    ['a share larger than the amount owed', { amount_paise: 50000 }],
    ['owed larger than the fare', { owed_to_creator_paise: 70000 }],
    ['fractional paise', { amount_paise: 268.05 }],
    ['an unknown status', { status: 'paid' }],
    ['an unknown method', { payment_id: 'p1', status: 'payer_reported', method: 'card' }],
    ['a status without a payment row', { status: 'payer_reported' }],
    ['a payment row marked unpaid', { payment_id: 'p1' }],
    ['a bad date', { payment_id: 'p1', status: 'payer_reported', reported_at: 'soon' }],
    ['a missing UPI flag', { payee_upi_available: 'yes' }],
  ])('refuses %s', (_label, overrides) => {
    expect(parseMyPayment(myPaymentRow(overrides))).toBeNull();
  });
});

describe('UPI handoff', () => {
  it('reads the creator’s UPI ID, name, exact amount and note', () => {
    expect(parseUpiHandoff(handoffRow())).toEqual({
      paymentId: 'p1',
      payeeUpiId: 'dhruv.test@oksbi',
      payeeName: 'Dhruv Shah',
      amount: '268.05',
      note: 'VROAM ride to NMIMS',
    });
  });

  it.each([
    ['a malformed payee', { payee_upi_id: 'dhruv@@oksbi' }],
    ['a payee with spaces', { payee_upi_id: 'dhruv shah@oksbi' }],
    ['a payee without a handle', { payee_upi_id: 'dhruv' }],
    ['an amount that is not exact paise', { amount: '268.5' }],
    ['a zero amount', { amount: '0.00' }],
    ['a negative amount', { amount: '-268.05' }],
    ['a missing payment id', { payment_id: null }],
  ])('never accepts %s', (_label, overrides) => {
    expect(parseUpiHandoff(handoffRow(overrides))).toBeNull();
  });
});

describe('payment QR', () => {
  it('reads one rider’s QR row', () => {
    expect(parsePaymentQr(qrRow())).toEqual({
      fareShareId: 'share-1',
      riderName: 'Asha Rao',
      payeeUpiId: 'dhruv.test@oksbi',
      payeeName: 'Dhruv Shah',
      amount: '268.05',
      note: 'VROAM ride share',
    });
  });

  it('builds the standard upi://pay text, encoding every value but the UPI ID’s @', () => {
    expect(
      upiPaymentUrl(parsePaymentQr(qrRow({ payee_name: 'Dhruv & Co', note: 'VROAM ride share' }))!),
    ).toBe(
      'upi://pay?pa=dhruv.test@oksbi&pn=Dhruv%20%26%20Co&am=268.05&cu=INR&tn=VROAM%20ride%20share',
    );
    // A name can't add parameters or hide the payee.
    expect(upiPaymentUrl(parsePaymentQr(qrRow({ payee_name: 'X&pa=evil@ybl' }))!)).toBe(
      'upi://pay?pa=dhruv.test@oksbi&pn=X%26pa%3Devil@ybl&am=268.05&cu=INR&tn=VROAM%20ride%20share',
    );
  });

  it.each([
    ['a malformed payee', { payee_upi_id: 'dhruv@@oksbi' }],
    ['a payee without a handle', { payee_upi_id: 'dhruv' }],
    ['an amount that is not exact paise', { amount: '268.5' }],
    ['a zero amount', { amount: '0.00' }],
    ['a missing rider name', { rider_name: null }],
    ['a missing share id', { fare_share_id: 7 }],
  ])('never turns %s into a QR', (_label, overrides) => {
    expect(parsePaymentQr(qrRow(overrides))).toBeNull();
  });
});

describe('parseSettlement', () => {
  it('reads a dashboard whose totals reconcile with its rows', () => {
    expect(parseSettlement(settlementRow())).toMatchObject({
      owedPaise: 44795,
      collectedPaise: 17990,
      reportedPaise: 26805,
      remainingPaise: 26805,
      canComplete: false,
      payments: [{ status: 'payer_reported' }, { status: 'confirmed' }],
    });
  });

  it('reads a ride with no fare yet and a solo ride', () => {
    expect(
      parseSettlement(
        settlementRow({
          fare_entered: false,
          fare_paise: 0,
          creator_share_paise: 0,
          owed_paise: 0,
          reported_paise: 0,
          collected_paise: 0,
          remaining_paise: 0,
          payments: [],
        }),
      ),
    ).toMatchObject({ fareEntered: false, payments: [] });
  });

  it.each([
    ['owed that misses a rider', { owed_paise: 26805 }],
    ['reported or disputed money counted as collected', { collected_paise: 44795 }],
    ['remaining that ignores a reported payment', { remaining_paise: 0 }],
    ['a reported total that does not match', { reported_paise: 0 }],
    ['a disputed total with nothing disputed', { disputed_paise: 100 }],
    ['creator share and owed that do not add up to the fare', { creator_share_paise: 23600 }],
    ['completion allowed while money is unconfirmed', { can_complete: true }],
    ['a malformed row', { payments: [paymentRow({ amount_paise: -1 })] }],
  ])('refuses %s', (_label, overrides) => {
    expect(parseSettlement(settlementRow(overrides))).toBeNull();
  });
});

describe('status copy', () => {
  it('counts only creator-confirmed payments as confirmed and keeps disputes payable', () => {
    expect(paymentStatusCopy.confirmed.label).toBe('Confirmed by creator');
    expect(paymentStatusCopy.payer_reported.label).toBe('Reported paid');
    expect(needsPayment('disputed')).toBe(true);
    expect(needsPayment('payer_reported')).toBe(false);
    expect(needsPayment('confirmed')).toBe(false);
  });
});
