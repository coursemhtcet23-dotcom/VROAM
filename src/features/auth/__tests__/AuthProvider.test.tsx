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
import type { Backend } from '../../../platform/backend';
import { createFakeBackend, testSession } from '../../../platform/testing/fakeBackend';

const session = testSession;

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

const renderProvider = (getBackend: () => Backend) =>
  render(
    <AuthProvider getBackend={getBackend}>
      <Probe />
    </AuthProvider>,
  );

describe('AuthProvider', () => {
  it('restores a stored session on launch', async () => {
    const fake = createFakeBackend({ session });
    await renderProvider(() => fake.backend);

    expect(await screen.findByText('signedIn')).toBeOnTheScreen();
  });

  it('starts signed out when no session is stored', async () => {
    const fake = createFakeBackend();
    await renderProvider(() => fake.backend);

    expect(await screen.findByText('signedOut')).toBeOnTheScreen();
    expect(screen.getByTestId('notice')).toHaveTextContent('');
  });

  it('explains an expired stored session', async () => {
    const fake = createFakeBackend();
    fake.backend.auth.restoreSession.mockResolvedValue({ session: null, expired: true });
    await renderProvider(() => fake.backend);

    expect(await screen.findByText(SESSION_EXPIRED_NOTICE)).toBeOnTheScreen();
  });

  it('never stays on the splash if restoring throws', async () => {
    const fake = createFakeBackend();
    fake.backend.auth.restoreSession.mockRejectedValue(new Error('secure storage unavailable'));
    await renderProvider(() => fake.backend);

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

  it('follows session changes (sign-in, then sign-out clearing the session)', async () => {
    const fake = createFakeBackend();
    await renderProvider(() => fake.backend);
    await screen.findByText('signedOut');

    await act(async () => fake.setSession(session));
    expect(screen.getByTestId('status')).toHaveTextContent('signedIn');

    await act(async () => fake.setSession(null));
    expect(screen.getByTestId('status')).toHaveTextContent('signedOut');
  });

  it('signs out', async () => {
    const user = userEvent.setup();
    const fake = createFakeBackend({ session });
    await renderProvider(() => fake.backend);
    await screen.findByText('signedIn');

    await user.press(screen.getByRole('button', { name: 'Sign out' }));

    expect(fake.backend.auth.signOut).toHaveBeenCalledTimes(1);
    expect(await screen.findByText('ok')).toBeOnTheScreen();
  });

  it('reports a failed sign-out and keeps the user signed in', async () => {
    const user = userEvent.setup();
    const fake = createFakeBackend({ session });
    fake.backend.auth.signOut.mockResolvedValueOnce(false);
    await renderProvider(() => fake.backend);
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

    const renderWithTask = (backend: Backend, task: BeforeSignOutTask) =>
      render(
        <AuthProvider getBackend={() => backend}>
          <TaskProbe task={task} />
          <Probe />
        </AuthProvider>,
      );

    it('runs them while the session still exists, then signs out', async () => {
      const user = userEvent.setup();
      const fake = createFakeBackend({ session });
      const order: string[] = [];
      fake.backend.auth.signOut.mockImplementation(async () => {
        order.push('signOut');
        return true;
      });
      const task = jest.fn(async () => {
        order.push('task');
        return undefined;
      });
      await renderWithTask(fake.backend, task);
      await screen.findByText('signedIn');

      await user.press(screen.getByRole('button', { name: 'Sign out' }));

      expect(await screen.findByText('ok')).toBeOnTheScreen();
      expect(order).toEqual(['task', 'signOut']);
    });

    it('still signs out when a task fails', async () => {
      const user = userEvent.setup();
      const fake = createFakeBackend({ session });
      await renderWithTask(fake.backend, async () => {
        throw new Error('offline');
      });
      await screen.findByText('signedIn');

      await user.press(screen.getByRole('button', { name: 'Sign out' }));

      expect(await screen.findByText('ok')).toBeOnTheScreen();
      expect(fake.backend.auth.signOut).toHaveBeenCalled();
    });

    it('runs the undo when signing out fails', async () => {
      const user = userEvent.setup();
      const fake = createFakeBackend({ session });
      fake.backend.auth.signOut.mockResolvedValueOnce(false);
      const undo = jest.fn();
      await renderWithTask(fake.backend, async () => undo);
      await screen.findByText('signedIn');

      await user.press(screen.getByRole('button', { name: 'Sign out' }));

      expect(await screen.findByText(SIGN_OUT_FAILED_MESSAGE)).toBeOnTheScreen();
      expect(undo).toHaveBeenCalledTimes(1);
    });

    it('does not wait longer than the timeout for a slow task', async () => {
      jest.useFakeTimers();
      try {
        const fake = createFakeBackend({ session });
        await renderWithTask(fake.backend, () => new Promise(() => undefined));
        await screen.findByText('signedIn');

        fireEvent.press(screen.getByRole('button', { name: 'Sign out' }));
        await act(async () => {
          jest.advanceTimersByTime(BEFORE_SIGN_OUT_TIMEOUT_MS);
        });

        expect(fake.backend.auth.signOut).toHaveBeenCalled();
      } finally {
        jest.useRealTimers();
      }
    });
  });
});
