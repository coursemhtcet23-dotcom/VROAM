import { getStateFromPath, NavigationContainer } from '@react-navigation/native';
import type { Session } from '@supabase/supabase-js';
import { render, screen, userEvent } from '@testing-library/react-native';
import type { ReactElement } from 'react';

import { community, fakeCommunitiesRepository } from '../../../jest/communityFixtures';

import {
  AuthContextProvider,
  type AuthContextValue,
  type AuthState,
} from '../../features/auth/AuthProvider';
import type { CommunitiesRepository } from '../../features/communities/communitiesRepository';
import { CommunitiesRepositoryProvider } from '../../features/communities/CommunitiesProvider';
import type { OnboardingSnapshot } from '../../features/onboarding/onboardingRepository';
import { deriveOnboardingStage } from '../../features/onboarding/onboardingStage';
import {
  OnboardingContextProvider,
  type OnboardingContextValue,
  type OnboardingState,
} from '../../features/onboarding/OnboardingProvider';
import { linkingConfig } from '../linkingConfig';
import { RootNavigator } from '../RootNavigator';

const session: Session = {
  access_token: 'test-access-token',
  refresh_token: 'test-refresh-token',
  expires_in: 3600,
  token_type: 'bearer',
  user: {
    id: '00000000-0000-4000-8000-00000000000a',
    aud: 'authenticated',
    app_metadata: {},
    user_metadata: { full_name: 'Test User', avatar_url: 'https://example.invalid/a.png' },
    created_at: '2026-01-01T00:00:00Z',
    email: 'test.user@example.invalid',
  },
};

const ok = { ok: true as const, data: null };

const renderWith = async (
  auth: AuthState,
  onboarding: OnboardingState,
  overrides: Partial<AuthContextValue> = {},
  communities: jest.Mocked<CommunitiesRepository> = fakeCommunitiesRepository(),
) => {
  const authValue: AuthContextValue = {
    state: auth,
    signInWithGoogle: jest.fn().mockResolvedValue({ kind: 'cancelled' }),
    completeSignInFromCallback: jest.fn().mockResolvedValue({ kind: 'completed' }),
    signOut: jest.fn().mockResolvedValue({ ok: true }),
    ...overrides,
  };
  const onboardingValue: OnboardingContextValue = {
    state: onboarding,
    reload: jest.fn().mockResolvedValue(undefined),
    saveProfile: jest.fn().mockResolvedValue(ok),
    saveUpiId: jest.fn().mockResolvedValue(ok),
    completeOnboarding: jest.fn().mockResolvedValue({ ok: true, data: '2026-01-01T00:00:00Z' }),
  };
  const tree: ReactElement = (
    <AuthContextProvider value={authValue}>
      <OnboardingContextProvider value={onboardingValue}>
        <CommunitiesRepositoryProvider repository={communities}>
          <NavigationContainer>
            <RootNavigator />
          </NavigationContainer>
        </CommunitiesRepositoryProvider>
      </OnboardingContextProvider>
    </AuthContextProvider>
  );
  await render(tree);
  return { authValue, onboardingValue, communities };
};

const ready = (snapshot: OnboardingSnapshot): OnboardingState => ({
  status: 'ready',
  snapshot,
  stage: deriveOnboardingStage(snapshot),
});

const completedProfile: OnboardingSnapshot = {
  profile: {
    id: session.user.id,
    displayName: 'Test User',
    profilePhotoUrl: null,
    onboardingCompletedAt: '2026-01-01T00:00:00Z',
  },
  privateDetails: { phone: null, upiId: null },
};

