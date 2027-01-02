import { formatExactRupees } from '../../features/rides/fares';
import { useRidesRepository } from '../../features/rides/RidesProvider';
import { needsPayment, type MyPayment } from '../../features/rides/settlement';
import { useMyPayment } from '../../features/rides/useSettlement';
import type { RootStackScreenProps } from '../../navigation/types';
import { PayShareView, type PayableShare } from './PayShareView';

const toPayable = (payment: MyPayment): PayableShare => {
  const settling = payment.rideStatus === 'awaiting_settlement';
  return {
    amountPaise: payment.amountPaise,
    payeeName: payment.creatorName,
    upiAvailable: payment.payeeUpiAvailable,
    status: payment.status,
    payable: settling && needsPayment(payment.status),
    notPayableMessage: settling
      ? 'There’s nothing to pay right now. Check your payment status for details.'
      : 'This ride is no longer being settled, so payments can’t change.',
    footnote: `Total cab fare ${formatExactRupees(payment.farePaise)} · Amount owed to creator ${formatExactRupees(payment.owedToCreatorPaise)}`,
    qrPlace: 'open Payment status in VROAM',
  };
};

/** Pay the ride's creator your share of a total fare, then report it (Figma 2:62, 2:66). */
export function PayShareScreen({ navigation, route }: RootStackScreenProps<'PayShare'>) {
  const repository = useRidesRepository();
  const { rideId } = route.params;
  const { state, reload } = useMyPayment(rideId);
  return (
    <PayShareView
      state={
        state.status === 'ready' && state.result.ok
          ? {
              status: 'ready',
              result: { ok: true, data: state.result.data ? toPayable(state.result.data) : null },
            }
          : state.status === 'ready' && !state.result.ok
            ? { status: 'ready', result: state.result }
            : { status: 'loading' }
      }
      reload={reload}
      onBack={navigation.goBack}
      onReported={navigation.goBack}
      startUpiPayment={() => repository.startUpiPayment(rideId)}
      reportPayment={(method) => repository.reportPayment(rideId, method)}
    />
  );
}
