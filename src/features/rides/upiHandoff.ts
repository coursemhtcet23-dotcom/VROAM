import * as Clipboard from 'expo-clipboard';

export type { UpiApp } from '../../../modules/upi-apps';
export { listUpiApps, openUpiAppHome } from '../../../modules/upi-apps';

/**
 * Copies the creator's UPI ID when the rider taps the button, marked sensitive so Android
 * hides it in its clipboard preview. Returns false when copying failed; the failure is shown,
 * never logged, because the text is private.
 *
 * VROAM no longer opens UPI apps with a `upi://pay` link: some apps, like Google Pay, decline
 * payments opened that way (docs/UPI_VALIDATION.md). Riders pay by scanning the creator's
 * payment QR, or by pasting this UPI ID inside their UPI app.
 */
export async function copyUpiId(upiId: string): Promise<boolean> {
  try {
    return await Clipboard.setStringAsync(upiId, { android: { isSensitive: true } });
  } catch {
    return false;
  }
}
