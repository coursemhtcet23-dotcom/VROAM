import Constants from 'expo-constants';
import * as Notifications from 'expo-notifications';
import { AndroidImportance } from 'expo-notifications';
import { Linking, Platform } from 'react-native';

/**
 * Thin wrapper over expo-notifications (VROAM-16), so the rest of the app and its tests use
 * a small typed surface. Android only for now; nothing here runs on iOS or the web.
 */

/** The Android channel every VROAM push uses (must match the Edge Function's channelId). */
export const RIDE_UPDATES_CHANNEL_ID = 'ride-updates';

/** 'blocked' means Android won't show the system prompt again; only device settings can help. */
export type PushPermission = 'granted' | 'undetermined' | 'blocked';

export const isPushSupported = (): boolean => Platform.OS === 'android';

const toPermission = (status: Notifications.NotificationPermissionsStatus): PushPermission => {
  if (status.granted) return 'granted';
  return status.canAskAgain ? 'undetermined' : 'blocked';
};

/** Creates the channel before any token or prompt (Android 13+ shows the prompt then). */
export async function ensureRideUpdatesChannel(): Promise<void> {
  await Notifications.setNotificationChannelAsync(RIDE_UPDATES_CHANNEL_ID, {
    name: 'Ride updates',
    description: 'Join requests, ride changes, fares and payments',
    importance: AndroidImportance.HIGH,
    sound: 'default',
    vibrationPattern: [0, 250, 250, 250],
  });
}

export async function getPushPermission(): Promise<PushPermission> {
  return toPermission(await Notifications.getPermissionsAsync());
}

export async function requestPushPermission(): Promise<PushPermission> {
  await ensureRideUpdatesChannel();
  return toPermission(await Notifications.requestPermissionsAsync());
}

const projectId = (): string | undefined => {
  const eas: unknown = Constants.expoConfig?.extra?.eas;
  if (typeof eas === 'object' && eas !== null && 'projectId' in eas) {
    const id = (eas as { projectId: unknown }).projectId;
    return typeof id === 'string' ? id : undefined;
  }
  return undefined;
};

/**
 * This install's FCM token. Throws without FCM set up (e.g. Expo Go). Android also reports
 * the token through onPushTokenChange after every fetch, even when it hasn't changed.
 */
export async function getDevicePushToken(): Promise<string> {
  await ensureRideUpdatesChannel();
  const token = await Notifications.getDevicePushTokenAsync();
  if (typeof token.data !== 'string') throw new Error('Unexpected push token');
  return token.data;
}

/** The Expo push token for an FCM token, without fetching the FCM token again. */
export async function getExpoPushToken(devicePushToken: string): Promise<string> {
  const id = projectId();
  const token = await Notifications.getExpoPushTokenAsync({
    ...(id ? { projectId: id } : {}),
    devicePushToken: { type: 'android', data: devicePushToken },
  });
  return token.data;
}

/** While the app is open the bell updates instead; no banner, sound or tray entry. */
export function showNothingWhileOpen(): void {
  Notifications.setNotificationHandler({
    handleNotification: async () => ({
      shouldShowBanner: false,
      shouldShowList: false,
      shouldPlaySound: false,
      shouldSetBadge: false,
    }),
  });
}

export type Unsubscribe = () => void;

/** Called with the FCM token when FCM rotates it, and also after every getDevicePushToken. */
export function onPushTokenChange(listener: (devicePushToken: string) => void): Unsubscribe {
  const subscription = Notifications.addPushTokenListener((token) => {
    if (typeof token.data === 'string') listener(token.data);
  });
  return () => subscription.remove();
}

/** Called with the push's data when a push arrives while the app is open. */
export function onPushReceived(listener: (data: unknown) => void): Unsubscribe {
  const subscription = Notifications.addNotificationReceivedListener((notification) =>
    listener(notification.request.content.data),
  );
  return () => subscription.remove();
}

/** Called with the push's data when the user taps it (app open or in the background). */
export function onPushTapped(listener: (data: unknown) => void): Unsubscribe {
  const subscription = Notifications.addNotificationResponseReceivedListener((response) => {
    if (response.actionIdentifier === Notifications.DEFAULT_ACTION_IDENTIFIER) {
      listener(response.notification.request.content.data);
    }
  });
  return () => subscription.remove();
}

/** The tap that launched the app from closed, once; cleared so it isn't opened twice. */
export async function takeLaunchTap(): Promise<unknown> {
  const response = await Notifications.getLastNotificationResponseAsync();
  if (!response || response.actionIdentifier !== Notifications.DEFAULT_ACTION_IDENTIFIER) {
    return null;
  }
  await Notifications.clearLastNotificationResponseAsync();
  return response.notification.request.content.data;
}

export async function openDeviceNotificationSettings(): Promise<void> {
  await Linking.openSettings();
}
