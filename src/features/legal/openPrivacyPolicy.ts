import * as WebBrowser from 'expo-web-browser';

import { PRIVACY_POLICY_URL } from '../../config/app';

/**
 * Opens the public privacy policy in an in-app browser. Resolves false when no browser could
 * be opened, so the screen can show the address instead.
 */
export async function openPrivacyPolicy(): Promise<boolean> {
  try {
    await WebBrowser.openBrowserAsync(PRIVACY_POLICY_URL);
    return true;
  } catch {
    return false;
  }
}