describe('RootNavigator', () => {
  it('shows the brand splash while the session is restored', async () => {
    await renderWith({ status: 'initializing' }, { status: 'idle' });
    expect(await screen.findByTestId('splash-screen')).toBeOnTheScreen();
  });

  it('shows a setup error instead of crashing when Supabase is not configured', async () => {
    await renderWith({ status: 'misconfigured', message: 'Missing env' }, { status: 'idle' });
    expect(await screen.findByText('Missing env')).toBeOnTheScreen();
  });

  it('starts signed-out users on sign-in and never shows signed-in tabs', async () => {
    const user = userEvent.setup();
    const { authValue } = await renderWith({ status: 'signedOut' }, { status: 'idle' });

    expect(await screen.findByTestId('sign-in-screen')).toBeOnTheScreen();
    expect(screen.queryByRole('tab', { name: 'Home' })).not.toBeOnTheScreen();

    await user.press(screen.getByRole('button', { name: 'Continue with Google' }));
    expect(authValue.signInWithGoogle).toHaveBeenCalledTimes(1);
    expect(await screen.findByText(/Sign-in was cancelled/)).toBeOnTheScreen();
  });

  it('routes a failed Google sign-in to the recoverable failure screen', async () => {
    const user = userEvent.setup();
    await renderWith(
      { status: 'signedOut' },
      { status: 'idle' },
      {
        signInWithGoogle: jest.fn().mockResolvedValue({ kind: 'failed', reason: 'offline' }),
      },
    );

    await user.press(await screen.findByRole('button', { name: 'Continue with Google' }));

    expect(await screen.findByTestId('sign-in-failed-screen')).toBeOnTheScreen();
    expect(screen.getByText(/You seem to be offline/)).toBeOnTheScreen();
    expect(screen.getByRole('button', { name: 'Try Google sign-in again' })).toBeOnTheScreen();
  });

  it('shows the expired-session notice on sign-in', async () => {
    await renderWith(
      { status: 'signedOut', notice: 'Your session has expired. Please sign in again.' },
      { status: 'idle' },
    );
    expect(await screen.findByText(/Your session has expired/)).toBeOnTheScreen();
  });

  it('sends a new user to profile setup prefilled from Google', async () => {
    await renderWith(
      { status: 'signedIn', session },
      ready({ profile: null, privateDetails: null }),
    );

    expect(await screen.findByTestId('profile-setup-screen')).toBeOnTheScreen();
    expect(screen.getByLabelText('Full Name').props.value).toBe('Test User');
    expect(screen.getByLabelText('Email from Google').props.value).toBe(
      'test.user@example.invalid',
    );
  });

  it('resumes an interrupted onboarding at the optional UPI step', async () => {
    await renderWith(
      { status: 'signedIn', session },
      ready({
        profile: { ...completedProfile.profile!, onboardingCompletedAt: null },
        privateDetails: null,
      }),
    );
    expect(await screen.findByTestId('payment-setup-screen')).toBeOnTheScreen();
    expect(screen.getByRole('button', { name: 'Skip for now' })).toBeOnTheScreen();
    expect(screen.queryByText(/verified/i)).toBeNull();
  });

  it('blocks invalid profile input before calling the backend', async () => {
    const user = userEvent.setup();
    const { onboardingValue } = await renderWith(
      { status: 'signedIn', session },
      ready({ profile: null, privateDetails: null }),
    );

    await user.type(await screen.findByLabelText('Phone number (optional)'), '12345');
    await user.press(screen.getByRole('button', { name: 'Continue' }));

    expect(await screen.findByText('Enter a 10-digit Indian mobile number.')).toBeOnTheScreen();
    expect(onboardingValue.saveProfile).not.toHaveBeenCalled();
  });

  it('saves a valid profile and moves to the UPI step', async () => {
    const user = userEvent.setup();
    const { onboardingValue } = await renderWith(
      { status: 'signedIn', session },
      ready({ profile: null, privateDetails: null }),
    );

    await user.type(await screen.findByLabelText('Phone number (optional)'), '98765 43210');
    await user.press(screen.getByRole('button', { name: 'Continue' }));

    expect(onboardingValue.saveProfile).toHaveBeenCalledWith({
      displayName: 'Test User',
      profilePhotoUrl: 'https://example.invalid/a.png',
      phone: '+919876543210',
    });
    expect(await screen.findByTestId('payment-setup-screen')).toBeOnTheScreen();
  });

  it('shows a failed profile save and lets the user retry', async () => {
    const user = userEvent.setup();
    const { onboardingValue } = await renderWith(
      { status: 'signedIn', session },
      ready({ profile: null, privateDetails: null }),
    );
    jest.mocked(onboardingValue.saveProfile).mockResolvedValueOnce({
      ok: false,
      error: { kind: 'offline', message: 'You seem to be offline. Check your connection.' },
    });

    await user.press(await screen.findByRole('button', { name: 'Continue' }));

    expect(await screen.findByText(/You seem to be offline/)).toBeOnTheScreen();
    expect(screen.getByTestId('profile-setup-screen')).toBeOnTheScreen();

    await user.press(screen.getByRole('button', { name: 'Continue' }));

    expect(onboardingValue.saveProfile).toHaveBeenCalledTimes(2);
    expect(await screen.findByTestId('payment-setup-screen')).toBeOnTheScreen();
  });

  it('shows a phone conflict on the phone field', async () => {
    const user = userEvent.setup();
    const { onboardingValue } = await renderWith(
      { status: 'signedIn', session },
      ready({ profile: null, privateDetails: null }),
    );
    jest.mocked(onboardingValue.saveProfile).mockResolvedValueOnce({
      ok: false,
      error: { kind: 'phoneTaken', message: 'This phone number is already linked.' },
    });

    await user.type(await screen.findByLabelText('Phone number (optional)'), '9876543210');
    await user.press(screen.getByRole('button', { name: 'Continue' }));

    expect(await screen.findByText('This phone number is already linked.')).toBeOnTheScreen();
    expect(screen.getByTestId('profile-setup-screen')).toBeOnTheScreen();
  });

  it('prefills a returning user’s saved UPI ID when resuming onboarding', async () => {
    await renderWith(
      { status: 'signedIn', session },
      ready({
        profile: { ...completedProfile.profile!, onboardingCompletedAt: null },
        privateDetails: { phone: '+919876543210', upiId: 'saved.name@okaxis' },
      }),
    );

    expect(await screen.findByTestId('payment-setup-screen')).toBeOnTheScreen();
    expect(screen.getByLabelText('UPI ID (optional)').props.value).toBe('saved.name@okaxis');
  });

  it('uses the saved profile name rather than the Google name for an existing user', async () => {
    await renderWith(
      { status: 'signedIn', session },
      ready({
        ...completedProfile,
        profile: { ...completedProfile.profile!, displayName: 'Saved Name' },
      }),
    );

    expect(await screen.findByTestId('home-screen')).toBeOnTheScreen();
    expect(screen.getByText(/Saved$/)).toBeOnTheScreen();
  });

  it('shows the account error with retry when the profile cannot load', async () => {
    const user = userEvent.setup();
    const { onboardingValue } = await renderWith(
      { status: 'signedIn', session },
      { status: 'error', error: { kind: 'offline', message: 'You seem to be offline.' } },
    );

    expect(await screen.findByTestId('account-error-screen')).toBeOnTheScreen();
    await user.press(screen.getByRole('button', { name: 'Try again' }));
    expect(onboardingValue.reload).toHaveBeenCalled();
  });

  it('shows the tab shell after onboarding and navigates between placeholders', async () => {
    const user = userEvent.setup();
    await renderWith({ status: 'signedIn', session }, ready(completedProfile));

    expect(await screen.findByTestId('home-screen')).toBeOnTheScreen();
    expect(screen.getByText(/Test$/)).toBeOnTheScreen();
    expect(screen.queryByRole('tab', { name: 'Chats' })).not.toBeOnTheScreen();

    await user.press(screen.getByRole('tab', { name: 'Profile' }));
    expect(await screen.findByTestId('profile-screen')).toBeOnTheScreen();
    expect(screen.getByText('test.user@example.invalid')).toBeOnTheScreen();

    await user.press(screen.getByRole('button', { name: 'Payment History' }));
    expect(await screen.findByTestId('coming-soon-screen')).toBeOnTheScreen();
    await user.press(screen.getByRole('button', { name: 'Go back' }));
    expect(await screen.findByTestId('profile-screen')).toBeOnTheScreen();
  });

  it('asks for confirmation before signing out', async () => {
    const user = userEvent.setup();
    const { authValue } = await renderWith(
      { status: 'signedIn', session },
      ready(completedProfile),
    );

    await user.press(await screen.findByRole('tab', { name: 'Profile' }));
    await user.press(await screen.findByRole('button', { name: 'Sign out' }));
    expect(authValue.signOut).not.toHaveBeenCalled();

    const buttons = await screen.findAllByRole('button', { name: 'Sign out' });
    await user.press(buttons[buttons.length - 1]!);
    expect(authValue.signOut).toHaveBeenCalledTimes(1);
  });

  describe('communities', () => {
    const interrupted = ready({
      profile: { ...completedProfile.profile!, onboardingCompletedAt: null },
      privateDetails: null,
    });

    it('joins open and requests restricted communities during onboarding', async () => {
      const user = userEvent.setup();
      const repo = fakeCommunitiesRepository({
        listCommunities: jest.fn().mockResolvedValue({
          ok: true,
          data: {
            communities: [
              community({ id: 'c-open', name: 'Western Line' }),
              community({ id: 'c-res', name: 'NMIMS', type: 'college', accessType: 'restricted' }),
            ],
            nextCursor: null,
          },
        }),
        join: jest
          .fn()
          .mockImplementation((id: string) =>
            Promise.resolve({ ok: true, data: id === 'c-res' ? 'pending' : 'active' }),
          ),
      });
      await renderWith({ status: 'signedIn', session }, interrupted, {}, repo);

      await user.press(await screen.findByRole('button', { name: 'Skip for now' }));
      expect(await screen.findByTestId('community-selection-screen')).toBeOnTheScreen();
      expect(screen.getByText('Open · Join instantly')).toBeOnTheScreen();
      expect(screen.getByText('Restricted · Admin approves requests')).toBeOnTheScreen();

      await user.press(await screen.findByRole('checkbox', { name: /^Western Line/ }));
      await user.press(screen.getByRole('checkbox', { name: /^NMIMS/ }));
      expect(screen.getByRole('checkbox', { name: /^NMIMS/ })).toBeChecked();
      await user.press(screen.getByRole('button', { name: 'Continue with selected' }));

      expect(repo.join).toHaveBeenNthCalledWith(1, 'c-open');
      expect(repo.join).toHaveBeenNthCalledWith(2, 'c-res');
      expect(await screen.findByTestId('setup-complete-screen')).toBeOnTheScreen();
    });

    it('lets onboarding continue without joining when nothing is selected', async () => {
      const user = userEvent.setup();
      const repo = fakeCommunitiesRepository();
      await renderWith({ status: 'signedIn', session }, interrupted, {}, repo);

      await user.press(await screen.findByRole('button', { name: 'Skip for now' }));
      expect(await screen.findByText('No communities yet')).toBeOnTheScreen();
      await user.press(screen.getByRole('button', { name: 'Continue with selected' }));

      expect(repo.join).not.toHaveBeenCalled();
      expect(await screen.findByTestId('setup-complete-screen')).toBeOnTheScreen();
    });

    it('shows active communities with member counts and pending requests on Home', async () => {
      const repo = fakeCommunitiesRepository({
        listMyCommunities: jest.fn().mockResolvedValue({
          ok: true,
          data: [
            community({
              id: 'a',
              name: 'Western Line',
              membershipStatus: 'active',
              activeMemberCount: 12400,
            }),
            community({
              id: 'p',
              name: 'NMIMS',
              accessType: 'restricted',
              membershipStatus: 'pending',
            }),
          ],
        }),
      });
      await renderWith({ status: 'signedIn', session }, ready(completedProfile), {}, repo);

      expect(await screen.findByText('12.4K members')).toBeOnTheScreen();
      expect(screen.getByText('Western Line')).toBeOnTheScreen();
      expect(screen.getByText('Pending approval')).toBeOnTheScreen();
    });

    it('offers recovery when Home cannot load communities', async () => {
      const user = userEvent.setup();
      const repo = fakeCommunitiesRepository({
        listMyCommunities: jest
          .fn()
          .mockResolvedValueOnce({
            ok: false,
            error: { kind: 'offline', message: 'You seem to be offline.' },
          })
          .mockResolvedValue({ ok: true, data: [] }),
      });
      await renderWith({ status: 'signedIn', session }, ready(completedProfile), {}, repo);

      expect(await screen.findByText('You seem to be offline.')).toBeOnTheScreen();
      await user.press(screen.getByRole('button', { name: 'Try again' }));
      expect(await screen.findByText('No communities yet')).toBeOnTheScreen();
    });

    it('opens community management from Home and leaves after confirmation', async () => {
      const user = userEvent.setup();
      const repo = fakeCommunitiesRepository({
        listCommunities: jest.fn().mockResolvedValue({
          ok: true,
          data: {
            communities: [
              community({
                id: 'a',
                name: 'Western Line',
                membershipStatus: 'active',
                activeMemberCount: 3,
              }),
            ],
            nextCursor: null,
          },
        }),
      });
      await renderWith({ status: 'signedIn', session }, ready(completedProfile), {}, repo);

      await user.press(await screen.findByRole('button', { name: 'See all communities' }));
      expect(await screen.findByTestId('communities-screen')).toBeOnTheScreen();
      await user.press(await screen.findByRole('button', { name: /^Western Line.*Joined$/ }));
      expect(repo.leave).not.toHaveBeenCalled();

      await user.press(await screen.findByRole('button', { name: 'Leave community' }));
      expect(repo.leave).toHaveBeenCalledWith('a');
      expect(await screen.findByText('You left Western Line.')).toBeOnTheScreen();
      expect(screen.getByRole('checkbox', { name: /^Western Line/ })).not.toBeChecked();
    });

    it('opens community management from Profile', async () => {
      const user = userEvent.setup();
      await renderWith({ status: 'signedIn', session }, ready(completedProfile));

      await user.press(await screen.findByRole('tab', { name: 'Profile' }));
      await user.press(await screen.findByRole('button', { name: 'My Communities' }));
      expect(await screen.findByTestId('communities-screen')).toBeOnTheScreen();
    });
  });
});

describe('deep links', () => {
  it('maps the Supabase OAuth callback with its code to the callback route', () => {
    const state = getStateFromPath('auth/callback?code=abc123', linkingConfig);
    expect(state?.routes[0]?.name).toBe('AuthCallback');
    expect(state?.routes[0]?.params).toEqual({ code: 'abc123' });
  });

  it('maps tab deep links into the signed-in area', () => {
    const state = getStateFromPath('profile', linkingConfig);
    expect(state?.routes[0]?.name).toBe('Main');
    expect(state?.routes[0]?.state?.routes[0]?.name).toBe('Profile');
  });
});
