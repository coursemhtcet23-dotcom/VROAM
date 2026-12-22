import type { AuthChangeEvent, Session, SupabaseClient } from '@supabase/supabase-js';
import { act, fireEvent, render, screen, userEvent } from '@testing-library/react-native';
import { useEffect, useState } from 'react';
import { Pressable, Text } from 'react-native';

import {
  AuthProvider,
  BEFORE_SIGN_OUT_TIMEOUT_MS,
  type BeforeSignOutTask,
  SESSION_EXPIRED_NOTICE,
  SESSION_RESTORE_FAILED_NOTICE,
  SIGN_OUT_FAILED_MESSAGE,
  useAuth,
} from '../AuthProvider';

const session = {
  access_token: 'test-access-token',
  refresh_token: 'test-refresh-token',
  expires_in: 3600,
  token_type: 'bearer',
  user: {
    id: '00000000-0000-4000-8000-00000000000a',
    aud: 'authenticated',
    app_metadata: {},
    user_metadata: {},
    created_at: '2026-01-01T00:00:00Z',
  },
} satisfies Session;

type AuthListener = (event: AuthChangeEvent, session: Session | null) => void;

/** Minimal stand-in for the parts of supabase.auth that AuthProvider uses. */
function createFakeClient(getSession: () => Promise<unknown>) {
  let listener: AuthListener | null = null;
  const auth = {
    getSession: jest.fn(getSession),
    onAuthStateChange: jest.fn((callback: AuthListener) => {
      listener = callback;
      return { data: { subscription: { unsubscribe: jest.fn() } } };
    }),
    startAutoRefresh: jest.fn().mockResolvedValue(undefined),
    stopAutoRefresh: jest.fn().mockResolvedValue(undefined),
    signOut: jest.fn().mockResolvedValue({ error: null }),
  };
  // Test double: only the auth members above are exercised.
  const client = { auth } as unknown as SupabaseClient;
  return {
    client,
    auth,
    emit: (event: AuthChangeEvent, next: Session | null) => listener?.(event, next),
  };
}

function Probe() {
  const { state, signOut } = useAuth();
  const [signOutMessage, setSignOutMessage] = useState('');
  return (
    <>
      <Text testID="status">{state.status}</Text>
      <Text testID="notice">{state.status === 'signedOut' ? (state.notice ?? '') : ''}</Text>
      <Text testID="message">{state.status === 'misconfigured' ? state.message : ''}</Text>
      <Text testID="sign-out-message">{signOutMessage}</Text>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel="Sign out"
        onPress={() =>
          void signOut().then((result) => setSignOutMessage(result.ok ? 'ok' : result.message))
        }
      />
    </>
  );
}

const renderProvider = (getClient: () => SupabaseClient) =>
  render(
    <AuthProvider getClient={getClient}>
      <Probe />
    </AuthProvider>,
  );

