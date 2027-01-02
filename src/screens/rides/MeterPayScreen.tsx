import { formatExactRupees } from '../../features/rides/fares';
import { dueTotal, type MeterDue, type MeterRideState } from '../../features/rides/meter';
import type { RideResult } from '../../features/rides/ridesRepository';
import { useRidesRepository } from '../../features/rides/RidesProvider';
import { needsPayment } from '../../features/rides/settlement';
import { useMeterRide, type LoadState } from '../../features/rides/useSettlement';
import type { RootStackScreenProps } from '../../navigation/types';
import { PayShareView, type PayableShare } from './PayShareView';

/** "Your part ₹60 + ₹30 you received for them". */
export function dueBreakdown(due: MeterDue): string {
  const share = formatExactRupees(due.sharePaise);
  const passedOn = formatExactRupees(due.passedOnPaise);
  const mine = due.direction === 'you_owe';
  if (due.passedOnPaise === 0) return mine ? 'Your part of the ride' : 'Their part of the ride';
  if (due.sharePaise === 0)
    return mine ? 'Money you received from other riders' : 'Money they received from other riders';
  return mine
    ? `Your part ${share} + ${passedOn} you received from other riders`
    : `Their part ${share} + ${passedOn} they received from other riders`;
}

const toPayable = (due: MeterDue): PayableShare => ({
  amountPaise: dueTotal(due),
  payeeName: due.name,
  upiAvailable: due.upiAvailable,
  status: due.status,
  payable: needsPayment(due.status),
  notPayableMessage: 'There’s nothing to pay right now. Go back to the ride for its status.',
  footnote: dueBreakdown(due),
  qrPlace: 'open this ride in VROAM',
});

const findDue = (
  result: RideResult<MeterRideState>,
  dueId: string,
): RideResult<PayableShare | null> => {
  if (!result.ok) return result;
  const due =
    result.data.flow === 'meter'
      ? result.data.dues.find((d) => d.id === dueId && d.direction === 'you_owe')
      : undefined;
  return { ok: true, data: due ? toPayable(due) : null };
};

/**
 * Pay one amount on an auto paid for as people get off, to whoever pays the driver, then
 * report it. If the amount was corrected or moved to someone else meanwhile, this shows
 * nothing to pay and the ride screen has the new one.
 */
export function MeterPayScreen({ navigation, route }: RootStackScreenProps<'MeterPay'>) {
  const repository = useRidesRepository();
  const { rideId, dueId } = route.params;
  const { state, reload } = useMeterRide(rideId);
  const share: LoadState<PayableShare | null> =
    state.status === 'loading' ? state : { status: 'ready', result: findDue(state.result, dueId) };
  return (
    <PayShareView
      state={share}
      reload={reload}
      onBack={navigation.goBack}
      onReported={navigation.goBack}
      startUpiPayment={() => repository.startMeterUpiPayment(dueId)}
      reportPayment={(method) => repository.reportMeterDue(dueId, method)}
    />
  );
}
