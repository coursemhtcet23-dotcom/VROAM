import type { Session } from '../../../platform/backend';
import { act, render, screen, userEvent } from '@testing-library/react-native';
import * as SecureStore from 'expo-secure-store';
import { Pressable, Text } from 'react-native';

import {
  AuthContextProvider,
  type AuthContextValue,
  type BeforeSignOutTask,
} from '../../auth/AuthProvider';
import * as device from '../pushDevice';
import {
  PUSH_PROMPT_DISMISSED_KEY,
  PUSH_UNAVAILABLE_MESSAGE,
  PushProvider,
  usePush,
} from '../PushProvider';
import type { PushRepository } from '../pushRepository';

jest.mock('../pushDevice');
jest.mock('expo-secure-store', () => ({
  getItemAsync: jest.fn(),
  setItemAsync: jest.fn(),
}));

const mocked = jest.mocked(device);
const store = jest.mocked(SecureStore);
const TOKEN = 'ExponentPushToken[phone-1]';
const DEVICE_TOKEN = 'fcm-phone-1';
const NOTIFICATION = '10000000-0000-4000-8000-000000000001';
const RIDE = '20000000-0000-4000-8000-000000000001';

const session = { user: { id: 'user-a' } } as unknown as Session;

type Captured = {
  tap?: (data: unknown) => void;
  received?: (data: unknown) => void;
  tokenChange?: (deviceToken: string) => void;
  beforeSignOut?: BeforeSignOutTask;
};

function setUpDevice(options: { permission?: device.PushPermission; launchTap?: unknown } = {}) {
  const captured: Captured = {};
  mocked.isPushSupported.mockReturnValue(true);
  mocked.getPushPermission.mockResolvedValue(options.permission ?? 'granted');
  mocked.requestPushPermission.mockResolvedValue('granted');
  mocked.getDevicePushToken.mockResolvedValue(DEVICE_TOKEN);
  mocked.getExpoPushToken.mockResolvedValue(TOKEN);
  mocked.takeLaunchTap.mockResolvedValue(options.launchTap ?? null);
  mocked.onPushTapped.mockImplementation((listener) => {
    captured.tap = listener;
    return jest.fn();
  });
  mocked.onPushReceived.mockImplementation((listener) => {
    captured.received = listener;
    return jest.fn();
  });
  mocked.onPushTokenChange.mockImplementation((listener) => {
    captured.tokenChange = listener;
    return jest.fn();
  });
  mocked.openDeviceNotificationSettings.mockResolvedValue(undefined);
  store.getItemAsync.mockResolvedValue(null);
  store.setItemAsync.mockResolvedValue(undefined);
  return captured;
}

function fakeRepository(enabled = true): jest.Mocked<PushRepository> {
  return {
    register: jest.fn().mockResolvedValue({ ok: true, data: enabled }),
    setEnabled: jest.fn(async (_token: string, value: boolean) => ({
      ok: true as const,
      data: value,
    })),
    unregister: jest.fn().mockResolvedValue({ ok: true, data: true }),
  };
}

function auth(captured: Captured, signedIn = true): AuthContextValue {
  return {
    state: signedIn ? { status: 'signedIn', session } : { status: 'signedOut' },
    signInWithGoogle: jest.fn(),
    completeSignInFromCallback: jest.fn(),
    signOut: jest.fn(),
    registerBeforeSignOut: (task) => {
      captured.beforeSignOut = task;
      return () => undefined;
    },
  };
}

function Probe() {
  const push = usePush();
  return (
    <>
      <Text testID="permission">{String(push.state.permission)}</Text>
      <Text testID="enabled">{String(push.state.enabled)}</Text>
      <Text testID="error">{push.state.error ?? ''}</Text>
      <Text testID="prompt">{String(push.promptVisible)}</Text>
      <Text testID="tap">
        {push.pendingTap ? `${push.pendingTap.type}:${push.pendingTap.rideId}` : ''}
      </Text>
      <Text testID="inbox">{String(push.inboxVersion)}</Text>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel="On"
        onPress={() => void push.turnOn()}
      />
      <Pressable
        accessibilityRole="button"
        accessibilityLabel="Off"
        onPress={() => void push.turnOff()}
      />
      <Pressable
        accessibilityRole="button"
        accessibilityLabel="Dismiss"
        onPress={push.dismissPrompt}
      />
    </>
  );
}