describe('AuthProvider', () => {
  it('restores a stored session on launch', async () => {
    const fake = createFakeClient(async () => ({ data: { session }, error: null }));
    await renderProvider(() => fake.client);

    expect(await screen.findByText('signedIn')).toBeOnTheScreen();
  });

  it('starts signed out when no session is stored', async () => {
    const fake = createFakeClient(async () => ({ data: { session: null }, error: null }));
    await renderProvider(() => fake.client);

    expect(await screen.findByText('signedOut')).toBeOnTheScreen();
    expect(screen.getByTestId('notice')).toHaveTextContent('');
  });

  it('explains an expired stored session', async () => {
    const fake = createFakeClient(async () => ({
      data: { session: null },
      error: { name: 'AuthApiError', message: 'Invalid Refresh Token' },
    }));
    await renderProvider(() => fake.client);

    expect(await screen.findByText(SESSION_EXPIRED_NOTICE)).toBeOnTheScreen();
  });

  it('never stays on the splash if restoring throws', async () => {
    const fake = createFakeClient(async () => {
      throw new Error('secure storage unavailable');
    });
    await renderProvider(() => fake.client);

    expect(await screen.findByText(SESSION_RESTORE_FAILED_NOTICE)).toBeOnTheScreen();
    expect(screen.getByTestId('status')).toHaveTextContent('signedOut');
  });

  it('reports missing configuration instead of crashing', async () => {
    await renderProvider(() => {
      throw new Error('Missing EXPO_PUBLIC_SUPABASE_URL');
    });

    expect(screen.getByTestId('status')).toHaveTextContent('misconfigured');
    expect(screen.getByTestId('message')).toHaveTextContent('Missing EXPO_PUBLIC_SUPABASE_URL');
  });

  it('follows Supabase session changes (sign-in, then sign-out clearing the session)', async () => {
    const fake = createFakeClient(async () => ({ data: { session: null }, error: null }));
    await renderProvider(() => fake.client);
    await screen.findByText('signedOut');

    await act(async () => fake.emit('SIGNED_IN', session));
    expect(screen.getByTestId('status')).toHaveTextContent('signedIn');

    await act(async () => fake.emit('SIGNED_OUT', null));
    expect(screen.getByTestId('status')).toHaveTextContent('signedOut');
  });

  it('signs out only the local device session', async () => {
    const user = userEvent.setup();
    const fake = createFakeClient(async () => ({ data: { session }, error: null }));
    await renderProvider(() => fake.client);
    await screen.findByText('signedIn');

    await user.press(screen.getByRole('button', { name: 'Sign out' }));

    expect(fake.auth.signOut).toHaveBeenCalledWith({ scope: 'local' });
    expect(await screen.findByText('ok')).toBeOnTheScreen();
  });

  it('reports a failed sign-out and keeps the user signed in', async () => {
    const user = userEvent.setup();
    const fake = createFakeClient(async () => ({ data: { session }, error: null }));
    fake.auth.signOut.mockRejectedValueOnce(new Error('Network request failed'));
    await renderProvider(() => fake.client);
    await screen.findByText('signedIn');

    await user.press(screen.getByRole('button', { name: 'Sign out' }));

    expect(await screen.findByText(SIGN_OUT_FAILED_MESSAGE)).toBeOnTheScreen();
    expect(screen.getByTestId('status')).toHaveTextContent('signedIn');
  });

  describe('before-sign-out tasks (VROAM-16)', () => {
    function TaskProbe({ task }: { task: BeforeSignOutTask }) {
      const { registerBeforeSignOut } = useAuth();
      useEffect(() => registerBeforeSignOut?.(task), [registerBeforeSignOut, task]);
      return null;
    }

    const renderWithTask = (client: SupabaseClient, task: BeforeSignOutTask) =>
      render(
        <AuthProvider getClient={() => client}>
          <TaskProbe task={task} />
          <Probe />
        </AuthProvider>,
      );

    it('runs them while the session still exists, then signs out', async () => {
      const user = userEvent.setup();
      const fake = createFakeClient(async () => ({ data: { session }, error: null }));
      const order: string[] = [];
      fake.auth.signOut.mockImplementation(async () => {
        order.push('signOut');
        return { error: null };
      });
      const task = jest.fn(async () => {
        order.push('task');
        return undefined;
      });
      await renderWithTask(fake.client, task);
      await screen.findByText('signedIn');

      await user.press(screen.getByRole('button', { name: 'Sign out' }));

      expect(await screen.findByText('ok')).toBeOnTheScreen();
      expect(order).toEqual(['task', 'signOut']);
    });

    it('still signs out when a task fails', async () => {
      const user = userEvent.setup();
      const fake = createFakeClient(async () => ({ data: { session }, error: null }));
      await renderWithTask(fake.client, async () => {
        throw new Error('offline');
      });
      await screen.findByText('signedIn');

      await user.press(screen.getByRole('button', { name: 'Sign out' }));

      expect(await screen.findByText('ok')).toBeOnTheScreen();
      expect(fake.auth.signOut).toHaveBeenCalled();
    });

    it('runs the undo when signing out fails', async () => {
      const user = userEvent.setup();
      const fake = createFakeClient(async () => ({ data: { session }, error: null }));
      fake.auth.signOut.mockResolvedValueOnce({ error: new Error('nope') });
      const undo = jest.fn();
      await renderWithTask(fake.client, async () => undo);
      await screen.findByText('signedIn');

      await user.press(screen.getByRole('button', { name: 'Sign out' }));

      expect(await screen.findByText(SIGN_OUT_FAILED_MESSAGE)).toBeOnTheScreen();
      expect(undo).toHaveBeenCalledTimes(1);
    });

    it('does not wait longer than the timeout for a slow task', async () => {
      jest.useFakeTimers();
      try {
        const fake = createFakeClient(async () => ({ data: { session }, error: null }));
        await renderWithTask(fake.client, () => new Promise(() => undefined));
        await screen.findByText('signedIn');

        fireEvent.press(screen.getByRole('button', { name: 'Sign out' }));
        await act(async () => {
          jest.advanceTimersByTime(BEFORE_SIGN_OUT_TIMEOUT_MS);
        });

        expect(fake.auth.signOut).toHaveBeenCalled();
      } finally {
        jest.useRealTimers();
      }
    });
  });
});
