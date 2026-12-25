import { requireOptionalNativeModule } from 'expo';

/** An installed app that handles UPI payment links. */
export interface UpiApp {
  packageName: string;
  /** The app's name as the phone shows it, e.g. "Google Pay". */
  label: string;
}

interface UpiAppsNative {
  list(): UpiApp[];
  open(packageName: string): boolean;
}

// Missing on iOS, web, Expo Go and in tests; then no apps are listed and nothing opens.
const native = requireOptionalNativeModule<UpiAppsNative>('UpiApps');

/** The installed UPI apps (Android only), sorted by name. Empty when none or unsupported. */
export function listUpiApps(): UpiApp[] {
  if (!native) return [];
  try {
    return native.list();
  } catch {
    // Listing apps holds no private data; an empty list makes the screen say what to do.
    return [];
  }
}

/** Opens the app's home screen. False when it couldn't be opened. Sends the app nothing. */
export function openUpiAppHome(packageName: string): boolean {
  if (!native) return false;
  try {
    return native.open(packageName);
  } catch {
    return false;
  }
}