function renderPush(
  captured: Captured,
  repository: PushRepository | null,
  userId: string | null = 'user-a',
) {
  return render(
    <AuthContextProvider value={auth(captured, userId !== null)}>
      <PushProvider repository={repository} userId={userId}>
        <Probe />
      </PushProvider>
    </AuthContextProvider>,
  );
}

beforeEach(() => jest.clearAllMocks());

describe('PushProvider', () => {
  it('stays off on platforms without push (iOS for now)', async () => {
    setUpDevice();
    mocked.isPushSupported.mockReturnValue(false);
    const repository = fakeRepository();
    await renderPush({}, repository);
    expect(screen.getByTestId('permission')).toHaveTextContent('null');
    expect(repository.register).not.toHaveBeenCalled();
    expect(mocked.onPushTapped).not.toHaveBeenCalled();
  });

  it('registers this phone for the signed-in user when Android allows notifications', async () => {
    const captured = setUpDevice();
    const repository = fakeRepository();
    await renderPush(captured, repository);
    expect(await screen.findByText('true')).toBeOnTheScreen();
    expect(repository.register).toHaveBeenCalledWith(TOKEN);
    expect(mocked.getExpoPushToken).toHaveBeenCalledWith(DEVICE_TOKEN);
    expect(mocked.showNothingWhileOpen).toHaveBeenCalled();
  });

  it('ignores the token report Android sends after every fetch, so it registers once', async () => {
    const captured = setUpDevice();
    // Like a real phone: fetching the FCM token also reports it as a token change.
    mocked.getDevicePushToken.mockImplementation(async () => {
      setTimeout(() => captured.tokenChange?.(DEVICE_TOKEN), 0);
      return DEVICE_TOKEN;
    });
    const repository = fakeRepository();
    await renderPush(captured, repository);
    expect(await screen.findByTestId('enabled')).toHaveTextContent('true');
    await act(async () => new Promise((resolve) => setTimeout(resolve, 20)));
    expect(mocked.getDevicePushToken).toHaveBeenCalledTimes(1);
    expect(repository.register).toHaveBeenCalledTimes(1);
  });

  it('does not ask or register before the user chooses to (no prompt on launch)', async () => {
    const captured = setUpDevice({ permission: 'undetermined' });
    const repository = fakeRepository();
    await renderPush(captured, repository);
    expect(await screen.findByText('undetermined')).toBeOnTheScreen();
    expect(mocked.requestPushPermission).not.toHaveBeenCalled();
    expect(repository.register).not.toHaveBeenCalled();
    expect(screen.getByTestId('prompt')).toHaveTextContent('true');
  });

  it('asks Android and registers when the user turns push on', async () => {
    const user = userEvent.setup();
    const captured = setUpDevice({ permission: 'undetermined' });
    const repository = fakeRepository();
    await renderPush(captured, repository);
    await screen.findByText('undetermined');

    await user.press(screen.getByRole('button', { name: 'On' }));

    expect(mocked.requestPushPermission).toHaveBeenCalledTimes(1);
    expect(await screen.findByTestId('enabled')).toHaveTextContent('true');
    expect(repository.register).toHaveBeenCalledWith(TOKEN);
  });

  it('keeps working when the user declines, without registering', async () => {
    const user = userEvent.setup();
    const captured = setUpDevice({ permission: 'undetermined' });
    mocked.requestPushPermission.mockResolvedValue('blocked');
    const repository = fakeRepository();
    await renderPush(captured, repository);
    await screen.findByText('undetermined');

    await user.press(screen.getByRole('button', { name: 'On' }));

    expect(await screen.findByText('blocked')).toBeOnTheScreen();
    expect(repository.register).not.toHaveBeenCalled();
  });

  it('remembers that the one-time card was answered', async () => {
    const user = userEvent.setup();
    const captured = setUpDevice({ permission: 'undetermined' });
    await renderPush(captured, fakeRepository());
    await screen.findByText('undetermined');
    await user.press(screen.getByRole('button', { name: 'Dismiss' }));
    expect(screen.getByTestId('prompt')).toHaveTextContent('false');
    expect(store.setItemAsync).toHaveBeenCalledWith(PUSH_PROMPT_DISMISSED_KEY, 'true');
  });

  it('turns push off and on for this phone only', async () => {
    const user = userEvent.setup();
    const captured = setUpDevice();
    const repository = fakeRepository();
    await renderPush(captured, repository);
    await screen.findByText('true');

    await user.press(screen.getByRole('button', { name: 'Off' }));
    expect(await screen.findByTestId('enabled')).toHaveTextContent('false');
    expect(repository.setEnabled).toHaveBeenLastCalledWith(TOKEN, false);

    await user.press(screen.getByRole('button', { name: 'On' }));
    expect(await screen.findByTestId('enabled')).toHaveTextContent('true');
    expect(repository.setEnabled).toHaveBeenLastCalledWith(TOKEN, true);
  });

  it('keeps a phone the user switched off switched off after re-registering', async () => {
    const captured = setUpDevice();
    await renderPush(captured, fakeRepository(false));
    expect(await screen.findByTestId('enabled')).toHaveTextContent('false');
  });

  it('explains when push is unavailable (no FCM) and never shows success', async () => {
    const captured = setUpDevice();
    mocked.getDevicePushToken.mockRejectedValue(new Error('no FCM'));
    const repository = fakeRepository();
    await renderPush(captured, repository);
    expect(await screen.findByText(PUSH_UNAVAILABLE_MESSAGE)).toBeOnTheScreen();
    expect(screen.getByTestId('enabled')).toHaveTextContent('null');
    expect(repository.register).not.toHaveBeenCalled();
  });

  it('registers again when FCM changes the token', async () => {
    const captured = setUpDevice();
    const repository = fakeRepository();
    await renderPush(captured, repository);
    await screen.findByText('true');
    mocked.getDevicePushToken.mockResolvedValue('fcm-phone-1-new');
    mocked.getExpoPushToken.mockResolvedValue('ExponentPushToken[phone-1-new]');
    await act(async () => captured.tokenChange?.('fcm-phone-1-new'));
    expect(mocked.getExpoPushToken).toHaveBeenLastCalledWith('fcm-phone-1-new');
    expect(repository.register).toHaveBeenLastCalledWith('ExponentPushToken[phone-1-new]');
  });

  it('removes this phone before sign-out, and registers again if sign-out fails', async () => {
    const captured = setUpDevice();
    const repository = fakeRepository();
    await renderPush(captured, repository);
    await screen.findByText('true');

    let undo: (() => void) | undefined;
    await act(async () => {
      undo = await captured.beforeSignOut?.();
    });
    expect(repository.unregister).toHaveBeenCalledWith(TOKEN);
    expect(repository.register).toHaveBeenCalledTimes(1);

    await act(async () => undo?.());
    expect(repository.register).toHaveBeenCalledTimes(2);
  });

  it('does not block sign-out when removing the phone fails', async () => {
    const captured = setUpDevice();
    const repository = fakeRepository();
    repository.unregister.mockResolvedValue({
      ok: false,
      error: { kind: 'offline', message: 'offline' },
    });
    await renderPush(captured, repository);
    await screen.findByText('true');
    await expect(captured.beforeSignOut?.()).resolves.toBeUndefined();
  });

  it('registers the phone for the new user when someone else signs in', async () => {
    const captured = setUpDevice();
    const repository = fakeRepository();
    const view = await renderPush(captured, repository, 'user-a');
    await screen.findByText('true');
    await view.rerender(
      <AuthContextProvider value={auth(captured)}>
        <PushProvider repository={repository} userId="user-b">
          <Probe />
        </PushProvider>
      </AuthContextProvider>,
    );
    await screen.findByText('true');
    expect(repository.register).toHaveBeenCalledTimes(2);
  });

  it('keeps a tapped push while signed out, from a cold start', async () => {
    const captured = setUpDevice({
      launchTap: { notificationId: NOTIFICATION, type: 'payment_due', rideId: RIDE },
    });
    await renderPush(captured, null, null);
    expect(await screen.findByText(`payment_due:${RIDE}`)).toBeOnTheScreen();
  });

  it('keeps taps from the background or while open, ignoring malformed data', async () => {
    const captured = setUpDevice();
    await renderPush(captured, fakeRepository());
    await screen.findByText('true');
    await act(async () => captured.tap?.({ notificationId: 'nope', type: 'x' }));
    expect(screen.getByTestId('tap')).toHaveTextContent('');
    await act(async () =>
      captured.tap?.({ notificationId: NOTIFICATION, type: 'ride_started', rideId: RIDE }),
    );
    expect(screen.getByTestId('tap')).toHaveTextContent(`ride_started:${RIDE}`);
  });

  it('signals the bell when a push arrives while the app is open', async () => {
    const captured = setUpDevice();
    await renderPush(captured, fakeRepository());
    await screen.findByText('true');
    await act(async () => captured.received?.({}));
    expect(screen.getByTestId('inbox')).toHaveTextContent('1');
  });
});
