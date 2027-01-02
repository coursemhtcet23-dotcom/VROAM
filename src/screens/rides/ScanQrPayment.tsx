import { View } from 'react-native';

import { AppText } from '../../components';
import { formatExactRupees } from '../../features/rides/fares';
import { upiCardStyle } from './ManualUpiPayment';

/**
 * "Scan the creator's payment QR" (VROAM-20): the first way to pay by UPI. The creator shows a
 * QR with this rider's exact amount on their own phone (Show payment QR), and
 * the rider scans it with their UPI app's own scanner. A payment the rider starts inside their
 * UPI app is one UPI apps accept, unlike one opened from VROAM. Nothing here touches the
 * payment: the rider still reports it, and only the creator confirms.
 */
export function ScanQrPayment({
  creatorName,
  amountPaise,
  qrPlace,
}: {
  creatorName: string;
  amountPaise: number;
  /** What the payee does first to find their QR. */
  qrPlace: string;
}) {
  const amount = formatExactRupees(amountPaise);
  return (
    <View style={upiCardStyle.card} testID="scan-qr-payment">
      <AppText variant="section" accessibilityRole="header">
        Scan {creatorName}’s payment QR
      </AppText>
      <AppText variant="subtitle" color="secondary">
        Easiest when you’re together. Ask {creatorName} to {qrPlace} and tap “Show payment QR”.
      </AppText>
      <View style={upiCardStyle.steps} testID="scan-qr-steps">
        {[
          'Open your UPI app and tap Scan.',
          `Scan the QR on ${creatorName}’s phone.`,
          `Check that it shows ${creatorName} and ${amount}, then pay.`,
          'Come back here and tap “Report paid”.',
        ].map((step, index) => (
          <AppText key={step} variant="caption" color="secondary">
            {`${index + 1}. ${step}`}
          </AppText>
        ))}
      </View>
    </View>
  );
}
