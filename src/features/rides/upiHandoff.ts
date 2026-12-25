import * as Clipboard from 'expo-clipboard';
import { Linking } from 'react-native';

import { upiPaymentUrl, type UpiHandoff } from './settlement';

export type UpiOpenResult = 'opened' | 'unavailable';

/**
 * Hands the payment to an external UPI app through the standard `upi://pay` link; the
 * operating system lets the payer pick an app. VROAM learns nothing about the transfer:
 * 'opened' only means an app was launched, never that money moved, so nothing is written
 * here and the payer still reports the payment themselves.
 *
 * `openURL` rejects when no installed app handles `upi://` links. That is an expected
 * outcome (no UPI app on the phone), returned as 'unavailable' for the screen to explain.
 * The URL carries the payee's private UPI ID, so it is never logged.
 */
export async function openUpiApp(handoff: UpiHandoff): Promise<UpiOpenResult> {
  try {
    await Linking.openURL(upiPaymentUrl(handoff));
    return 'opened';
  } catch {
    return 'unavailable';
  }
}

export type { UpiApp } from '../../../modules/upi-apps';
export { listUpiApps, openUpiAppHome } from '../../../modules/upi-apps';

/**
 * Copies the creator's UPI ID when the rider taps the button, marked sensitive so Android
 * hides it in its clipboard preview. Returns false when copying failed; the failure is shown,
 * never logged, because the text is private.
 */
export async function copyUpiId(upiId: string): Promise<boolean> {
  try {
    return await Clipboard.setStringAsync(upiId, { android: { isSensitive: true } });
  } catch {
    return false;
  }
}
