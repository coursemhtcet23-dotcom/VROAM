import { getStateFromPath, NavigationContainer } from '@react-navigation/native';
import type { Session } from '@supabase/supabase-js';
import {
  act,
  fireEvent,
  render,
  screen,
  userEvent,
  waitFor,
  within,
} from '@testing-library/react-native';
import * as WebBrowser from 'expo-web-browser';
import * as Clipboard from 'expo-clipboard';
import { AccessibilityInfo, Animated, Linking, StyleSheet } from 'react-native';
import type { ReactElement } from 'react';

import {
  accountAccess,
  adminAction,
  adminCommunity,
  adminReport,
  adminUser,
  fakeAdminRepository,
  membershipRequest,
  myAccountDeletion,
} from '../../../jest/adminFixtures';
import { community, fakeCommunitiesRepository } from '../../../jest/communityFixtures';
import {
  appNotification,
  distanceFareSplit,
  fakeRidesRepository,
  fareSplit,
  feedRide,
  historyRide,
  lobbyMember,
  myJoinRequest,
  myPayment,
  myRideMembership,
  paymentHistoryItem,
  rideDetail,
  rideRequest,
  paymentQr,
  settlement,
  settlementPayment,
} from '../../../jest/rideFixtures';
import { fakeLocationRepository, riderLocation, searchPlace } from '../../../jest/locationFixtures';
import { fakeChatRepository, openSummary } from '../../../jest/chatFixtures';
import type { ChatRepository } from '../../features/chat/chatRepository';
import { ChatRepositoryProvider } from '../../features/chat/ChatProvider';
import type { MyJoinRequest } from '../../features/rides/joinRequests';
import type { LocationRepository } from '../../features/location/locationRepository';
import { LocationRepositoryProvider } from '../../features/location/LocationProvider';

import type { AdminRepository } from '../../features/admin/adminRepository';
import { AdminRepositoryProvider } from '../../features/admin/AdminProvider';
import {
  AuthContextProvider,
  type AuthContextValue,
  type AuthState,
} from '../../features/auth/AuthProvider';
import type { CommunitiesRepository } from '../../features/communities/communitiesRepository';
import { CommunitiesRepositoryProvider } from '../../features/communities/CommunitiesProvider';
import { formatDayHeading, formatDeparture } from '../../features/rides/departureTime';
import { noFilters } from '../../features/rides/rideFilters';
import type { FeedRide, RidesRepository } from '../../features/rides/ridesRepository';
import { RidesRepositoryProvider } from '../../features/rides/RidesProvider';
import type { OnboardingSnapshot } from '../../features/onboarding/onboardingRepository';
import { deriveOnboardingStage } from '../../features/onboarding/onboardingStage';
import {
  OnboardingContextProvider,
  type OnboardingContextValue,
  type OnboardingState,
} from '../../features/onboarding/OnboardingProvider';
import { PushContextProvider, type PushContextValue } from '../../features/push/PushProvider';
import {
  LIVE_RELOAD_DELAY_MS,
  LiveContextProvider,
  type LiveContextValue,
  type LiveEvent,
} from '../../features/live/LiveProvider';
import { CHAT_BANNER_DELAY_MS } from '../../features/live/LiveBannerHost';
import { linkingConfig } from '../linkingConfig';
import { RootNavigator } from '../RootNavigator';
import { SKELETON_DELAY_MS } from '../../components';
import { listUpiApps, openUpiAppHome } from '../../../modules/upi-apps';

// The native module that lists installed UPI apps and opens one (VROAM-20).
jest.mock('../../../modules/upi-apps', () => ({
  listUpiApps: jest.fn(() => []),
  openUpiAppHome: jest.fn(() => true),
}));

jest.mock('expo-web-browser', () => ({
  openBrowserAsync: jest.fn().mockResolvedValue({ type: 'opened' }),
}));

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

/** A result the test hands back when it chooses, to hold an action in flight. */
const deferredResult = <T,>() => {
  let resolve: (value: T) => void = () => undefined;
  const promise = new Promise<T>((done) => {
    resolve = done;
  });
  return { promise, resolve };
};

const renderWith = async (
  auth: AuthState,
  onboarding: OnboardingState,
  overrides: Partial<AuthContextValue> = {},
  communities: jest.Mocked<CommunitiesRepository> = fakeCommunitiesRepository(),
  rides: jest.Mocked<RidesRepository> = fakeRidesRepository(),
  admin: jest.Mocked<AdminRepository> = fakeAdminRepository(),
  push?: PushContextValue,
  location: LocationRepository | null = null,
  chat: ChatRepository | null = null,
  live?: LiveContextValue,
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
    saveSetupDetails: jest.fn().mockResolvedValue(ok),
    savePhone: jest.fn().mockResolvedValue(ok),
    saveUpiId: jest.fn().mockResolvedValue(ok),
    completeOnboarding: jest.fn().mockResolvedValue({ ok: true, data: '2026-01-01T00:00:00Z' }),
  };
  const tree: ReactElement = (
    <AuthContextProvider value={authValue}>
      <OnboardingContextProvider value={onboardingValue}>
        <CommunitiesRepositoryProvider repository={communities}>
          <RidesRepositoryProvider repository={rides}>
            <AdminRepositoryProvider repository={admin}>
              <LocationRepositoryProvider repository={location}>
                <ChatRepositoryProvider repository={chat}>
                  {push ? (
                    <PushContextProvider value={push}>
                      <NavigationContainer>
                        <RootNavigator />
                      </NavigationContainer>
                    </PushContextProvider>
                  ) : (
                    <NavigationContainer>
                      <RootNavigator />
                    </NavigationContainer>
                  )}
                </ChatRepositoryProvider>
              </LocationRepositoryProvider>
            </AdminRepositoryProvider>
          </RidesRepositoryProvider>
        </CommunitiesRepositoryProvider>
      </OnboardingContextProvider>
    </AuthContextProvider>
  );
  await render(live ? <LiveContextProvider value={live}>{tree}</LiveContextProvider> : tree);
  return { authValue, onboardingValue, communities, rides, admin };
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
  // Example values; both are required since VROAM-25.
  privateDetails: { phone: '+919876543210', upiId: 'test.user@okaxis' },
};

describe('RootNavigator', () => {
  it('shows the brand splash while the session is restored', async () => {
    await renderWith({ status: 'initializing' }, { status: 'idle' });
    expect(await screen.findByTestId('splash-screen')).toBeOnTheScreen();
  });

  it('sizes the splash illustration from the screen width, not the image file (VROAM-20)', async () => {
    await renderWith({ status: 'initializing' }, { status: 'idle' });
    const style = StyleSheet.flatten(screen.getByTestId('splash-illustration').props.style);
    // Without height auto, React Native keeps the file's 1008 px height and widens the image
    // to match the aspect ratio, so only a zoomed-in corner shows.
    expect(style).toMatchObject({ width: '100%', height: 'auto', aspectRatio: 390 / 336 });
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

  it('asks for the phone number and UPI ID on the profile screen, both required, with no UPI step or Skip (VROAM-25)', async () => {
    await renderWith(
      { status: 'signedIn', session },
      ready({ profile: null, privateDetails: null }),
    );
    expect(await screen.findByTestId('profile-setup-screen')).toBeOnTheScreen();
    expect(screen.getByLabelText('Phone number')).toBeOnTheScreen();
    expect(screen.getByTestId('upi-name-input')).toBeOnTheScreen();
    expect(screen.queryByText(/optional/i)).toBeNull();
    expect(screen.queryByRole('button', { name: 'Skip for now' })).toBeNull();
    expect(screen.queryByText(/^(UPI ID )?verified/i)).toBeNull();
    expect(screen.getByText(/This number is not verified/)).toBeOnTheScreen();
  });

  it('shows a message under each missing field and saves nothing', async () => {
    const user = userEvent.setup();
    const { onboardingValue } = await renderWith(
      { status: 'signedIn', session },
      ready({ profile: null, privateDetails: null }),
    );
    await user.press(await screen.findByRole('button', { name: 'Continue' }));
    expect(await screen.findByText('Enter your phone number.')).toBeOnTheScreen();
    expect(screen.getByText('Enter your UPI ID.')).toBeOnTheScreen();
    expect(onboardingValue.saveSetupDetails).not.toHaveBeenCalled();

    // Fixing one still shows the other's message.
    await user.type(screen.getByLabelText('Phone number'), '98765 43210');
    await user.press(screen.getByRole('button', { name: 'Continue' }));
    expect(screen.queryByText('Enter your phone number.')).toBeNull();
    expect(screen.getByText('Enter your UPI ID.')).toBeOnTheScreen();
    expect(onboardingValue.saveSetupDetails).not.toHaveBeenCalled();
  });

  it('resumes a half-finished setup on the profile screen with the saved details filled in', async () => {
    await renderWith(
      { status: 'signedIn', session },
      ready({
        profile: { ...completedProfile.profile!, onboardingCompletedAt: null },
        privateDetails: { phone: '+919876543210', upiId: 'saved.name@okaxis' },
      }),
    );
    expect(await screen.findByTestId('profile-setup-screen')).toBeOnTheScreen();
    expect(screen.getByLabelText('Phone number').props.value).toBe('9876543210');
    expect(screen.getByTestId('upi-name-input').props.value).toBe('saved.name');
    expect(
      screen.getByRole('button', { name: 'UPI handle, part after @: @okaxis' }),
    ).toBeOnTheScreen();
    expect(screen.getByTestId('upi-id-preview')).toHaveTextContent('saved.name@okaxis', {
      exact: false,
    });
  });

  it('resumes an older half-finished setup with only the phone saved, asking for the UPI ID', async () => {
    const user = userEvent.setup();
    const { onboardingValue } = await renderWith(
      { status: 'signedIn', session },
      ready({
        profile: { ...completedProfile.profile!, onboardingCompletedAt: null },
        privateDetails: { phone: '+919876543210', upiId: null },
      }),
    );
    expect(await screen.findByTestId('profile-setup-screen')).toBeOnTheScreen();
    await user.press(screen.getByRole('button', { name: 'Continue' }));
    expect(await screen.findByText('Enter your UPI ID.')).toBeOnTheScreen();
    expect(onboardingValue.saveSetupDetails).not.toHaveBeenCalled();
  });

  it('blocks invalid profile input before calling the backend', async () => {
    const user = userEvent.setup();
    const { onboardingValue } = await renderWith(
      { status: 'signedIn', session },
      ready({ profile: null, privateDetails: null }),
    );

    await user.type(await screen.findByLabelText('Phone number'), '12345');
    await user.paste(screen.getByTestId('upi-name-input'), 'test.name@ybl');
    await user.press(screen.getByRole('button', { name: 'Continue' }));

    expect(await screen.findByText('Enter a 10-digit Indian mobile number.')).toBeOnTheScreen();
    expect(onboardingValue.saveSetupDetails).not.toHaveBeenCalled();
  });

  it('saves the name, phone number and UPI ID together and moves on to communities', async () => {
    const user = userEvent.setup();
    const { onboardingValue } = await renderWith(
      { status: 'signedIn', session },
      ready({ profile: null, privateDetails: null }),
    );

    await user.type(await screen.findByLabelText('Phone number'), '98765 43210');
    await user.paste(screen.getByTestId('upi-name-input'), 'test.name@ybl');
    await user.press(screen.getByRole('button', { name: 'Continue' }));

    expect(onboardingValue.saveSetupDetails).toHaveBeenCalledWith({
      displayName: 'Test User',
      profilePhotoUrl: 'https://example.invalid/a.png',
      phone: '+919876543210',
      upiId: 'test.name@ybl',
    });
    expect(await screen.findByTestId('community-selection-screen')).toBeOnTheScreen();
  });

  it('shows a failed profile save, keeps what was typed and lets the user retry', async () => {
    const user = userEvent.setup();
    const { onboardingValue } = await renderWith(
      { status: 'signedIn', session },
      ready({ profile: null, privateDetails: null }),
    );
    jest.mocked(onboardingValue.saveSetupDetails).mockResolvedValueOnce({
      ok: false,
      error: { kind: 'offline', message: 'You seem to be offline. Check your connection.' },
    });

    await user.type(await screen.findByLabelText('Phone number'), '9876543210');
    await user.paste(screen.getByTestId('upi-name-input'), 'test.name@ybl');
    await user.press(screen.getByRole('button', { name: 'Continue' }));

    expect(await screen.findByText(/You seem to be offline/)).toBeOnTheScreen();
    expect(screen.getByTestId('profile-setup-screen')).toBeOnTheScreen();
    expect(screen.getByLabelText('Phone number').props.value).toBe('9876543210');
    expect(screen.getByTestId('upi-name-input').props.value).toBe('test.name');

    await user.press(screen.getByRole('button', { name: 'Continue' }));

    expect(onboardingValue.saveSetupDetails).toHaveBeenCalledTimes(2);
    expect(await screen.findByTestId('community-selection-screen')).toBeOnTheScreen();
  });

  it('shows a phone conflict on the phone field', async () => {
    const user = userEvent.setup();
    const { onboardingValue } = await renderWith(
      { status: 'signedIn', session },
      ready({ profile: null, privateDetails: null }),
    );
    jest.mocked(onboardingValue.saveSetupDetails).mockResolvedValueOnce({
      ok: false,
      error: { kind: 'phoneTaken', message: 'This phone number is already linked.' },
    });

    await user.type(await screen.findByLabelText('Phone number'), '9876543210');
    await user.paste(screen.getByTestId('upi-name-input'), 'test.name@ybl');
    await user.press(screen.getByRole('button', { name: 'Continue' }));

    expect(await screen.findByText('This phone number is already linked.')).toBeOnTheScreen();
    expect(screen.getByTestId('profile-setup-screen')).toBeOnTheScreen();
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
    expect(await screen.findByTestId('payment-history-empty')).toBeOnTheScreen();
    await user.press(screen.getByRole('button', { name: 'Go back' }));
    expect(await screen.findByTestId('profile-screen')).toBeOnTheScreen();

    // Saved places and settings have no approved scope yet and stay placeholders.
    await user.press(screen.getByRole('button', { name: 'Settings' }));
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

  describe('notifications and history', () => {
    const signedIn = (rides: jest.Mocked<RidesRepository>) =>
      renderWith(
        { status: 'signedIn', session },
        ready(completedProfile),
        {},
        fakeCommunitiesRepository(),
        rides,
      );

    it('shows unread count on the bell, opens a notification’s ride, and marks it read', async () => {
      const user = userEvent.setup();
      // Like the database: reads persist and the next load reflects them.
      let items = [
        appNotification(),
        appNotification({
          id: 'notification-2',
          type: 'ride_started',
          title: 'Ride started',
          message: 'Stale ride.',
          rideId: null,
        }),
      ];
      const readAt = new Date('2026-12-22T10:00:00Z');
      const rides = fakeRidesRepository({
        countUnreadNotifications: jest.fn().mockResolvedValue({ ok: true, data: 2 }),
        listNotifications: jest
          .fn()
          .mockImplementation(async () => ({ ok: true, data: { items, nextCursor: null } })),
        markNotificationRead: jest.fn().mockImplementation(async (id: string) => {
          items = items.map((n) => (n.id === id ? { ...n, readAt } : n));
          return { ok: true, data: readAt };
        }),
      });
      await signedIn(rides);
      await user.press(await screen.findByRole('button', { name: 'Notifications, 2 unread' }));
      expect(await screen.findByTestId('notifications-screen')).toBeOnTheScreen();
      expect(rides.markNotificationRead).not.toHaveBeenCalled();

      await user.press(screen.getByLabelText(/^Unread\. Amount due\. You owe Dhruv Shah ₹268\.05/));
      expect(rides.markNotificationRead).toHaveBeenCalledWith('notification-1');
      expect(await screen.findByTestId('ride-payment-screen')).toBeOnTheScreen();
      expect(rides.getMyPayment).toHaveBeenCalledWith('ride-1');

      await user.press(screen.getByRole('button', { name: 'Go back' }));
      expect(await screen.findByLabelText(/^Amount due\. You owe/)).toBeOnTheScreen();

      // A notification whose ride no longer exists is marked read but opens nothing.
      await user.press(screen.getByLabelText(/^Unread\. Ride started\. Stale ride\./));
      expect(rides.markNotificationRead).toHaveBeenCalledWith('notification-2');
      expect(await screen.findByLabelText(/^Ride started\. Stale ride\./)).toBeOnTheScreen();
      expect(screen.getByTestId('notifications-screen')).toBeOnTheScreen();
    });

    it('marks everything read and loads older notifications', async () => {
      const user = userEvent.setup();
      const cursor = {
        beforeCreatedAt: '2026-12-22T09:55:00.123456+00:00',
        beforeId: 'notification-1',
      };
      const rides = fakeRidesRepository({
        listNotifications: jest.fn().mockImplementation(async (after: typeof cursor | null) =>
          after
            ? {
                ok: true,
                data: {
                  items: [
                    appNotification({
                      id: 'notification-old',
                      title: 'Older one',
                      readAt: new Date(),
                    }),
                  ],
                  nextCursor: null,
                },
              }
            : { ok: true, data: { items: [appNotification()], nextCursor: cursor } },
        ),
        markAllNotificationsRead: jest.fn().mockResolvedValue({ ok: true, data: 1 }),
      });
      await signedIn(rides);
      await user.press(await screen.findByRole('button', { name: 'Notifications' }));
      await user.press(await screen.findByRole('button', { name: 'Load more' }));
      expect(rides.listNotifications).toHaveBeenLastCalledWith(cursor);
      expect(await screen.findByText('Older one')).toBeOnTheScreen();
      expect(screen.queryByRole('button', { name: 'Load more' })).toBeNull();

      await user.press(screen.getByRole('button', { name: 'Mark all as read' }));
      expect(rides.markAllNotificationsRead).toHaveBeenCalledTimes(1);
      expect(await screen.findByLabelText(/^Amount due\./)).toBeOnTheScreen();
      expect(screen.queryByRole('button', { name: 'Mark all as read' })).toBeNull();
    });

    it('shows an empty inbox, and a retry when it fails to load', async () => {
      const user = userEvent.setup();
      const rides = fakeRidesRepository({
        listNotifications: jest
          .fn()
          .mockResolvedValueOnce({
            ok: false,
            error: { kind: 'offline', message: 'You seem to be offline.' },
          })
          .mockResolvedValue({ ok: true, data: { items: [], nextCursor: null } }),
      });
      await signedIn(rides);
      await user.press(await screen.findByRole('button', { name: 'Notifications' }));
      expect(await screen.findByText('Notifications didn’t load')).toBeOnTheScreen();
      await user.press(screen.getByRole('button', { name: 'Try again' }));
      expect(await screen.findByTestId('notifications-empty')).toBeOnTheScreen();
    });

    it('lists active and past rides from the database and opens the right screen', async () => {
      const user = userEvent.setup();
      const rides = fakeRidesRepository({
        listMyRides: jest.fn().mockImplementation(async (scope: 'active' | 'past') => ({
          ok: true,
          data: {
            items:
              scope === 'active'
                ? [
                    historyRide(),
                    historyRide({
                      rideId: 'ride-2',
                      role: 'creator',
                      creatorName: 'Test User',
                      mySharePaise: 23605,
                      paymentStatus: null,
                      owedPaise: 44795,
                      collectedPaise: 17990,
                    }),
                  ]
                : [
                    historyRide({
                      rideId: 'ride-3',
                      status: 'open',
                      seatStatus: 'cancelled',
                      farePaise: null,
                      mySharePaise: null,
                      paymentStatus: null,
                    }),
                  ],
            nextCursor: null,
          },
        })),
      });
      await signedIn(rides);
      await user.press(await screen.findByRole('tab', { name: 'Rides' }));
      expect(await screen.findByTestId('rides-list-active')).toBeOnTheScreen();
      expect(rides.listMyRides).toHaveBeenCalledWith('active', null);
      expect(screen.queryByText('No rides yet')).toBeNull();
      expect(screen.getByText('Your share ₹268.05 · Not paid')).toBeOnTheScreen();
      expect(screen.getByText('Confirmed ₹179.90 of ₹447.95 owed to you')).toBeOnTheScreen();

      await user.press(screen.getByTestId('ride-history-ride-1'));
      expect(await screen.findByTestId('ride-payment-screen')).toBeOnTheScreen();
      await user.press(screen.getByRole('button', { name: 'Go back' }));
      await user.press(await screen.findByTestId('ride-history-ride-2'));
      expect(await screen.findByTestId('settlement-screen')).toBeOnTheScreen();
      await user.press(screen.getByRole('button', { name: 'Go back' }));

      await user.press(await screen.findByRole('radio', { name: 'Past' }));
      expect(await screen.findByTestId('rides-list-past')).toBeOnTheScreen();
      expect(rides.listMyRides).toHaveBeenCalledWith('past', null);
      expect(screen.getByText('You left')).toBeOnTheScreen();
      await user.press(screen.getByTestId('ride-history-ride-3'));
      expect(await screen.findByTestId('join-request-screen')).toBeOnTheScreen();
    });

    it('shows empty states for each ride list', async () => {
      const user = userEvent.setup();
      await signedIn(fakeRidesRepository());
      await user.press(await screen.findByRole('tab', { name: 'Rides' }));
      expect(await screen.findByTestId('rides-empty-active')).toBeOnTheScreen();
      await user.press(screen.getByRole('radio', { name: 'Past' }));
      expect(await screen.findByTestId('rides-empty-past')).toBeOnTheScreen();
    });

    it('lists payment history from Profile and opens each side of a payment', async () => {
      const user = userEvent.setup();
      const rides = fakeRidesRepository({
        countCompletedRides: jest.fn().mockResolvedValue({ ok: true, data: 3 }),
        listPaymentHistory: jest.fn().mockResolvedValue({
          ok: true,
          data: {
            items: [
              paymentHistoryItem({ status: 'payer_reported', method: 'upi' }),
              paymentHistoryItem({
                fareShareId: 'share-9',
                rideId: 'ride-9',
                direction: 'owed_to_you',
                counterpartyName: 'Mahir Mehta',
                amountPaise: 17990,
                status: 'confirmed',
                method: 'cash',
              }),
            ],
            nextCursor: null,
          },
        }),
      });
      await signedIn(rides);
      await user.press(await screen.findByRole('tab', { name: 'Profile' }));
      expect(await screen.findByText('3 completed rides')).toBeOnTheScreen();
      await user.press(screen.getByRole('button', { name: 'Payment History' }));
      expect(await screen.findByTestId('payment-history-list')).toBeOnTheScreen();
      expect(
        screen.getByLabelText(/^You owe Dhruv Shah ₹268\.05, Reported paid\./),
      ).toBeOnTheScreen();
      expect(
        screen.getByLabelText(/^Mahir Mehta owes you ₹179\.90, Confirmed by creator\./),
      ).toBeOnTheScreen();

      await user.press(screen.getByTestId('payment-history-share-1'));
      expect(await screen.findByTestId('ride-payment-screen')).toBeOnTheScreen();
      await user.press(screen.getByRole('button', { name: 'Go back' }));
      await user.press(await screen.findByTestId('payment-history-share-9'));
      expect(await screen.findByTestId('payment-review-screen')).toBeOnTheScreen();
      expect(rides.getSettlement).toHaveBeenCalledWith('ride-9');
    });

    it('opens the Rides tab from Profile “My Rides”', async () => {
      const user = userEvent.setup();
      await signedIn(fakeRidesRepository());
      await user.press(await screen.findByRole('tab', { name: 'Profile' }));
      await user.press(await screen.findByRole('button', { name: 'My Rides' }));
      expect(await screen.findByTestId('rides-screen')).toBeOnTheScreen();
    });
  });

  describe('communities', () => {
    // Details saved on the profile screen, setup not finished: it resumes there, filled in.
    const interrupted = ready({
      profile: { ...completedProfile.profile!, onboardingCompletedAt: null },
      privateDetails: completedProfile.privateDetails,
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

      await user.press(await screen.findByRole('button', { name: 'Continue' }));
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

      await user.press(await screen.findByRole('button', { name: 'Continue' }));
      expect(await screen.findByText('No communities yet')).toBeOnTheScreen();
      await user.press(screen.getByRole('button', { name: 'Continue with selected' }));

      expect(repo.join).not.toHaveBeenCalled();
      expect(await screen.findByTestId('setup-complete-screen')).toBeOnTheScreen();
    });

    it('shows the setup-complete illustration at its design size (VROAM-20)', async () => {
      const user = userEvent.setup();
      await renderWith({ status: 'signedIn', session }, interrupted);
      await user.press(await screen.findByRole('button', { name: 'Continue' }));
      await user.press(await screen.findByRole('button', { name: 'Continue with selected' }));
      const image = await screen.findByTestId('setup-complete-illustration');
      expect(StyleSheet.flatten(image.props.style)).toMatchObject({
        width: 230,
        maxWidth: '100%',
        height: 'auto',
        aspectRatio: 230 / 126,
      });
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

  describe('create ride', () => {
    const memberships = fakeCommunitiesRepository({
      listMyCommunities: jest.fn().mockResolvedValue({
        ok: true,
        data: [
          community({ id: 'a', name: 'Alpha', membershipStatus: 'active', activeMemberCount: 3 }),
          community({ id: 'b', name: 'Beta', membershipStatus: 'active', activeMemberCount: 2 }),
          community({
            id: 'p',
            name: 'Pending Group',
            accessType: 'restricted',
            membershipStatus: 'pending',
          }),
        ],
      }),
    });

    const postedRide = (departure: Date) => ({
      ok: true as const,
      data: {
        id: '3f2a9c10-0000-4000-8000-000000000000',
        origin: 'Borivali West',
        destination: 'NMIMS',
        departure,
        seatsLimit: 2,
        rideType: 'auto' as const,
        splitMethod: 'equal' as const,
        meetingPoint: 'Gate 1',
        notes: null,
        status: 'open' as const,
        filledSeats: 1,
        audienceNames: ['Alpha', 'Beta'],
      },
    });

    type User = ReturnType<typeof userEvent.setup>;

    /** Opens a place field, picks a suggestion in the picker and confirms it (VROAM-23). */
    const pickPlace = async (user: User, field: RegExp, suggestion: string) => {
      await user.press(await screen.findByLabelText(field));
      expect(await screen.findByTestId('location-picker-screen')).toBeOnTheScreen();
      fireEvent(screen.getByTestId('location-search'), 'focus');
      await user.press(await screen.findByTestId(`suggestion-${suggestion}`));
      await user.press(screen.getByTestId('confirm-location'));
      expect(await screen.findByTestId('create-ride-details-screen')).toBeOnTheScreen();
    };

    /** Home → audience (Alpha, Beta) → filled details (places from the map) → review. */
    const fillToReview = async (user: User) => {
      await user.press(await screen.findByRole('button', { name: 'Create Ride' }));
      await user.press(await screen.findByRole('checkbox', { name: 'Alpha' }));
      await user.press(screen.getByRole('checkbox', { name: 'Beta' }));
      await user.press(screen.getByRole('button', { name: 'Next: Ride details' }));
      await pickPlace(user, /^From:/, 'popular:VJTI Campus');
      await pickPlace(user, /^To:/, 'popular:Andheri West');
      await user.press(screen.getByTestId('departure-field'));
      await user.press(await screen.findByRole('button', { name: 'Done' }));
      await user.press(screen.getByRole('radio', { name: '2' }));
      await user.press(screen.getByRole('radio', { name: 'Auto' }));
      await user.type(screen.getByLabelText('Meet Point / Landmark (optional)'), 'Gate 1');
      await user.press(screen.getByRole('button', { name: 'Next: Review & post' }));
      expect(await screen.findByTestId('create-ride-review-screen')).toBeOnTheScreen();
    };

    it('asks an existing user without a UPI ID for both details before creating a ride (VROAM-25)', async () => {
      const user = userEvent.setup();
      const rides = fakeRidesRepository();
      const { onboardingValue } = await renderWith(
        { status: 'signedIn', session },
        ready({ ...completedProfile, privateDetails: { phone: '+919876543210', upiId: null } }),
        {},
        memberships,
        rides,
        undefined,
        undefined,
        fakeLocationRepository(),
      );

      await user.press(await screen.findByRole('button', { name: 'Create Ride' }));
      expect(await screen.findByTestId('create-ride-contact-needed')).toBeOnTheScreen();
      expect(screen.queryByText('Who should see this ride?')).toBeNull();
      await user.press(screen.getByRole('button', { name: 'Add phone number and UPI ID' }));
      expect(await screen.findByTestId('contact-details-screen')).toBeOnTheScreen();
      // The saved phone number is filled in; only the UPI ID is missing.
      expect(screen.getByLabelText('Phone number').props.value).toBe('9876543210');

      await user.press(screen.getByRole('button', { name: 'Save and continue' }));
      expect(await screen.findByText('Enter your UPI ID.')).toBeOnTheScreen();
      expect(onboardingValue.saveSetupDetails).not.toHaveBeenCalled();

      await user.paste(screen.getByTestId('upi-name-input'), 'test.name@ybl');
      await user.press(screen.getByRole('button', { name: 'Save and continue' }));
      expect(onboardingValue.saveSetupDetails).toHaveBeenCalledWith({
        displayName: 'Test User',
        profilePhotoUrl: null,
        phone: '+919876543210',
        upiId: 'test.name@ybl',
      });
      expect(await screen.findByTestId('create-ride-contact-needed')).toBeOnTheScreen();
      expect(rides.createRide).not.toHaveBeenCalled();
    });

    it('creates a ride through audience, details and review, then shows the saved ride', async () => {
      const user = userEvent.setup();
      const rides = fakeRidesRepository({
        getMyRide: jest
          .fn()
          .mockImplementation(() => Promise.resolve(postedRide(new Date(Date.now() + 3_600_000)))),
      });
      await renderWith(
        { status: 'signedIn', session },
        ready(completedProfile),
        {},
        memberships,
        rides,
        undefined,
        undefined,
        fakeLocationRepository(),
      );

      await user.press(await screen.findByRole('button', { name: 'Create Ride' }));
      expect(await screen.findByText('Who should see this ride?')).toBeOnTheScreen();
      expect(screen.queryByRole('checkbox', { name: 'Pending Group' })).toBeNull();
      await user.press(screen.getByRole('button', { name: 'Next: Ride details' }));
      expect(await screen.findByText('Choose at least one community.')).toBeOnTheScreen();
      await user.press(screen.getByRole('button', { name: 'Go back' }));
      await user.press(await screen.findByRole('tab', { name: 'Home' }));

      await fillToReview(user);
      expect(screen.getByLabelText('Route: VJTI Campus → Andheri West')).toBeOnTheScreen();
      expect(screen.getByLabelText('Meeting point: Gate 1')).toBeOnTheScreen();
      expect(screen.getByLabelText('Capacity: 2 total · 1 filled · 1 left')).toBeOnTheScreen();
      expect(screen.getByLabelText('Fare split: Equal split · Auto')).toBeOnTheScreen();
      expect(
        screen.getByLabelText(/^Visible to 2 communities\. Members of Alpha and Beta only\./),
      ).toBeOnTheScreen();

      await user.press(screen.getByRole('button', { name: 'Post ride' }));
      expect(rides.createRide).toHaveBeenCalledTimes(1);
      const input = rides.createRide.mock.calls[0]![0];
      expect(input.draft).toMatchObject({
        communityIds: ['a', 'b'],
        origin: 'VJTI Campus',
        originPoint: { lat: 19.022978, lng: 72.856978 },
        destination: 'Andheri West',
        destinationPoint: { lat: 19.119674, lng: 72.846351 },
        seats: 2,
        rideType: 'auto',
        splitMethod: 'equal',
        meetingPoint: 'Gate 1',
      });
      expect(input.draft.departure!.getTime()).toBeGreaterThan(Date.now());

      expect(await screen.findByTestId('ride-posted-screen')).toBeOnTheScreen();
      expect(rides.getMyRide).toHaveBeenCalledWith('ride-1');
      expect(await screen.findByText('Ride #R3F2A9C')).toBeOnTheScreen();
      expect(screen.getByLabelText('Capacity: 1 of 2 filled · 1 left')).toBeOnTheScreen();
      expect(
        screen.getByLabelText('Who can see this ride. Members of Alpha and Beta.'),
      ).toBeOnTheScreen();

      await user.press(screen.getByRole('button', { name: 'Back to rides' }));
      expect(await screen.findByTestId('rides-screen')).toBeOnTheScreen();
    });

    it('needs both places on the map: says which is missing, keeps the form, and posts the confirmed pins (VROAM-23)', async () => {
      const user = userEvent.setup();
      const location = fakeLocationRepository({
        search: jest.fn(async () => ({
          ok: true as const,
          data: [searchPlace('Dadar Station', 19.0176, 72.8562)],
        })),
      });
      const rides = fakeRidesRepository({
        getMyRide: jest
          .fn()
          .mockImplementation(() => Promise.resolve(postedRide(new Date(Date.now() + 3_600_000)))),
      });
      await renderWith(
        { status: 'signedIn', session },
        ready(completedProfile),
        {},
        memberships,
        rides,
        undefined,
        undefined,
        location,
      );
      await user.press(await screen.findByRole('button', { name: 'Create Ride' }));
      await user.press(await screen.findByRole('checkbox', { name: 'Alpha' }));
      await user.press(screen.getByRole('button', { name: 'Next: Ride details' }));

      // From and To are fields that open the map; there is nothing to type into.
      expect(await screen.findByLabelText('From: not chosen')).toBeOnTheScreen();
      expect(screen.getByLabelText('To: not chosen')).toBeOnTheScreen();
      await user.press(screen.getByTestId('departure-field'));
      await user.press(await screen.findByRole('button', { name: 'Done' }));
      await user.type(screen.getByLabelText('Meet Point / Landmark (optional)'), 'Gate 1');

      // Both missing, then one missing: each is named, and the rest of the form stays.
      await user.press(screen.getByRole('button', { name: 'Next: Review & post' }));
      expect(screen.getByText('Choose where the ride starts on the map.')).toBeOnTheScreen();
      expect(screen.getByText('Choose where the ride ends on the map.')).toBeOnTheScreen();
      await pickPlace(user, /^From:/, 'popular:VJTI Campus');
      expect(screen.getByLabelText('From: VJTI Campus, exact location set')).toBeOnTheScreen();
      await user.press(screen.getByRole('button', { name: 'Next: Review & post' }));
      expect(screen.queryByText('Choose where the ride starts on the map.')).toBeNull();
      expect(screen.getByText('Choose where the ride ends on the map.')).toBeOnTheScreen();
      expect(screen.getByLabelText('Meet Point / Landmark (optional)').props.value).toBe('Gate 1');
      expect(screen.queryByTestId('create-ride-review-screen')).toBeNull();

      // To from a popular place, then changed to a search result (which asks to check the pin).
      await pickPlace(user, /^To:/, 'popular:Andheri West');
      await user.press(screen.getByLabelText('To: Andheri West, exact location set'));
      expect(await screen.findByTestId('location-picker-screen')).toBeOnTheScreen();
      expect(screen.getByTestId('confirm-location')).toBeEnabled();
      fireEvent(screen.getByTestId('location-search'), 'focus');
      await user.type(screen.getByTestId('location-search'), 'Dadar');
      await user.press(await screen.findByTestId('suggestion-search:Dadar Station'));
      expect(screen.getByTestId('check-pin')).toHaveTextContent(
        /Check the pin is on the exact spot/,
      );
      await user.press(screen.getByTestId('confirm-location'));
      expect(
        await screen.findByLabelText('To: Dadar Station, exact location set'),
      ).toBeOnTheScreen();

      await user.press(screen.getByRole('button', { name: 'Next: Review & post' }));
      expect(await screen.findByTestId('review-map')).toBeOnTheScreen();
      expect(screen.getByText('Start: VJTI Campus')).toBeOnTheScreen();
      expect(screen.getByText('End: Dadar Station')).toBeOnTheScreen();

      await user.press(screen.getByRole('button', { name: 'Post ride' }));
      expect(rides.createRide.mock.calls[0]![0].draft).toMatchObject({
        origin: 'VJTI Campus',
        originPoint: { lat: 19.022978, lng: 72.856978 },
        destination: 'Dadar Station',
        destinationPoint: { lat: 19.0176, lng: 72.8562 },
        meetingPoint: 'Gate 1',
      });
    });

    it('attaches missing details to their fields', async () => {
      const user = userEvent.setup();
      await renderWith({ status: 'signedIn', session }, ready(completedProfile), {}, memberships);

      await user.press(await screen.findByRole('button', { name: 'Create Ride' }));
      await user.press(await screen.findByRole('checkbox', { name: 'Alpha' }));
      await user.press(screen.getByRole('button', { name: 'Next: Ride details' }));
      await user.press(await screen.findByRole('button', { name: 'Next: Review & post' }));

      expect(screen.getByText('Choose where the ride starts on the map.')).toBeOnTheScreen();
      expect(screen.getByText('Choose where the ride ends on the map.')).toBeOnTheScreen();
      expect(screen.getByText('Choose a departure date and time.')).toBeOnTheScreen();
      expect(screen.getByRole('radio', { name: 'Distance Based' })).toBeDisabled();
      expect(screen.getByText(/Women-only matching is not in the MVP/)).toBeOnTheScreen();
      expect(screen.queryByTestId('create-ride-review-screen')).toBeNull();
    });

    it('keeps the same request key when a failed post is retried', async () => {
      const user = userEvent.setup();
      const rides = fakeRidesRepository({
        createRide: jest
          .fn()
          .mockResolvedValueOnce({
            ok: false,
            error: { kind: 'offline', message: 'You seem to be offline.' },
          })
          .mockResolvedValue({ ok: true, data: 'ride-1' }),
        getMyRide: jest
          .fn()
          .mockImplementation(() => Promise.resolve(postedRide(new Date(Date.now() + 3_600_000)))),
      });
      await renderWith(
        { status: 'signedIn', session },
        ready(completedProfile),
        {},
        memberships,
        rides,
        undefined,
        undefined,
        fakeLocationRepository(),
      );

      await fillToReview(user);
      await user.press(screen.getByRole('button', { name: 'Post ride' }));
      expect(await screen.findByText('You seem to be offline.')).toBeOnTheScreen();
      expect(screen.queryByTestId('ride-posted-screen')).toBeNull();

      await user.press(screen.getByRole('button', { name: 'Post ride' }));
      expect(await screen.findByTestId('ride-posted-screen')).toBeOnTheScreen();
      const keys = rides.createRide.mock.calls.map(([input]) => input.requestKey);
      expect(keys).toHaveLength(2);
      expect(keys[0]).toBe(keys[1]);
    });

    it('sends one request when Post ride is pressed repeatedly', async () => {
      const user = userEvent.setup();
      let finish: (value: { ok: true; data: string }) => void = () => undefined;
      const rides = fakeRidesRepository({
        createRide: jest.fn().mockReturnValue(new Promise((resolve) => (finish = resolve))),
      });
      await renderWith(
        { status: 'signedIn', session },
        ready(completedProfile),
        {},
        memberships,
        rides,
        undefined,
        undefined,
        fakeLocationRepository(),
      );

      await fillToReview(user);
      const postButton = screen.getByRole('button', { name: 'Post ride' });
      await user.press(postButton);
      await user.press(postButton);
      expect(rides.createRide).toHaveBeenCalledTimes(1);
      finish({ ok: true, data: 'ride-1' });
      expect(await screen.findByTestId('ride-posted-screen')).toBeOnTheScreen();
    });

    it('asks the user to join a community when they have no active memberships', async () => {
      const user = userEvent.setup();
      await renderWith({ status: 'signedIn', session }, ready(completedProfile));

      await user.press(await screen.findByRole('button', { name: 'Create Ride' }));
      expect(await screen.findByText('Join a community first')).toBeOnTheScreen();
      expect(screen.getByRole('button', { name: 'Next: Ride details' })).toBeDisabled();
      await user.press(screen.getByRole('button', { name: 'Find communities' }));
      expect(await screen.findByTestId('communities-screen')).toBeOnTheScreen();
    });
  });

  describe('ride discovery', () => {
    const memberships = fakeCommunitiesRepository({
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
    const page = (rides: FeedRide[]) => ({ ok: true as const, data: { rides, nextCursor: null } });

    const openFeed = async (
      rides: jest.Mocked<RidesRepository>,
      location: LocationRepository | null = null,
      snapshot: OnboardingSnapshot = completedProfile,
    ) => {
      const user = userEvent.setup();
      await renderWith(
        { status: 'signedIn', session },
        ready(snapshot),
        {},
        memberships,
        rides,
        undefined,
        undefined,
        location,
      );
      await user.press(await screen.findByRole('button', { name: 'Western Line, 12.4K members' }));
      expect(await screen.findByTestId('community-rides-screen')).toBeOnTheScreen();
      return user;
    };

    it('opens an active community’s feed from Home with public ride details', async () => {
      const ride = feedRide({ audienceNames: ['Western Line'] });
      const rides = fakeRidesRepository({
        listCommunityRides: jest.fn().mockResolvedValue(page([ride])),
      });
      await openFeed(rides);

      expect(
        await screen.findByRole('button', {
          name: `Ride from Borivali West to NMIMS, ${formatDeparture(ride.departure)}, 1 of 4 filled · 3 left, Equal split · Cab · Western Line, hosted by Dhruv Shah`,
        }),
      ).toBeOnTheScreen();
      expect(screen.getByText(formatDayHeading(ride.departure))).toBeOnTheScreen();
      expect(screen.getByText('12.4K members')).toBeOnTheScreen();
      expect(rides.listCommunityRides).toHaveBeenCalledWith('a', noFilters, null);
    });

    it('does not open a feed for a pending community', async () => {
      await renderWith({ status: 'signedIn', session }, ready(completedProfile), {}, memberships);
      expect(await screen.findByText('Pending approval')).toBeOnTheScreen();
      expect(screen.queryByRole('button', { name: 'NMIMS, Pending approval' })).toBeNull();
    });

    it('shows the empty feed with a Create Ride action', async () => {
      const user = await openFeed(fakeRidesRepository());
      expect(await screen.findByText('No rides yet')).toBeOnTheScreen();
      await user.press(screen.getByRole('button', { name: 'Create Ride' }));
      expect(await screen.findByText('Step 1 of 3 · Audience')).toBeOnTheScreen();
    });

    it('shows the no-results state for a search and clears it', async () => {
      const rides = fakeRidesRepository();
      const user = await openFeed(rides);
      await screen.findByText('No rides yet');

      await user.type(screen.getByLabelText('Search rides in Western Line'), 'Powai');
      expect(await screen.findByText('No rides found')).toBeOnTheScreen();
      expect(rides.listCommunityRides).toHaveBeenLastCalledWith(
        'a',
        { ...noFilters, search: 'Powai' },
        null,
      );
      expect(screen.getByText('0 matching rides')).toBeOnTheScreen();
      expect(screen.getByText('Contains “Powai”')).toBeOnTheScreen();

      await user.press(screen.getByRole('button', { name: 'Clear filters' }));
      expect(await screen.findByText('No rides yet')).toBeOnTheScreen();
      expect(rides.listCommunityRides).toHaveBeenLastCalledWith('a', noFilters, null);
    });

    it('sends the chosen departure day, ride type and seats', async () => {
      const rides = fakeRidesRepository();
      const user = await openFeed(rides);
      await screen.findByText('No rides yet');

      await user.press(screen.getByRole('button', { name: 'Filters' }));
      await user.press(screen.getByRole('radio', { name: 'Tomorrow' }));
      await user.press(screen.getByRole('radio', { name: 'Auto' }));
      await user.press(screen.getByRole('radio', { name: '2+ seats' }));

      expect(await screen.findByText('No rides found')).toBeOnTheScreen();
      expect(rides.listCommunityRides).toHaveBeenLastCalledWith(
        'a',
        { search: '', day: 'tomorrow', rideType: 'auto', minSeats: 2 },
        null,
      );
    });

    it('offers a retry when the feed fails to load', async () => {
      const rides = fakeRidesRepository({
        listCommunityRides: jest
          .fn()
          .mockResolvedValueOnce({ ok: false, error: { kind: 'offline', message: 'Offline.' } })
          .mockResolvedValue(page([feedRide()])),
      });
      const user = await openFeed(rides);

      expect(await screen.findByText('Rides didn’t load')).toBeOnTheScreen();
      await user.press(screen.getByRole('button', { name: 'Try again' }));
      expect(await screen.findByText('Dhruv Shah')).toBeOnTheScreen();
    });

    it('explains when the user is no longer an active member', async () => {
      const rides = fakeRidesRepository({
        listCommunityRides: jest.fn().mockResolvedValue({
          ok: false,
          error: { kind: 'notMember', message: 'You’re not an active member of this community.' },
        }),
      });
      await openFeed(rides);
      expect(await screen.findByText('Rides aren’t available')).toBeOnTheScreen();
    });

    it.each([
      ['full', 'Full', 'Every seat on this ride is taken.'],
      ['cancelled', 'Cancelled', 'The host cancelled this ride.'],
      // locked = every seat taken before start (Task 07).
      ['locked', 'Full', 'Every seat on this ride is taken.'],
      ['departed', 'Departed', 'This ride has already left.'],
    ] as const)('shows a %s ride as not joinable', async (availability, pill, reason) => {
      const rides = fakeRidesRepository({
        listCommunityRides: jest.fn().mockResolvedValue(page([feedRide()])),
        getRide: jest.fn().mockResolvedValue({
          ok: true,
          data: rideDetail({
            availability,
            joinable: false,
            status: availability === 'full' || availability === 'departed' ? 'open' : availability,
          }),
        }),
      });
      const user = await openFeed(rides);

      await user.press(await screen.findByText('Dhruv Shah'));
      expect(await screen.findByText(pill)).toBeOnTheScreen();
      expect(screen.getByText(reason)).toBeOnTheScreen();
      expect(screen.queryByRole('button', { name: 'Request to join' })).toBeNull();
    });

    it('shows the meeting point to the creator', async () => {
      const rides = fakeRidesRepository({
        listCommunityRides: jest.fn().mockResolvedValue(page([feedRide({ isCreator: true })])),
        getRide: jest.fn().mockResolvedValue({
          ok: true,
          data: rideDetail({
            isCreator: true,
            viewerRole: 'creator',
            joinable: false,
            meetingPoint: 'Outside Gate 1',
          }),
        }),
      });
      const user = await openFeed(rides);

      await user.press(await screen.findByText('Dhruv Shah · Your ride'));
      expect(await screen.findByLabelText('Meeting point: Outside Gate 1')).toBeOnTheScreen();
      expect(screen.getByText('You’re hosting this ride')).toBeOnTheScreen();
      expect(screen.queryByRole('button', { name: 'Request to join' })).toBeNull();
    });

    it('treats a ride that is not visible like a missing ride', async () => {
      const rides = fakeRidesRepository({
        listCommunityRides: jest.fn().mockResolvedValue(page([feedRide()])),
      });
      const user = await openFeed(rides);

      await user.press(await screen.findByText('Dhruv Shah'));
      expect(await screen.findByText('This ride isn’t available')).toBeOnTheScreen();
      expect(screen.queryByRole('button', { name: 'Try again' })).toBeNull();
    });

    describe('join requests', () => {
      /** A fake whose request state changes the way the database would. */
      const joinFake = (initial: MyJoinRequest | null = null, detail = rideDetail()) => {
        let mine = initial;
        const rides = fakeRidesRepository({
          listCommunityRides: jest.fn().mockResolvedValue(page([feedRide()])),
          getRide: jest.fn().mockImplementation(async () => ({ ok: true, data: detail })),
          getMyJoinRequest: jest.fn().mockImplementation(async () => ({ ok: true, data: mine })),
          requestToJoin: jest.fn().mockImplementation(async ({ origin, destination }) => {
            mine = myJoinRequest({ origin, destination, status: 'pending' });
            return { ok: true, data: { requestId: mine.id, status: 'pending' } };
          }),
          withdrawJoinRequest: jest.fn().mockImplementation(async () => {
            if (mine) mine = { ...mine, status: 'cancelled' };
            return { ok: true, data: 'cancelled' };
          }),
        });
        return { rides, set: (next: MyJoinRequest | null) => (mine = next) };
      };

      const openRide = async (
        rides: jest.Mocked<RidesRepository>,
        location: LocationRepository | null = fakeLocationRepository(),
        snapshot: OnboardingSnapshot = completedProfile,
      ) => {
        const user = await openFeed(rides, location, snapshot);
        await user.press(await screen.findByText('Dhruv Shah'));
        expect(await screen.findByTestId('ride-detail-screen')).toBeOnTheScreen();
        return user;
      };

      type User = Awaited<ReturnType<typeof openRide>>;
      /** Opens one of the requester's place fields, picks a suggestion and confirms it. */
      const choose = async (user: User, field: RegExp, suggestion: string) => {
        await user.press(await screen.findByLabelText(field));
        expect(await screen.findByTestId('location-picker-screen')).toBeOnTheScreen();
        fireEvent(screen.getByTestId('location-search'), 'focus');
        await user.press(await screen.findByTestId(`suggestion-${suggestion}`));
        await user.press(screen.getByTestId('confirm-location'));
        expect(await screen.findByTestId('ride-detail-screen')).toBeOnTheScreen();
      };
      const chooseBoth = async (user: User) => {
        await choose(user, /^Your pickup:/, 'popular:Andheri West');
        await choose(user, /^Your drop-off:/, 'popular:VJTI Campus');
      };
      const ANDHERI = { lat: 19.119674, lng: 72.846351 };
      const VJTI = { lat: 19.022978, lng: 72.856978 };

      it('requests a seat from the user’s own places on the map and shows the pending request', async () => {
        const { rides } = joinFake();
        const user = await openRide(rides);

        expect(await screen.findByText('1 of 4 filled · 3 left')).toBeOnTheScreen();
        expect(screen.getByLabelText('Your seat: Not reserved')).toBeOnTheScreen();
        // The ride's route is only a hint; the requester's places start empty.
        expect(screen.getByTestId('route-hint')).toHaveTextContent(
          /^This ride goes from .+ to .+\./,
        );
        expect(screen.getByLabelText('Your pickup: not chosen')).toBeOnTheScreen();
        expect(screen.getByLabelText('Your drop-off: not chosen')).toBeOnTheScreen();
        await chooseBoth(user);
        await user.press(screen.getByRole('button', { name: 'Request to join' }));

        expect(await screen.findByTestId('join-outcome-pending')).toBeOnTheScreen();
        expect(screen.getByText('Request sent')).toBeOnTheScreen();
        expect(screen.getByLabelText('Pickup area: Andheri West')).toBeOnTheScreen();
        expect(screen.getByLabelText('Seat: Awaiting approval')).toBeOnTheScreen();
        expect(rides.requestToJoin).toHaveBeenCalledWith({
          requestKey: expect.any(String),
          rideId: 'ride-1',
          origin: 'Andheri West',
          destination: 'VJTI Campus',
          originPoint: ANDHERI,
          destinationPoint: VJTI,
          shareNoticeShown: true,
          cabNoticeShown: true,
        });
      });

      it('sends nothing until both places are on the map, and says which is missing', async () => {
        const { rides } = joinFake();
        const user = await openRide(rides);
        await user.press(await screen.findByRole('button', { name: 'Request to join' }));
        expect(await screen.findByText('Choose your pickup on the map.')).toBeOnTheScreen();
        expect(screen.getByText('Choose your drop-off on the map.')).toBeOnTheScreen();
        await choose(user, /^Your pickup:/, 'popular:Andheri West');
        await user.press(screen.getByRole('button', { name: 'Request to join' }));
        expect(screen.queryByText('Choose your pickup on the map.')).toBeNull();
        expect(screen.getByText('Choose your drop-off on the map.')).toBeOnTheScreen();
        expect(
          screen.getByLabelText('Your pickup: Andheri West, exact location set'),
        ).toBeOnTheScreen();
        expect(rides.requestToJoin).not.toHaveBeenCalled();
      });

      it('never starts the picker on the ride’s pins, shows the notices, and shows no ride pins to a member who isn’t riding', async () => {
        const { rides } = joinFake();
        // Even if exact ride pins were available, a requester's picker must not start on them.
        const location = fakeLocationRepository({
          getRideLocations: jest.fn(async () => ({
            ok: true as const,
            data: {
              start: { lat: 19.2289, lng: 72.857208 },
              end: VJTI,
              myPickup: null,
              myDropoff: null,
            },
          })),
        });
        const user = await openRide(rides, location);
        await waitFor(() => expect(location.getRideLocations).toHaveBeenCalledWith('ride-1'));

        await user.press(screen.getByLabelText('Your pickup: not chosen'));
        expect(await screen.findByTestId('location-picker-screen')).toBeOnTheScreen();
        expect(screen.getByTestId('confirm-location')).toBeDisabled();
        expect(screen.getByTestId('pin-address')).toHaveTextContent(
          'Move the map so the pin is on the place, or search above.',
        );
        fireEvent(screen.getByTestId('location-search'), 'focus');
        // VROAM-18: the picker says who will see a seat request's pickup; VROAM-22: and that
        // the creator may copy it or open it in a cab app.
        expect(screen.getByTestId('sharing-notice')).toHaveTextContent(
          'The ride creator can see this, and may copy it or open it in a cab app to book the ride. Other riders can see your pickup once you’re accepted.',
        );
        await user.press(await screen.findByTestId('suggestion-popular:Andheri West'));
        await user.press(screen.getByTestId('confirm-location'));
        expect(await screen.findByTestId('ride-detail-screen')).toBeOnTheScreen();
        expect(screen.getByTestId('pickup-sharing-notice')).toHaveTextContent(
          /Other riders can see your pickup/,
        );
        expect(screen.getByTestId('dropoff-sharing-notice')).toHaveTextContent(
          'The ride creator can see this exact spot, and may copy it or open it in a cab app to book the ride. Other accepted riders see only the place name.',
        );

        await choose(user, /^Your drop-off:/, 'popular:VJTI Campus');
        await user.press(screen.getByRole('button', { name: 'Request to join' }));
        expect(rides.requestToJoin).toHaveBeenCalledWith(
          expect.objectContaining({
            origin: 'Andheri West',
            originPoint: ANDHERI,
            destination: 'VJTI Campus',
            destinationPoint: VJTI,
            shareNoticeShown: true,
            cabNoticeShown: true,
          }),
        );
        // A member who isn't on the ride never asks for riders' pins.
        expect(location.listRiderLocations).not.toHaveBeenCalled();
      });

      it('asks an existing user without a phone number for both details before requesting a seat (VROAM-25)', async () => {
        const { rides } = joinFake();
        const user = await openRide(rides, fakeLocationRepository(), {
          ...completedProfile,
          privateDetails: { phone: null, upiId: 'test.user@okaxis' },
        });
        expect(await screen.findByTestId('request-contact-needed')).toBeOnTheScreen();
        await chooseBoth(user);
        await user.press(screen.getByRole('button', { name: 'Request to join' }));
        expect(await screen.findByTestId('contact-details-screen')).toBeOnTheScreen();
        expect(rides.requestToJoin).not.toHaveBeenCalled();
      });

      it('asks for both details when the database says they are missing (VROAM-25)', async () => {
        const { rides } = joinFake();
        rides.requestToJoin.mockResolvedValueOnce({
          ok: false,
          error: {
            kind: 'contactMissing',
            message:
              'Add your phone number and UPI ID first. They’re required to post a ride or request a seat.',
          },
        });
        const user = await openRide(rides);
        expect(screen.queryByTestId('request-contact-needed')).toBeNull();
        await chooseBoth(user);
        await user.press(screen.getByRole('button', { name: 'Request to join' }));
        expect(await screen.findByTestId('contact-details-screen')).toBeOnTheScreen();
        expect(rides.requestToJoin).toHaveBeenCalledTimes(1);
      });

      it('asks for both places again when the database refuses the pins', async () => {
        const { rides } = joinFake();
        rides.requestToJoin.mockResolvedValueOnce({
          ok: false,
          error: {
            kind: 'location',
            message:
              'A place isn’t pinned on the map. Choose both places on the map, then try again.',
          },
        });
        const user = await openRide(rides);
        await chooseBoth(user);
        await user.press(screen.getByRole('button', { name: 'Request to join' }));
        expect(await screen.findByText('Request not sent')).toBeOnTheScreen();
        expect(screen.getByLabelText('Your pickup: not chosen')).toBeOnTheScreen();
        expect(screen.getByLabelText('Your drop-off: not chosen')).toBeOnTheScreen();
      });

      it('retries a failed submission with the same request key', async () => {
        const { rides } = joinFake();
        rides.requestToJoin.mockResolvedValueOnce({
          ok: false,
          error: { kind: 'offline', message: 'You seem to be offline.' },
        });
        const user = await openRide(rides);

        await chooseBoth(user);
        await user.press(await screen.findByRole('button', { name: 'Request to join' }));
        expect(await screen.findByText('Request not sent')).toBeOnTheScreen();
        await user.press(screen.getByRole('button', { name: 'Request to join' }));
        expect(await screen.findByTestId('join-outcome-pending')).toBeOnTheScreen();
        const keys = rides.requestToJoin.mock.calls.map(([input]) => input.requestKey);
        expect(keys).toHaveLength(2);
        expect(keys[1]).toBe(keys[0]);
      });

      it('sends one request when Request to join is pressed repeatedly', async () => {
        const { rides, set } = joinFake();
        const pending = deferredResult<{
          ok: true;
          data: { requestId: string; status: 'pending' };
        }>();
        rides.requestToJoin.mockReturnValueOnce(pending.promise);
        const user = await openRide(rides);
        await chooseBoth(user);
        const button = screen.getByRole('button', { name: 'Request to join' });
        await user.press(button);
        await user.press(button);
        expect(rides.requestToJoin).toHaveBeenCalledTimes(1);
        set(myJoinRequest({ status: 'pending' }));
        pending.resolve({ ok: true, data: { requestId: 'request-1', status: 'pending' } });
        expect(await screen.findByTestId('join-outcome-pending')).toBeOnTheScreen();
      });

      it('shows the ride-full result when the last seat was taken first', async () => {
        const { rides } = joinFake();
        rides.requestToJoin.mockResolvedValueOnce({
          ok: false,
          error: { kind: 'full', message: 'The last seat was taken.' },
        });
        const user = await openRide(rides);

        await chooseBoth(user);
        await user.press(await screen.findByRole('button', { name: 'Request to join' }));
        expect(await screen.findByTestId('join-outcome-full')).toBeOnTheScreen();
        expect(screen.getByText('The ride filled up')).toBeOnTheScreen();
        await user.press(screen.getByRole('button', { name: 'Back to ride details' }));
        expect(await screen.findByTestId('ride-detail-screen')).toBeOnTheScreen();
      });

      it('withdraws a pending request after confirmation and shows the persisted result', async () => {
        const { rides } = joinFake(myJoinRequest());
        const user = await openRide(rides);

        await user.press(await screen.findByRole('button', { name: 'View your request' }));
        await user.press(await screen.findByRole('button', { name: 'Withdraw request' }));
        expect(await screen.findByText('Withdraw your request?')).toBeOnTheScreen();
        await user.press(screen.getByRole('button', { name: 'Withdraw request' }));

        expect(await screen.findByTestId('join-outcome-withdrawn')).toBeOnTheScreen();
        expect(rides.withdrawJoinRequest).toHaveBeenCalledWith('request-1');
      });

      it('shows the creator’s decision when it was made before the withdrawal', async () => {
        const { rides, set } = joinFake(myJoinRequest());
        rides.withdrawJoinRequest.mockImplementationOnce(async () => {
          set(myJoinRequest({ status: 'accepted' }));
          return { ok: false, error: { kind: 'alreadyDecided', message: 'Already decided.' } };
        });
        const user = await openRide(rides);

        await user.press(await screen.findByRole('button', { name: 'View your request' }));
        await user.press(await screen.findByRole('button', { name: 'Withdraw request' }));
        await user.press(await screen.findByRole('button', { name: 'Withdraw request' }));
        expect(await screen.findByTestId('join-outcome-accepted')).toBeOnTheScreen();
      });

      it.each([
        ['accepted', 'join-outcome-accepted', 'Your seat is confirmed'],
        ['rejected', 'join-outcome-declined', 'You weren’t added to this ride'],
      ] as const)('shows an %s request', async (status, testID, title) => {
        const { rides } = joinFake(
          myJoinRequest({ status }),
          rideDetail({ meetingPoint: status === 'accepted' ? 'Outside Gate 1' : null }),
        );
        const user = await openRide(rides);

        expect(screen.queryByRole('button', { name: 'Request to join' })).toBeNull();
        await user.press(
          await screen.findByRole('button', {
            name: status === 'accepted' ? 'View your seat' : 'View your request',
          }),
        );
        expect(await screen.findByTestId(testID)).toBeOnTheScreen();
        expect(screen.getByText(title)).toBeOnTheScreen();
        if (status === 'accepted') {
          expect(screen.getByLabelText('Meet point: Outside Gate 1')).toBeOnTheScreen();
        }
      });

      it('lets the user request again after withdrawing', async () => {
        const { rides } = joinFake(myJoinRequest({ status: 'cancelled' }));
        await openRide(rides);
        expect(await screen.findByRole('button', { name: 'Request to join' })).toBeOnTheScreen();
      });
    });

    describe('creator inbox', () => {
      const creatorRide = rideDetail({ isCreator: true, viewerRole: 'creator', joinable: false });

      const inboxFake = () => {
        let requests = [
          rideRequest({ id: 'r-a', requesterName: 'Akanksha Iyer' }),
          rideRequest({ id: 'r-m', requesterName: 'Mahir Mehta', origin: 'Malad West' }),
        ];
        return fakeRidesRepository({
          listCommunityRides: jest.fn().mockResolvedValue(page([feedRide({ isCreator: true })])),
          getRide: jest.fn().mockResolvedValue({ ok: true, data: creatorRide }),
          listRideRequests: jest
            .fn()
            .mockImplementation(async () => ({ ok: true, data: requests })),
          respondToJoinRequest: jest
            .fn()
            .mockImplementation(async (id: string, accept: boolean) => {
              const status = accept ? 'accepted' : 'rejected';
              requests = requests.map((r) => (r.id === id ? { ...r, status } : r));
              return { ok: true, data: status };
            }),
        });
      };

      const openInbox = async (
        rides: jest.Mocked<RidesRepository>,
        location: LocationRepository | null = null,
      ) => {
        const user = await openFeed(rides, location);
        await user.press(await screen.findByText('Dhruv Shah · Your ride'));
        await user.press(await screen.findByRole('button', { name: 'Manage join requests' }));
        expect(await screen.findByTestId('ride-requests-screen')).toBeOnTheScreen();
        return user;
      };

      it('lists pending requests with each requester’s route and accepts one', async () => {
        const rides = inboxFake();
        const user = await openInbox(rides);

        expect(await screen.findByText('Requests (2)')).toBeOnTheScreen();
        expect(screen.getByText('Requested pickup: Malad West')).toBeOnTheScreen();
        await user.press(screen.getByRole('button', { name: 'Accept Akanksha Iyer' }));

        expect(await screen.findByText('Requests (1)')).toBeOnTheScreen();
        expect(rides.respondToJoinRequest).toHaveBeenCalledWith('r-a', true);
        expect(screen.getByText('Earlier requests')).toBeOnTheScreen();
        expect(
          screen.getByLabelText('Akanksha Iyer, Kandivali West to NMIMS, Accepted'),
        ).toBeOnTheScreen();
      });

      it('declines a request', async () => {
        const rides = inboxFake();
        const user = await openInbox(rides);
        await user.press(await screen.findByRole('button', { name: 'Reject Mahir Mehta' }));
        expect(
          await screen.findByLabelText('Mahir Mehta, Malad West to NMIMS, Declined'),
        ).toBeOnTheScreen();
        expect(rides.respondToJoinRequest).toHaveBeenCalledWith('r-m', false);
      });

      it('explains a refused acceptance and keeps the request pending', async () => {
        const rides = inboxFake();
        rides.respondToJoinRequest.mockResolvedValueOnce({
          ok: false,
          error: { kind: 'full', message: 'The last seat was taken. No seat was reserved.' },
        });
        const user = await openInbox(rides);

        await user.press(await screen.findByRole('button', { name: 'Accept Mahir Mehta' }));
        expect(await screen.findByText('The ride is full')).toBeOnTheScreen();
        expect(screen.getByText('Requests (2)')).toBeOnTheScreen();
        expect(rides.listRideRequests.mock.calls.length).toBeGreaterThanOrEqual(2);
      });

      it('opens a requester’s shared pickup and drop-off on a small map (VROAM-18)', async () => {
        const rides = inboxFake();
        const location = fakeLocationRepository({
          listRiderLocations: jest.fn().mockResolvedValue({
            ok: true,
            data: [
              riderLocation({
                entryId: 'r-a',
                name: 'Akanksha Iyer',
                status: 'pending',
                pickup: 'Kandivali West',
                dropoff: 'NMIMS',
                dropoffPoint: { lat: 19.1031, lng: 72.8368 },
              }),
              // Sent by an older app, or before the notice: place names only.
              riderLocation({
                entryId: 'r-m',
                name: 'Mahir Mehta',
                status: 'pending',
                pickupPoint: null,
                dropoffPoint: null,
              }),
            ],
          }),
        });
        const user = await openInbox(rides, location);

        const view = await screen.findByRole('button', {
          name: 'View Akanksha Iyer’s pickup on a map',
        });
        expect(
          screen.getByRole('button', { name: 'View Akanksha Iyer’s drop-off on a map' }),
        ).toBeOnTheScreen();
        expect(screen.queryByRole('button', { name: /View Mahir Mehta’s/ })).toBeNull();
        expect(screen.queryByTestId('pin-preview-sheet')).toBeNull();

        await user.press(view);
        expect(await screen.findByTestId('pin-preview-sheet')).toBeOnTheScreen();
        expect(screen.getByText('Akanksha Iyer’s pickup')).toBeOnTheScreen();
        expect(screen.getByText('Pickup: Kandivali West')).toBeOnTheScreen();
        expect(
          within(screen.getByTestId('pin-preview-sheet')).getByTestId(
            'marker-pickup:19.204100,72.851400',
            {
              includeHiddenElements: true,
            },
          ),
        ).toBeOnTheScreen();
        await user.press(screen.getByRole('button', { name: 'Close' }));
        await waitFor(() => expect(screen.queryByTestId('pin-preview-sheet')).toBeNull());
      });

      it('shows an empty inbox', async () => {
        const rides = inboxFake();
        rides.listRideRequests.mockResolvedValue({ ok: true, data: [] });
        await openInbox(rides);
        expect(await screen.findByText('No pending requests')).toBeOnTheScreen();
      });
    });

    describe('riders’ pins on ride details (VROAM-18)', () => {
      /** The text on a map marker (markers are hidden from screen readers; the list names them). */
      const markerText = (testID: string) =>
        within(screen.getByTestId(testID, { includeHiddenElements: true }))
          .getAllByText(/./, { includeHiddenElements: true })
          .map((node): unknown => node.props.children)
          .filter((text): text is string => typeof text === 'string')
          .join('');
      const START = { lat: 19.2289, lng: 72.857208 };
      const SHARED_PICKUP = { lat: 19.2041, lng: 72.8514 };
      const ridesFor = (detail: ReturnType<typeof rideDetail>) =>
        fakeRidesRepository({
          listCommunityRides: jest
            .fn()
            .mockResolvedValue(page([feedRide({ isCreator: detail.viewerRole === 'creator' })])),
          getRide: jest.fn().mockResolvedValue({ ok: true, data: detail }),
        });
      const open = async (detail: ReturnType<typeof rideDetail>, location: LocationRepository) => {
        const user = await openFeed(ridesFor(detail), location);
        await user.press(
          await screen.findByText(
            detail.viewerRole === 'creator' ? 'Dhruv Shah · Your ride' : 'Dhruv Shah',
          ),
        );
        expect(await screen.findByTestId('ride-detail-screen')).toBeOnTheScreen();
        return user;
      };
      const ridePins = (riders: ReturnType<typeof riderLocation>[]) =>
        fakeLocationRepository({
          getRideLocations: jest.fn().mockResolvedValue({
            ok: true,
            data: { start: START, end: null, myPickup: null, myDropoff: null },
          }),
          listRiderLocations: jest.fn().mockResolvedValue({ ok: true, data: riders }),
        });

      it('shows the creator every rider’s and requester’s pins, numbered, with a list that says the same', async () => {
        const location = ridePins([
          riderLocation({
            entryId: 's1',
            name: 'Alice Iyer',
            dropoffPoint: { lat: 19.0176, lng: 72.8562 },
          }),
          // Same pickup as Alice: one marker, both numbers.
          riderLocation({
            entryId: 's2',
            name: 'Amy Das',
            pickup: 'Kandivali',
            dropoff: 'Matunga',
          }),
          riderLocation({
            entryId: 's3',
            name: 'Ravi Rao',
            pickupPoint: null,
            dropoffPoint: null,
            pickup: 'Malad',
            dropoff: 'Sion',
          }),
          riderLocation({
            entryId: 'q1',
            name: 'Bob Mehta',
            status: 'pending',
            pickup: 'Goregaon',
            dropoff: 'Dadar',
            pickupPoint: { lat: 19.1702, lng: 72.8491 },
          }),
        ]);
        await open(
          rideDetail({ isCreator: true, viewerRole: 'creator', joinable: false }),
          location,
        );

        expect(await screen.findByTestId('rider-pin-list')).toBeOnTheScreen();
        expect(screen.getByText('Riders and requests')).toBeOnTheScreen();
        expect(
          screen.getByTestId('marker-start:19.228900,72.857208', { includeHiddenElements: true }),
        ).toBeOnTheScreen();
        expect(markerText('marker-pickup:19.204100,72.851400')).toBe('1, 2');
        expect(markerText('marker-dropoff:19.017600,72.856200')).toBe('1');
        expect(markerText('marker-pickup:19.170200,72.849100')).toBe('4');
        expect(
          screen.getByLabelText(
            'Rider 1, Alice Iyer, accepted. Pickup Kandivali, shown on the map. Drop-off Dadar, shown on the map.',
          ),
        ).toBeOnTheScreen();
        expect(
          screen.getByLabelText(
            'Rider 3, Ravi Rao, accepted. Pickup Malad, place name only. Drop-off Sion, place name only.',
          ),
        ).toBeOnTheScreen();
        expect(
          screen.getByLabelText(
            'Rider 4, Bob Mehta, requested to join. Pickup Goregaon, shown on the map. Drop-off Dadar, place name only.',
          ),
        ).toBeOnTheScreen();
        expect(screen.getByText('Requested')).toBeOnTheScreen();
        // The legend names only what the list doesn't: the ride's own start.
        expect(screen.getByText('Start: Borivali West')).toBeOnTheScreen();
        expect(screen.queryByText(/Alice Iyer’s pickup:/)).toBeNull();
      });

      it('shows a fellow rider other riders’ pickups and only the names of their drop-offs', async () => {
        const location = ridePins([
          riderLocation({
            entryId: 's1',
            name: 'Alice Iyer',
            isMe: true,
            dropoffPoint: { lat: 19.0176, lng: 72.8562 },
          }),
          riderLocation({
            entryId: 's2',
            name: 'Amy Das',
            pickup: 'Malad',
            pickupPoint: { lat: 19.1868, lng: 72.8486 },
            dropoff: 'Matunga',
          }),
        ]);
        await open(rideDetail({ viewerRole: 'rider', joinable: false, filledSeats: 3 }), location);

        expect(await screen.findByText('Riders')).toBeOnTheScreen();
        expect(markerText('marker-pickup:19.204100,72.851400')).toBe('You');
        expect(markerText('marker-dropoff:19.017600,72.856200')).toBe('You');
        expect(markerText('marker-pickup:19.186800,72.848600')).toBe('1');
        expect(
          screen.getByLabelText(
            'Rider 1, Amy Das. Pickup Malad, shown on the map. Drop-off Matunga, place name only.',
          ),
        ).toBeOnTheScreen();
        expect(screen.getByText('Drop-off: Matunga · place name only')).toBeOnTheScreen();
        expect(screen.queryByText('Requested')).toBeNull();
      });

      it('says so when riders’ pins fail, clears them, and retries', async () => {
        const location = ridePins([]);
        location.listRiderLocations
          .mockResolvedValueOnce({
            ok: false,
            error: { kind: 'offline', message: 'You seem to be offline.' },
          })
          .mockResolvedValue({ ok: true, data: [riderLocation({ entryId: 's1' })] });
        const user = await open(
          rideDetail({ isCreator: true, viewerRole: 'creator', joinable: false }),
          location,
        );

        expect(await screen.findByTestId('rider-pins-error')).toBeOnTheScreen();
        expect(screen.queryByTestId('rider-pin-list')).toBeNull();
        await user.press(screen.getByRole('button', { name: 'Try again' }));
        expect(await screen.findByTestId('rider-pin-list')).toBeOnTheScreen();
      });

      it('tells the creator when nobody has joined yet', async () => {
        await open(
          rideDetail({ isCreator: true, viewerRole: 'creator', joinable: false }),
          ridePins([]),
        );
        expect(await screen.findByTestId('rider-pins-empty')).toBeOnTheScreen();
      });
    });

    describe('creator lobby', () => {
      const lobbyFake = () => {
        let detail = rideDetail({
          isCreator: true,
          viewerRole: 'creator',
          joinable: false,
          filledSeats: 2,
        });
        let members = [
          lobbyMember({ id: 'm-c', name: 'Dhruv Shah', isCreator: true, origin: 'Borivali West' }),
          lobbyMember({ id: 'm-a', name: 'Akanksha Iyer' }),
        ];
        const rides = fakeRidesRepository({
          listCommunityRides: jest.fn().mockResolvedValue(page([feedRide({ isCreator: true })])),
          getRide: jest.fn().mockImplementation(async () => ({ ok: true, data: detail })),
          listRideMembers: jest.fn().mockImplementation(async () => ({ ok: true, data: members })),
          startRide: jest.fn().mockImplementation(async () => {
            detail = { ...detail, status: 'in_progress', availability: 'in_progress' };
            return { ok: true, data: 'in_progress' };
          }),
          removeRideMember: jest.fn().mockImplementation(async (id: string) => {
            members = members.filter((m) => m.id !== id);
            detail = { ...detail, filledSeats: detail.filledSeats - 1 };
            return { ok: true, data: 'removed' };
          }),
          cancelRide: jest.fn().mockImplementation(async () => {
            detail = { ...detail, status: 'cancelled', availability: 'cancelled' };
            return { ok: true, data: 'cancelled' };
          }),
        });
        return rides;
      };

      const openLobby = async (rides: jest.Mocked<RidesRepository>) => {
        const user = await openFeed(rides);
        await user.press(await screen.findByText('Dhruv Shah · Your ride'));
        await user.press(await screen.findByRole('button', { name: 'Open ride lobby' }));
        expect(await screen.findByTestId('ride-lobby-screen')).toBeOnTheScreen();
        return user;
      };

      it('shows members, the creator label and capacity, and starts the ride early', async () => {
        const rides = lobbyFake();
        const user = await openLobby(rides);

        expect(await screen.findByLabelText('Dhruv Shah, creator')).toBeOnTheScreen();
        expect(screen.getByText('Akanksha Iyer')).toBeOnTheScreen();
        expect(screen.getAllByText('2 of 4 filled · 2 left').length).toBeGreaterThanOrEqual(1);
        expect(screen.getByText('The creator counts as one person.')).toBeOnTheScreen();
        expect(screen.queryByRole('button', { name: 'Remove Dhruv Shah' })).toBeNull();

        await user.press(screen.getByRole('button', { name: 'Start Ride Now' }));
        expect(await screen.findByText('Start this ride with\n2 people?')).toBeOnTheScreen();
        expect(screen.getByText(/The 2 remaining seats will close/)).toBeOnTheScreen();
        await user.press(screen.getByRole('button', { name: 'Yes, Start Ride' }));

        expect(await screen.findByTestId('ride-lobby-state')).toBeOnTheScreen();
        expect(screen.getByText('Ride started')).toBeOnTheScreen();
        expect(rides.startRide).toHaveBeenCalledWith('ride-1');
        expect(rides.startRide).toHaveBeenCalledTimes(1);
        expect(screen.queryByRole('button', { name: 'Start Ride Now' })).toBeNull();
        expect(screen.queryByRole('button', { name: 'Remove Akanksha Iyer' })).toBeNull();
      });

      it('removes a rider only after confirmation', async () => {
        const rides = lobbyFake();
        const user = await openLobby(rides);

        await user.press(await screen.findByRole('button', { name: 'Remove Akanksha Iyer' }));
        expect(await screen.findByText('Remove Akanksha Iyer?')).toBeOnTheScreen();
        expect(screen.getByText(/Akanksha will see that they were removed/)).toBeOnTheScreen();
        expect(screen.getByLabelText('Capacity: 1 of 4 filled · 3 left')).toBeOnTheScreen();
        expect(screen.getByLabelText('Fare split: Akanksha won’t be included')).toBeOnTheScreen();
        expect(rides.removeRideMember).not.toHaveBeenCalled();
        await user.press(screen.getByRole('button', { name: 'Remove rider' }));

        expect(await screen.findByTestId('ride-lobby-screen')).toBeOnTheScreen();
        expect(rides.removeRideMember).toHaveBeenCalledWith('m-a');
        expect(await screen.findAllByText('1 of 4 filled · 3 left')).not.toHaveLength(0);
        expect(screen.queryByText('Akanksha Iyer')).toBeNull();
      });

      it('cancels the ride before start', async () => {
        const rides = lobbyFake();
        const user = await openLobby(rides);

        await user.press(await screen.findByRole('button', { name: 'Cancel ride' }));
        expect(await screen.findByText('Cancel this ride?')).toBeOnTheScreen();
        expect(screen.getByLabelText('Capacity: 2 of 4 filled · 2 left')).toBeOnTheScreen();
        await user.press(screen.getByRole('button', { name: 'Cancel ride' }));

        expect(await screen.findByText('Ride cancelled')).toBeOnTheScreen();
        expect(rides.cancelRide).toHaveBeenCalledWith('ride-1');
        expect(screen.queryByRole('button', { name: 'Start Ride Now' })).toBeNull();
      });

      it('explains a refused start and keeps the lobby unchanged', async () => {
        const rides = lobbyFake();
        rides.startRide.mockResolvedValueOnce({
          ok: false,
          error: { kind: 'rideStarted', message: 'This ride has already started.' },
        });
        const user = await openLobby(rides);
        await user.press(await screen.findByRole('button', { name: 'Start Ride Now' }));
        await user.press(await screen.findByRole('button', { name: 'Yes, Start Ride' }));
        expect(await screen.findByText('Ride not started')).toBeOnTheScreen();
        expect(screen.getByText('This ride has already started.')).toBeOnTheScreen();
      });
    });

    describe('rider lifecycle', () => {
      const riderFake = ({
        membership = myRideMembership(),
        detail = rideDetail({ viewerRole: 'rider', joinable: false, filledSeats: 2 }),
      } = {}) => {
        let seat = membership;
        let ride = detail;
        return fakeRidesRepository({
          listCommunityRides: jest.fn().mockResolvedValue(page([feedRide()])),
          getRide: jest.fn().mockImplementation(async () => ({ ok: true, data: ride })),
          getMyJoinRequest: jest
            .fn()
            .mockResolvedValue({ ok: true, data: myJoinRequest({ status: 'accepted' }) }),
          getMyRideMembership: jest.fn().mockImplementation(async () => ({ ok: true, data: seat })),
          leaveRide: jest.fn().mockImplementation(async () => {
            seat = { ...seat, status: 'cancelled', leftAt: new Date() };
            ride = { ...ride, viewerRole: 'community', joinable: true, filledSeats: 1 };
            return { ok: true, data: 'cancelled' };
          }),
        });
      };

      const openRide = async (rides: jest.Mocked<RidesRepository>) => {
        const user = await openFeed(rides);
        await user.press(await screen.findByText('Dhruv Shah'));
        expect(await screen.findByTestId('ride-detail-screen')).toBeOnTheScreen();
        return user;
      };

      it('lets an accepted rider leave before start after confirming', async () => {
        const rides = riderFake();
        const user = await openRide(rides);

        await user.press(await screen.findByRole('button', { name: 'View your seat' }));
        expect(await screen.findByTestId('join-outcome-accepted')).toBeOnTheScreen();
        await user.press(screen.getByRole('button', { name: 'Leave ride' }));
        expect(await screen.findByText('Leave this ride?')).toBeOnTheScreen();
        expect(screen.getByLabelText('Pickup: Kandivali West')).toBeOnTheScreen();
        expect(screen.getByLabelText('Capacity after: 1 of 4 filled · 3 left')).toBeOnTheScreen();
        expect(rides.leaveRide).not.toHaveBeenCalled();
        await user.press(screen.getByRole('button', { name: 'Leave ride' }));

        expect(await screen.findByTestId('join-outcome-left')).toBeOnTheScreen();
        expect(rides.leaveRide).toHaveBeenCalledWith('ride-1');
      });

      it('offers no leave action once the ride has started', async () => {
        const rides = riderFake({
          detail: rideDetail({
            viewerRole: 'rider',
            joinable: false,
            status: 'in_progress',
            availability: 'in_progress',
          }),
        });
        const user = await openRide(rides);
        await user.press(await screen.findByRole('button', { name: 'View your seat' }));
        expect(await screen.findByTestId('join-outcome-accepted')).toBeOnTheScreen();
        expect(screen.queryByRole('button', { name: 'Leave ride' })).toBeNull();
      });

      it('shows a removed rider what happened and no way to request again', async () => {
        const rides = riderFake({
          membership: myRideMembership({ status: 'removed', leftAt: new Date() }),
          detail: rideDetail({ viewerRole: 'community', joinable: true }),
        });
        const user = await openRide(rides);

        expect(await screen.findByText('Removed from this ride')).toBeOnTheScreen();
        expect(screen.getByLabelText('Your seat: Removed by the host')).toBeOnTheScreen();
        expect(screen.queryByRole('button', { name: 'Request to join' })).toBeNull();
        await user.press(screen.getByRole('button', { name: 'View your seat' }));
        expect(await screen.findByTestId('join-outcome-removed')).toBeOnTheScreen();
        expect(screen.getByText('You’re no longer on this ride')).toBeOnTheScreen();
      });

      it('shows riders that the creator cancelled the ride', async () => {
        const rides = riderFake({
          detail: rideDetail({
            viewerRole: 'rider',
            joinable: false,
            status: 'cancelled',
            availability: 'cancelled',
          }),
        });
        const user = await openRide(rides);
        await user.press(await screen.findByRole('button', { name: 'View your seat' }));
        expect(await screen.findByTestId('join-outcome-ride-cancelled')).toBeOnTheScreen();
        expect(screen.getByText('This ride won’t go ahead')).toBeOnTheScreen();
        expect(screen.getByText(/Dhruv Shah cancelled before departure/)).toBeOnTheScreen();
        expect(screen.getByText(/No payment is due/)).toBeOnTheScreen();
      });
    });

    describe('fare entry', () => {
      const startedDetail = rideDetail({
        isCreator: true,
        viewerRole: 'creator',
        joinable: false,
        filledSeats: 3,
        status: 'in_progress',
        availability: 'in_progress',
      });
      const fareFake = (overrides: Partial<jest.Mocked<RidesRepository>> = {}) => {
        let detail = startedDetail;
        let committed: ReturnType<typeof fareSplit> | null = null;
        return fakeRidesRepository({
          listCommunityRides: jest.fn().mockResolvedValue(page([feedRide({ isCreator: true })])),
          getRide: jest.fn().mockImplementation(async () => ({ ok: true, data: detail })),
          listRideMembers: jest.fn().mockResolvedValue({
            ok: true,
            data: [lobbyMember({ id: 'm-c', name: 'Dhruv Shah', isCreator: true })],
          }),
          previewRideFare: jest
            .fn()
            .mockResolvedValue({ ok: true, data: distanceFareSplit({ finalized: false }) }),
          finalizeRideFare: jest.fn().mockImplementation(async () => {
            detail = {
              ...detail,
              status: 'awaiting_settlement',
              availability: 'awaiting_settlement',
            };
            committed = distanceFareSplit();
            return { ok: true, data: 'finalized' };
          }),
          getRideFare: jest.fn().mockImplementation(async () => ({ ok: true, data: committed })),
          ...overrides,
        });
      };

      const openFareEntry = async (rides: jest.Mocked<RidesRepository>) => {
        const user = await openFeed(rides);
        await user.press(await screen.findByText('Dhruv Shah · Your ride'));
        await user.press(await screen.findByRole('button', { name: 'Open ride lobby' }));
        expect(await screen.findByText('Ride started')).toBeOnTheScreen();
        await user.press(screen.getByRole('button', { name: 'Enter actual fare' }));
        expect(await screen.findByTestId('enter-fare-screen')).toBeOnTheScreen();
        return user;
      };

      it('enters the fare, reviews the database split, confirms once, and shows reconciled totals', async () => {
        const rides = fareFake();
        const user = await openFareEntry(rides);

        expect(screen.getByText('Dhruv Shah (You)')).toBeOnTheScreen();
        expect(screen.getByText('Ride creator · pays the driver in full')).toBeOnTheScreen();
        await user.type(screen.getByTestId('fare-amount-input'), '684');
        await user.press(screen.getByRole('button', { name: 'Next: Review fare split' }));

        expect(await screen.findByText('Distance-based fare split')).toBeOnTheScreen();
        expect(rides.previewRideFare).toHaveBeenCalledWith('ride-1', 68400);
        expect(rides.finalizeRideFare).not.toHaveBeenCalled();
        expect(screen.getByText('7.23 km ÷ 20.95 km × ₹684 = ₹236.05')).toBeOnTheScreen();
        expect(screen.getByText('8.21 km ÷ 20.95 km × ₹684 = ₹268.05')).toBeOnTheScreen();
        expect(screen.getByText('5.51 km ÷ 20.95 km × ₹684 = ₹179.90')).toBeOnTheScreen();
        expect(screen.getByLabelText(/^Dhruv Shah \(You\), creator: ₹236\./)).toBeOnTheScreen();
        expect(screen.getByLabelText(/^Akanksha Iyer: ₹268\./)).toBeOnTheScreen();
        expect(screen.getByLabelText(/^Mahir Mehta: ₹180\./)).toBeOnTheScreen();
        expect(screen.getByTestId('fare-total')).toHaveTextContent('Total cab fare₹684');
        expect(screen.getByTestId('fare-owed-to-creator')).toHaveTextContent(
          'Amount owed to creator₹448',
        );
        expect(screen.getByText('Your own ₹236 share is not owed back to you.')).toBeOnTheScreen();
        expect(screen.getByText(/The 3 distances add up to 20.95 km/)).toBeOnTheScreen();
        expect(screen.getByText('Calculation fare-v1')).toBeOnTheScreen();

        await user.press(screen.getByRole('button', { name: 'Confirm fare split' }));
        expect(rides.finalizeRideFare).toHaveBeenCalledTimes(1);
        expect(rides.finalizeRideFare).toHaveBeenCalledWith('ride-1', 68400);
        expect(await screen.findByText('Distance-based fare split')).toBeOnTheScreen();
        expect(rides.getRideFare).toHaveBeenCalledWith('ride-1');
        expect(screen.queryByRole('button', { name: 'Confirm fare split' })).toBeNull();
        expect(screen.getByTestId('fare-owed-to-creator')).toHaveTextContent(
          'Amount owed to creator₹448',
        );
      });

      it('checks the amount before asking the database', async () => {
        const rides = fareFake();
        const user = await openFareEntry(rides);
        await user.press(screen.getByRole('button', { name: 'Next: Review fare split' }));
        expect(await screen.findByText('Enter the fare you paid the driver.')).toBeOnTheScreen();
        await user.type(screen.getByTestId('fare-amount-input'), '68.405');
        await user.press(screen.getByRole('button', { name: 'Next: Review fare split' }));
        expect(await screen.findByText(/up to 2 decimal places/)).toBeOnTheScreen();
        expect(rides.previewRideFare).not.toHaveBeenCalled();
      });

      it('blocks a distance split with missing distances and stores nothing', async () => {
        const rides = fareFake({
          previewRideFare: jest.fn().mockResolvedValue({
            ok: false,
            error: { kind: 'distanceMissing', message: 'Distances are missing for some riders.' },
          }),
        });
        const user = await openFareEntry(rides);
        await user.type(screen.getByTestId('fare-amount-input'), '684');
        await user.press(screen.getByRole('button', { name: 'Next: Review fare split' }));
        expect(await screen.findByTestId('fare-split-blocked')).toBeOnTheScreen();
        expect(screen.getByText('Distances are missing')).toBeOnTheScreen();
        expect(screen.queryByRole('button', { name: 'Confirm fare split' })).toBeNull();
        expect(rides.finalizeRideFare).not.toHaveBeenCalled();
        await user.press(screen.getByRole('button', { name: 'Back to fare entry' }));
        expect(await screen.findByTestId('enter-fare-screen')).toBeOnTheScreen();
      });

      it('shows the committed split when an earlier attempt already stored it', async () => {
        const rides = fareFake();
        rides.finalizeRideFare.mockImplementation(async () => {
          rides.getRideFare.mockResolvedValue({ ok: true, data: fareSplit() });
          return { ok: false, error: { kind: 'fareFinalized', message: 'Already confirmed.' } };
        });
        const user = await openFareEntry(rides);
        await user.type(screen.getByTestId('fare-amount-input'), '684');
        await user.press(screen.getByRole('button', { name: 'Next: Review fare split' }));
        await user.press(await screen.findByRole('button', { name: 'Confirm fare split' }));
        expect(await screen.findByText('Equal fare split')).toBeOnTheScreen();
        expect(screen.getAllByText('₹684 ÷ 3 people = ₹228')).toHaveLength(3);
        expect(screen.queryByRole('button', { name: 'Confirm fare split' })).toBeNull();
      });

      it('shows a rider their share and what is owed to the creator, excluding the creator’s share', async () => {
        const riderSplit = fareSplit({
          shares: fareSplit().shares.map((share) => ({
            ...share,
            isViewer: share.name === 'Akanksha Iyer',
            // Co-riders' names aren't sent to riders.
            name: share.name === 'Mahir Mehta' ? null : share.name,
          })),
        });
        const rides = fakeRidesRepository({
          listCommunityRides: jest.fn().mockResolvedValue(page([feedRide()])),
          getRide: jest.fn().mockResolvedValue({
            ok: true,
            data: rideDetail({
              viewerRole: 'rider',
              joinable: false,
              filledSeats: 3,
              status: 'awaiting_settlement',
              availability: 'awaiting_settlement',
            }),
          }),
          getMyJoinRequest: jest
            .fn()
            .mockResolvedValue({ ok: true, data: myJoinRequest({ status: 'accepted' }) }),
          getMyRideMembership: jest.fn().mockResolvedValue({ ok: true, data: myRideMembership() }),
          getRideFare: jest.fn().mockResolvedValue({ ok: true, data: riderSplit }),
        });
        const user = await openFeed(rides);
        await user.press(await screen.findByText('Dhruv Shah'));
        await user.press(await screen.findByRole('button', { name: 'View fare split' }));

        expect(await screen.findByText('Akanksha Iyer (You)')).toBeOnTheScreen();
        expect(screen.getByText('Another rider')).toBeOnTheScreen();
        expect(screen.queryByText('Mahir Mehta')).toBeNull();
        expect(screen.getByTestId('fare-your-share')).toHaveTextContent('Your share₹228');
        expect(screen.getByTestId('fare-owed-to-creator')).toHaveTextContent(
          'Amount owed to creator₹456',
        );
        expect(
          screen.getByText(
            'Dhruv Shah’s own share is part of the fare and isn’t collected from anyone.',
          ),
        ).toBeOnTheScreen();
        expect(screen.queryByRole('button', { name: 'Confirm fare split' })).toBeNull();
        expect(rides.previewRideFare).not.toHaveBeenCalled();
        expect(rides.finalizeRideFare).not.toHaveBeenCalled();
      });
    });

    describe('settlement', () => {
      const settlingDetail = (creator: boolean) =>
        rideDetail({
          isCreator: creator,
          viewerRole: creator ? 'creator' : 'rider',
          joinable: false,
          filledSeats: 3,
          status: 'awaiting_settlement',
          availability: 'awaiting_settlement',
        });

      /** A rider whose payment status follows what they report, like the database. */
      const riderFake = (
        initial = myPayment(),
        overrides: Partial<jest.Mocked<RidesRepository>> = {},
      ) => {
        let current = initial;
        return fakeRidesRepository({
          listCommunityRides: jest.fn().mockResolvedValue(page([feedRide()])),
          getRide: jest.fn().mockResolvedValue({ ok: true, data: settlingDetail(false) }),
          getMyJoinRequest: jest
            .fn()
            .mockResolvedValue({ ok: true, data: myJoinRequest({ status: 'accepted' }) }),
          getMyRideMembership: jest.fn().mockResolvedValue({ ok: true, data: myRideMembership() }),
          getMyPayment: jest.fn().mockImplementation(async () => ({ ok: true, data: current })),
          reportPayment: jest
            .fn()
            .mockImplementation(async (_ride: string, method: 'upi' | 'cash') => {
              current = { ...current, paymentId: 'payment-1', status: 'payer_reported', method };
              return { ok: true, data: 'payer_reported' };
            }),
          cancelPayment: jest.fn().mockImplementation(async () => {
            current = { ...current, status: 'cancelled' };
            return { ok: true, data: 'cancelled' };
          }),
          ...overrides,
        });
      };

      const openMyPayment = async (rides: jest.Mocked<RidesRepository>) => {
        const user = await openFeed(rides);
        await user.press(await screen.findByText('Dhruv Shah'));
        await user.press(await screen.findByRole('button', { name: 'Your payment' }));
        expect(await screen.findByTestId('ride-payment-screen')).toBeOnTheScreen();
        return user;
      };

      afterEach(() => jest.restoreAllMocks());

      it('offers the creator’s payment QR and copy-and-pay, never opens a UPI payment link, and records only the rider’s report', async () => {
        const openURL = jest.spyOn(Linking, 'openURL');
        openURL.mockClear();
        const rides = riderFake();
        const user = await openMyPayment(rides);

        expect(await screen.findByText('₹268.05 still to pay')).toBeOnTheScreen();
        expect(screen.getByLabelText('Total cab fare: ₹684')).toBeOnTheScreen();
        expect(screen.getByLabelText('Owed to creator: ₹447.95')).toBeOnTheScreen();
        expect(screen.getByLabelText('Your unpaid share: ₹268.05')).toBeOnTheScreen();
        expect(screen.queryByRole('button', { name: 'Raise a dispute' })).toBeNull();

        await user.press(screen.getByRole('button', { name: 'View payment options' }));
        expect(await screen.findByText('Test User · Ride payment')).toBeOnTheScreen();
        expect(screen.getByTestId('pay-amount')).toHaveTextContent('₹268.05');
        expect(screen.getByText('Your share, payable to Dhruv Shah')).toBeOnTheScreen();

        // The two UPI ways, in order: scan the creator's QR, then copy the UPI ID and pay.
        expect(screen.getByText('Scan Dhruv Shah’s payment QR')).toBeOnTheScreen();
        expect(screen.getByTestId('scan-qr-steps')).toHaveTextContent(
          /Open your UPI app and tap Scan..*Scan the QR on Dhruv Shah’s phone..*Check that it shows Dhruv Shah and ₹268.05, then pay..*Come back here and tap “Report paid”./,
        );
        expect(screen.getByText('Or copy the UPI ID and pay')).toBeOnTheScreen();
        expect(screen.queryByRole('button', { name: /Open UPI app to pay/ })).toBeNull();
        expect(screen.queryByRole('button', { name: 'Open UPI app again' })).toBeNull();
        // Nothing about the payee is loaded, and no UPI app is opened, until the rider asks.
        expect(rides.startUpiPayment).not.toHaveBeenCalled();
        expect(screen.queryByText(/oksbi/)).toBeNull();
        expect(openURL).not.toHaveBeenCalled();

        await user.press(screen.getByRole('button', { name: 'Report paid' }));
        expect(await screen.findByText('Have you paid ₹268.05 to Dhruv Shah?')).toBeOnTheScreen();
        expect(rides.reportPayment).not.toHaveBeenCalled();
        await user.press(screen.getByRole('button', { name: 'Yes, I’ve paid' }));
        expect(rides.reportPayment).toHaveBeenCalledTimes(1);
        expect(rides.reportPayment).toHaveBeenCalledWith('ride-1', 'upi');
        expect(rides.confirmPayment).not.toHaveBeenCalled();
        expect(openURL).not.toHaveBeenCalled();
        expect(await screen.findByText('₹268.05 reported paid')).toBeOnTheScreen();
        expect(screen.getByText(/It counts once Dhruv Shah confirms/)).toBeOnTheScreen();
        expect(screen.queryByRole('button', { name: 'View payment options' })).toBeNull();
      });

      it('falls back to cash when the creator has no usable UPI ID', async () => {
        // Linking.openURL is a shared jest mock here; drop calls from earlier tests.
        const openURL = jest.spyOn(Linking, 'openURL');
        openURL.mockClear();
        const rides = riderFake(myPayment({ payeeUpiAvailable: false }));
        const user = await openMyPayment(rides);
        await user.press(await screen.findByRole('button', { name: 'View payment options' }));
        expect(await screen.findByTestId('upi-not-available')).toBeOnTheScreen();
        expect(screen.getByRole('radio', { name: 'UPI' })).toBeDisabled();
        expect(screen.getByText('Pay cash to Dhruv Shah')).toBeOnTheScreen();
        expect(screen.queryByTestId('manual-upi')).toBeNull();
        expect(screen.queryByTestId('scan-qr-payment')).toBeNull();
        await user.press(screen.getByRole('button', { name: 'Report cash payment' }));
        expect(await screen.findByText('Have you paid ₹268.05 to Dhruv Shah?')).toBeOnTheScreen();
        await user.press(screen.getByRole('button', { name: 'Yes, I’ve paid' }));
        expect(rides.reportPayment).toHaveBeenCalledWith('ride-1', 'cash');
        expect(rides.startUpiPayment).not.toHaveBeenCalled();
        expect(openURL).not.toHaveBeenCalled();
        expect(await screen.findByText('₹268.05 reported paid')).toBeOnTheScreen();
      });

      it('lets a rider withdraw a mistaken report but never confirm their own payment', async () => {
        const rides = riderFake(
          myPayment({ paymentId: 'payment-1', status: 'payer_reported', method: 'cash' }),
        );
        const user = await openMyPayment(rides);
        expect(await screen.findByText('₹268.05 reported paid')).toBeOnTheScreen();
        expect(screen.queryByRole('button', { name: /Confirm/ })).toBeNull();
        await user.press(screen.getByRole('button', { name: 'I haven’t paid yet' }));
        expect(rides.cancelPayment).toHaveBeenCalledWith('ride-1');
        expect(await screen.findByText('₹268.05 still to pay')).toBeOnTheScreen();
      });

      it('shows a disputed payment as still to pay again', async () => {
        const rides = riderFake(
          myPayment({ paymentId: 'payment-1', status: 'disputed', method: 'upi' }),
        );
        await openMyPayment(rides);
        expect(await screen.findByText('₹268.05 disputed')).toBeOnTheScreen();
        expect(screen.getByText(/Dhruv Shah hasn’t received your UPI payment/)).toBeOnTheScreen();
        expect(screen.getByRole('button', { name: 'View payment options' })).toBeOnTheScreen();
      });

      describe('manual UPI payment (VROAM-20)', () => {
        const openPayShare = async (rides: jest.Mocked<RidesRepository>) => {
          const user = await openMyPayment(rides);
          await user.press(await screen.findByRole('button', { name: 'View payment options' }));
          expect(await screen.findByTestId('manual-upi')).toBeOnTheScreen();
          return user;
        };
        const copied = () => jest.mocked(Clipboard.setStringAsync);

        beforeEach(() => {
          copied().mockReset();
          copied().mockResolvedValue(true);
        });

        const apps = () => jest.mocked(listUpiApps);
        const openHome = () => jest.mocked(openUpiAppHome);
        const GPAY = { packageName: 'com.google.android.apps.nbu.paisa.user', label: 'Google Pay' };
        const BHIM = { packageName: 'in.org.npci.upiapp', label: 'BHIM' };
        const copyOpen = () => screen.getByRole('button', { name: 'Copy UPI ID and open UPI app' });

        beforeEach(() => {
          apps().mockReset();
          apps().mockReturnValue([GPAY]);
          openHome().mockReset();
          openHome().mockReturnValue(true);
        });

        it('copies the UPI ID in one tap and opens the only UPI app, sending it nothing and reporting nothing', async () => {
          const openURL = jest.spyOn(Linking, 'openURL');
          openURL.mockClear();
          const announce = jest
            .spyOn(AccessibilityInfo, 'announceForAccessibility')
            .mockImplementation(() => undefined);
          const rides = riderFake();
          const user = await openPayShare(rides);

          // Nothing about the payee is loaded when the screen opens.
          expect(rides.startUpiPayment).not.toHaveBeenCalled();
          expect(screen.queryByText(/oksbi/)).toBeNull();
          expect(screen.getByText('Or copy the UPI ID and pay')).toBeOnTheScreen();
          expect(screen.getByTestId('manual-upi-amount')).toHaveTextContent(
            /Type this amount.*₹268\.05.*to Dhruv Shah/,
          );
          expect(screen.getByText('4. Type ₹268.05.')).toBeOnTheScreen();
          expect(screen.queryByRole('button', { name: 'Copy amount' })).toBeNull();
          expect(screen.queryByRole('button', { name: 'Show UPI ID' })).toBeNull();

          await user.press(copyOpen());
          expect(rides.startUpiPayment).toHaveBeenCalledTimes(1);
          expect(rides.startUpiPayment).toHaveBeenCalledWith('ride-1');
          expect(copied()).toHaveBeenCalledTimes(1);
          expect(copied()).toHaveBeenLastCalledWith('dhruv.test@oksbi', {
            android: { isSensitive: true },
          });
          expect(openHome()).toHaveBeenCalledWith(GPAY.packageName);
          // Only the app's home screen opens: no payment link is sent.
          expect(openURL).not.toHaveBeenCalled();
          expect(announce).toHaveBeenCalledWith('UPI ID copied');
          expect(await screen.findByTestId('manual-upi-result')).toHaveTextContent(
            /UPI ID copied.*dhruv\.test@oksbi/,
          );
          expect(screen.getAllByText(/dhruv\.test@oksbi/)).toHaveLength(1);
          expect(screen.getByTestId('upi-did-you-pay')).toHaveTextContent(
            /If ₹268\.05 went through to Dhruv Shah, tap “Report paid”/,
          );
          expect(screen.queryByTestId('manual-upi-apps')).toBeNull();
          // Copying or opening an app never reports or confirms the payment.
          expect(rides.reportPayment).not.toHaveBeenCalled();
          expect(rides.confirmPayment).not.toHaveBeenCalled();
        });

        it('asks which UPI app to open when there are several, and opens the chosen one', async () => {
          apps().mockReturnValue([BHIM, GPAY]);
          const rides = riderFake();
          const user = await openPayShare(rides);
          await user.press(copyOpen());
          expect(await screen.findByText('Open which UPI app?')).toBeOnTheScreen();
          expect(screen.getByText(/The UPI ID is copied/)).toBeOnTheScreen();
          expect(openHome()).not.toHaveBeenCalled();
          expect(screen.getByRole('button', { name: 'BHIM' })).toBeOnTheScreen();
          await user.press(screen.getByRole('button', { name: 'Google Pay' }));
          expect(openHome()).toHaveBeenCalledTimes(1);
          expect(openHome()).toHaveBeenCalledWith(GPAY.packageName);
          await waitFor(() => expect(screen.queryByText('Open which UPI app?')).toBeNull());
          expect(screen.getByTestId('upi-did-you-pay')).toBeOnTheScreen();
          expect(rides.reportPayment).not.toHaveBeenCalled();
        });

        it('lists every UPI app the phone reports, with its own name and in the same style (VROAM-25)', async () => {
          // As the phone lists them: sorted by name, Google Pay among apps that also handle UPI.
          const installed = [
            { packageName: 'in.amazon.mShop.android.shopping', label: 'Amazon Pay' },
            GPAY,
            { packageName: 'com.phonepe.app', label: 'PhonePe' },
            { packageName: 'com.whatsapp', label: 'WhatsApp' },
          ];
          apps().mockReturnValue(installed);
          const user = await openPayShare(riderFake());
          await user.press(copyOpen());
          expect(await screen.findByText('Open which UPI app?')).toBeOnTheScreen();
          const sheet = within(screen.getByTestId('manual-upi-apps'));
          const buttons = installed.map((app) => sheet.getByRole('button', { name: app.label }));
          expect(buttons).toHaveLength(4);
          // Same order as the phone gave, none highlighted or pre-chosen.
          const labels = sheet
            .getAllByRole('button')
            .map((b) => b.props.accessibilityLabel as string | undefined)
            .filter((label) => installed.some((app) => app.label === label));
          expect(labels).toEqual(installed.map((app) => app.label));
          expect(openHome()).not.toHaveBeenCalled();
          await user.press(sheet.getByRole('button', { name: 'WhatsApp' }));
          expect(openHome()).toHaveBeenCalledWith('com.whatsapp');
        });

        it('opens nothing when the rider closes the app list', async () => {
          apps().mockReturnValue([BHIM, GPAY]);
          const user = await openPayShare(riderFake());
          await user.press(copyOpen());
          expect(await screen.findByText('Open which UPI app?')).toBeOnTheScreen();
          await user.press(screen.getByLabelText('Close', { includeHiddenElements: true }));
          await waitFor(() => expect(screen.queryByText('Open which UPI app?')).toBeNull());
          expect(openHome()).not.toHaveBeenCalled();
          expect(screen.queryByTestId('upi-did-you-pay')).toBeNull();
          expect(screen.getByTestId('manual-upi-result')).toHaveTextContent(/UPI ID copied/);
        });

        it('says when no UPI app is installed, with the UPI ID still copied', async () => {
          apps().mockReturnValue([]);
          const user = await openPayShare(riderFake());
          await user.press(copyOpen());
          expect(await screen.findByText('No UPI app found')).toBeOnTheScreen();
          expect(screen.getByText(/The UPI ID is copied/)).toBeOnTheScreen();
          expect(openHome()).not.toHaveBeenCalled();
          expect(screen.queryByTestId('upi-did-you-pay')).toBeNull();
        });

        it('says when the UPI app can’t be opened', async () => {
          openHome().mockReturnValue(false);
          const user = await openPayShare(riderFake());
          await user.press(copyOpen());
          expect(await screen.findByText('Couldn’t open Google Pay')).toBeOnTheScreen();
          expect(
            screen.getByText('Open your UPI app yourself, then paste the UPI ID.'),
          ).toBeOnTheScreen();
          expect(screen.queryByTestId('upi-did-you-pay')).toBeNull();
        });

        it('opens no app and shows the UPI ID to type when copying fails', async () => {
          copied().mockResolvedValue(false);
          const user = await openPayShare(riderFake());
          await user.press(copyOpen());
          expect(await screen.findByTestId('manual-upi-result')).toHaveTextContent(
            /Couldn’t copy\. Type this UPI ID in your UPI app, or try again\..*dhruv\.test@oksbi/,
          );
          expect(apps()).not.toHaveBeenCalled();
          expect(openHome()).not.toHaveBeenCalled();
        });

        it('fetches the UPI ID once when the button is tapped twice', async () => {
          const handoff = deferredResult<Awaited<ReturnType<RidesRepository['startUpiPayment']>>>();
          const rides = riderFake(undefined, {
            startUpiPayment: jest.fn().mockImplementation(() => handoff.promise),
          });
          const user = await openPayShare(rides);
          await user.press(copyOpen());
          await user.press(copyOpen());
          await act(async () =>
            handoff.resolve({
              ok: true,
              data: {
                paymentId: 'payment-1',
                payeeUpiId: 'dhruv.test@oksbi',
                payeeName: 'Dhruv Shah',
                amount: '268.05',
                note: 'VROAM ride to NMIMS',
              },
            }),
          );
          expect(await screen.findByTestId('manual-upi-result')).toBeOnTheScreen();
          expect(rides.startUpiPayment).toHaveBeenCalledTimes(1);
          expect(openHome()).toHaveBeenCalledTimes(1);
        });

        it('reports a manual UPI payment without opening a UPI app, only after "Yes, I’ve paid"', async () => {
          const openURL = jest.spyOn(Linking, 'openURL');
          openURL.mockClear();
          const rides = riderFake();
          const user = await openPayShare(rides);

          await user.press(screen.getByRole('button', { name: 'Report paid' }));
          expect(await screen.findByText('Have you paid ₹268.05 to Dhruv Shah?')).toBeOnTheScreen();
          expect(
            screen.getByText('They’ll be asked to check that they received it.'),
          ).toBeOnTheScreen();
          await user.press(screen.getByRole('button', { name: 'Not yet' }));
          await waitFor(() =>
            expect(screen.queryByText('Have you paid ₹268.05 to Dhruv Shah?')).toBeNull(),
          );
          expect(rides.reportPayment).not.toHaveBeenCalled();

          await user.press(screen.getByRole('button', { name: 'Report paid' }));
          await user.press(await screen.findByRole('button', { name: 'Yes, I’ve paid' }));
          expect(rides.reportPayment).toHaveBeenCalledTimes(1);
          expect(rides.reportPayment).toHaveBeenCalledWith('ride-1', 'upi');
          expect(rides.startUpiPayment).not.toHaveBeenCalled();
          expect(openURL).not.toHaveBeenCalled();
          expect(await screen.findByText('₹268.05 reported paid')).toBeOnTheScreen();
        });

        it('sends one report when "Yes, I’ve paid" is tapped twice', async () => {
          const sent = deferredResult<Awaited<ReturnType<RidesRepository['reportPayment']>>>();
          const rides = riderFake(undefined, {
            reportPayment: jest.fn().mockImplementation(() => sent.promise),
          });
          const user = await openPayShare(rides);
          await user.press(screen.getByRole('button', { name: 'Report paid' }));
          const yes = await screen.findByRole('button', { name: 'Yes, I’ve paid' });
          await user.press(yes);
          await user.press(yes);
          await act(async () => sent.resolve({ ok: true, data: 'payer_reported' }));
          // Back on the payment screen once the single report is sent.
          expect(await screen.findByTestId('ride-payment-screen')).toBeOnTheScreen();
          expect(rides.reportPayment).toHaveBeenCalledTimes(1);
        });

        it('keeps the payment unchanged and explains when the report can’t be sent', async () => {
          const rides = riderFake(undefined, {
            reportPayment: jest.fn().mockResolvedValue({
              ok: false,
              error: { kind: 'offline', message: 'You seem to be offline.' },
            }),
          });
          const user = await openPayShare(rides);
          await user.press(screen.getByRole('button', { name: 'Report paid' }));
          await user.press(await screen.findByRole('button', { name: 'Yes, I’ve paid' }));
          expect(await screen.findByText('Payment not updated')).toBeOnTheScreen();
          expect(screen.getByText('You seem to be offline.')).toBeOnTheScreen();
          expect(screen.queryByText('Have you paid ₹268.05 to Dhruv Shah?')).toBeNull();
          expect(screen.getByTestId('pay-share-screen')).toBeOnTheScreen();
        });

        it('falls back to cash, without copying or opening anything, when the creator’s UPI ID is gone', async () => {
          const rides = riderFake(undefined, {
            startUpiPayment: jest.fn().mockResolvedValue({
              ok: false,
              error: { kind: 'upiUnavailable', message: 'The creator has no usable UPI ID.' },
            }),
          });
          const user = await openPayShare(rides);
          await user.press(copyOpen());
          expect(await screen.findByText('UPI isn’t available')).toBeOnTheScreen();
          expect(screen.getByText('Pay cash to Dhruv Shah')).toBeOnTheScreen();
          expect(screen.queryByTestId('manual-upi')).toBeNull();
          expect(screen.queryByTestId('scan-qr-payment')).toBeNull();
          expect(copied()).not.toHaveBeenCalled();
          expect(openHome()).not.toHaveBeenCalled();
          expect(rides.reportPayment).not.toHaveBeenCalled();
        });

        it('lets a rider report again after the creator marked it not received', async () => {
          const rides = riderFake(
            myPayment({ paymentId: 'payment-1', status: 'disputed', method: 'upi' }),
          );
          const user = await openPayShare(rides);
          await user.press(screen.getByRole('button', { name: 'Report paid' }));
          await user.press(await screen.findByRole('button', { name: 'Yes, I’ve paid' }));
          expect(rides.reportPayment).toHaveBeenCalledWith('ride-1', 'upi');
          expect(await screen.findByText('₹268.05 reported paid')).toBeOnTheScreen();
        });
      });

      describe('creator', () => {
        const reported = settlementPayment({
          paymentId: 'payment-1',
          status: 'payer_reported',
          method: 'upi',
        });
        const mahir = (overrides = {}) =>
          settlementPayment({
            fareShareId: 'share-2',
            riderName: 'Mahir Mehta',
            amountPaise: 17990,
            ...overrides,
          });

        const creatorFake = (
          payments = [
            reported,
            mahir({ paymentId: 'payment-2', status: 'confirmed', method: 'cash' }),
          ],
          overrides: Partial<jest.Mocked<RidesRepository>> = {},
        ) => {
          let rows = payments;
          let rideStatus: 'awaiting_settlement' | 'completed' = 'awaiting_settlement';
          const set = (fareShareId: string, status: 'confirmed' | 'disputed') => {
            rows = rows.map((p) => (p.fareShareId === fareShareId ? { ...p, status } : p));
          };
          return fakeRidesRepository({
            listCommunityRides: jest.fn().mockResolvedValue(page([feedRide({ isCreator: true })])),
            getRide: jest.fn().mockResolvedValue({ ok: true, data: settlingDetail(true) }),
            listRideMembers: jest.fn().mockResolvedValue({
              ok: true,
              data: [lobbyMember({ id: 'm-c', name: 'Dhruv Shah', isCreator: true })],
            }),
            getSettlement: jest.fn().mockImplementation(async () => ({
              ok: true,
              data: settlement(rows, { rideStatus }),
            })),
            confirmPayment: jest.fn().mockImplementation(async () => {
              set('share-1', 'confirmed');
              return { ok: true, data: 'confirmed' };
            }),
            disputePayment: jest.fn().mockImplementation(async () => {
              set('share-1', 'disputed');
              return { ok: true, data: 'disputed' };
            }),
            completeRide: jest.fn().mockImplementation(async () => {
              rideStatus = 'completed';
              return { ok: true, data: 'completed' };
            }),
            ...overrides,
          });
        };

        const openSettlement = async (rides: jest.Mocked<RidesRepository>) => {
          const user = await openFeed(rides);
          await user.press(await screen.findByText('Dhruv Shah · Your ride'));
          await user.press(await screen.findByRole('button', { name: 'Open ride lobby' }));
          await user.press(await screen.findByRole('button', { name: 'Payment status' }));
          expect(await screen.findByTestId('settlement-screen')).toBeOnTheScreen();
          return user;
        };

        it('reconciles totals, confirms a reported payment, and ends the ride only when all are confirmed', async () => {
          const rides = creatorFake();
          const user = await openSettlement(rides);

          expect(await screen.findByTestId('settlement-fare')).toHaveTextContent(
            'Total cab fare₹684',
          );
          expect(screen.getByTestId('settlement-owed')).toHaveTextContent(
            'Amount owed to creator₹447.95',
          );
          expect(screen.getByLabelText('Akanksha Iyer, ₹268.05, Reported paid')).toBeOnTheScreen();
          expect(
            screen.getByLabelText('Mahir Mehta, ₹179.90, Confirmed by creator'),
          ).toBeOnTheScreen();
          // Reported money is not collected: only the creator-confirmed ₹179.90 counts.
          expect(screen.getByTestId('settlement-collected')).toHaveTextContent(
            'Confirmed by creator₹179.90 / ₹447.95',
          );
          expect(screen.getByTestId('settlement-remaining')).toHaveTextContent(
            'Not yet confirmed₹268.05',
          );
          expect(screen.getByTestId('settlement-reported')).toHaveTextContent(
            'Reported paid, waiting for you₹268.05',
          );
          expect(screen.getByRole('button', { name: 'End Ride' })).toBeDisabled();
          // Nobody still has to pay (one reported, one confirmed), so there's no QR to show.
          expect(screen.queryByRole('button', { name: 'Show payment QR' })).toBeNull();

          await user.press(screen.getByLabelText('Akanksha Iyer, ₹268.05, Reported paid'));
          expect(await screen.findByText('₹268.05 reported paid')).toBeOnTheScreen();
          expect(screen.getByText(/VROAM doesn’t verify transfers/)).toBeOnTheScreen();
          await user.press(screen.getByRole('button', { name: 'Confirm payment' }));
          expect(
            await screen.findByText('Did you receive ₹268.05 from Akanksha Iyer?'),
          ).toBeOnTheScreen();
          expect(
            screen.getByText(/Check your bank or UPI app for the money, not a screenshot/),
          ).toBeOnTheScreen();
          expect(rides.confirmPayment).not.toHaveBeenCalled();
          await user.press(screen.getByRole('button', { name: 'Not yet' }));
          await waitFor(() =>
            expect(screen.queryByText('Did you receive ₹268.05 from Akanksha Iyer?')).toBeNull(),
          );
          expect(rides.confirmPayment).not.toHaveBeenCalled();
          await user.press(screen.getByRole('button', { name: 'Confirm payment' }));
          await user.press(await screen.findByRole('button', { name: 'Yes, I received it' }));
          expect(rides.confirmPayment).toHaveBeenCalledTimes(1);
          expect(rides.confirmPayment).toHaveBeenCalledWith('payment-1');

          expect(await screen.findByTestId('settlement-all-set')).toBeOnTheScreen();
          expect(
            screen.getByText('You confirmed ₹447.95 in rider reimbursements.'),
          ).toBeOnTheScreen();
          expect(screen.getByTestId('settlement-remaining')).toHaveTextContent(
            'Not yet confirmed₹0',
          );
          await user.press(screen.getByRole('button', { name: 'End Ride' }));
          expect(rides.completeRide).toHaveBeenCalledWith('ride-1');
          expect(await screen.findByTestId('settlement-completed')).toBeOnTheScreen();
          expect(screen.queryByRole('button', { name: 'End Ride' })).toBeNull();
        });

        describe('payment QR (VROAM-20)', () => {
          const qrRows = [
            paymentQr({ riderName: 'Akanksha Iyer' }),
            paymentQr({ fareShareId: 'share-2', riderName: 'Mahir Mehta', amount: '179.90' }),
          ];
          const unpaid = [settlementPayment(), mahir()];

          it('shows a QR for each rider who still has to pay, without the UPI ID as text or any payment change', async () => {
            const rides = creatorFake(unpaid, {
              getPaymentQr: jest.fn().mockResolvedValue({ ok: true, data: qrRows }),
            });
            const user = await openSettlement(rides);
            expect(
              await screen.findByText('Riders scan it with their UPI app to pay you.'),
            ).toBeOnTheScreen();
            expect(rides.getPaymentQr).not.toHaveBeenCalled();

            await user.press(screen.getByRole('button', { name: 'Show payment QR' }));
            expect(await screen.findByTestId('payment-qr-screen')).toBeOnTheScreen();
            expect(rides.getPaymentQr).toHaveBeenCalledWith('ride-1');
            expect(await screen.findByRole('radio', { name: 'Akanksha Iyer' })).toBeSelected();
            expect(screen.getByText('Akanksha Iyer pays you')).toBeOnTheScreen();
            expect(screen.getByTestId('payment-qr-amount')).toHaveTextContent('₹268.05');
            expect(
              screen.getByLabelText('Payment QR code for Akanksha Iyer, ₹268.05'),
            ).toBeOnTheScreen();
            expect(
              screen.getByText(
                '2. They scan this code. Their app fills in your UPI ID and ₹268.05.',
              ),
            ).toBeOnTheScreen();
            // The UPI ID is drawn only inside the QR, never as text.
            expect(screen.queryByText(/oksbi/)).toBeNull();

            await user.press(screen.getByRole('radio', { name: 'Mahir Mehta' }));
            expect(
              await screen.findByLabelText('Payment QR code for Mahir Mehta, ₹179.90'),
            ).toBeOnTheScreen();
            expect(screen.getByTestId('payment-qr-amount')).toHaveTextContent('₹179.90');

            // Showing a QR never starts, reports or confirms a payment.
            expect(rides.startUpiPayment).not.toHaveBeenCalled();
            expect(rides.reportPayment).not.toHaveBeenCalled();
            expect(rides.confirmPayment).not.toHaveBeenCalled();
          });

          it('shows one rider’s QR without a chooser', async () => {
            const rides = creatorFake([settlementPayment()], {
              getPaymentQr: jest.fn().mockResolvedValue({ ok: true, data: [qrRows[0]!] }),
            });
            const user = await openSettlement(rides);
            await user.press(await screen.findByRole('button', { name: 'Show payment QR' }));
            expect(
              await screen.findByLabelText('Payment QR code for Akanksha Iyer, ₹268.05'),
            ).toBeOnTheScreen();
            expect(screen.queryByRole('radio')).toBeNull();
          });

          it('says so when nobody needs to pay any more', async () => {
            const rides = creatorFake(unpaid, {
              getPaymentQr: jest.fn().mockResolvedValue({ ok: true, data: [] }),
            });
            const user = await openSettlement(rides);
            await user.press(await screen.findByRole('button', { name: 'Show payment QR' }));
            expect(await screen.findByTestId('payment-qr-none')).toBeOnTheScreen();
            expect(screen.queryByTestId('payment-qr-code')).toBeNull();
          });

          it('asks a creator without a UPI ID to add one, and links to it', async () => {
            const rides = creatorFake(unpaid, {
              getPaymentQr: jest.fn().mockResolvedValue({
                ok: false,
                error: { kind: 'upiUnavailable', message: 'You have no usable UPI ID.' },
              }),
            });
            const user = await openSettlement(rides);
            await user.press(await screen.findByRole('button', { name: 'Show payment QR' }));
            expect(
              await screen.findByText('Add your UPI ID to show a payment QR'),
            ).toBeOnTheScreen();
            expect(screen.queryByTestId('payment-qr-code')).toBeNull();
            await user.press(screen.getByRole('button', { name: 'Add UPI ID' }));
            expect(await screen.findByTestId('upi-id-screen')).toBeOnTheScreen();
          });

          it('offers a retry when the QR doesn’t load', async () => {
            const getPaymentQr = jest
              .fn()
              .mockResolvedValueOnce({
                ok: false,
                error: { kind: 'offline', message: 'You seem to be offline.' },
              })
              .mockResolvedValue({ ok: true, data: qrRows });
            const user = await openSettlement(creatorFake(unpaid, { getPaymentQr }));
            await user.press(await screen.findByRole('button', { name: 'Show payment QR' }));
            expect(await screen.findByText('Payment QR didn’t load')).toBeOnTheScreen();
            await user.press(screen.getByRole('button', { name: 'Try again' }));
            expect(
              await screen.findByLabelText('Payment QR code for Akanksha Iyer, ₹268.05'),
            ).toBeOnTheScreen();
          });
        });

        it('marks a payment not received without counting it as collected', async () => {
          const rides = creatorFake();
          const user = await openSettlement(rides);
          await user.press(await screen.findByLabelText('Akanksha Iyer, ₹268.05, Reported paid'));
          await user.press(await screen.findByRole('button', { name: 'Not received' }));
          expect(rides.disputePayment).toHaveBeenCalledWith('payment-1');
          expect(
            await screen.findByLabelText('Akanksha Iyer, ₹268.05, Disputed'),
          ).toBeOnTheScreen();
          expect(screen.getByTestId('settlement-disputed')).toHaveTextContent(
            'Marked not received₹268.05',
          );
          expect(screen.getByTestId('settlement-collected')).toHaveTextContent(
            'Confirmed by creator₹179.90 / ₹447.95',
          );
          expect(screen.getByRole('button', { name: 'End Ride' })).toBeDisabled();
          expect(rides.confirmPayment).not.toHaveBeenCalled();
        });

        it('treats a confirmed payment as final', async () => {
          const rides = creatorFake();
          const user = await openSettlement(rides);
          await user.press(
            await screen.findByLabelText('Mahir Mehta, ₹179.90, Confirmed by creator'),
          );
          expect(await screen.findByText('₹179.90 confirmed')).toBeOnTheScreen();
          expect(screen.getByText(/Confirmed payments can’t be changed/)).toBeOnTheScreen();
          expect(screen.queryByRole('button', { name: 'Confirm payment' })).toBeNull();
          expect(screen.queryByRole('button', { name: 'Not received' })).toBeNull();
        });

        it('offers no confirmation for a payment the rider hasn’t reported', async () => {
          const rides = creatorFake([settlementPayment(), mahir()]);
          const user = await openSettlement(rides);
          await user.press(await screen.findByLabelText('Akanksha Iyer, ₹268.05, Not paid'));
          expect(await screen.findByText('₹268.05 not paid yet')).toBeOnTheScreen();
          expect(screen.queryByRole('button', { name: 'Confirm payment' })).toBeNull();
          expect(screen.queryByRole('button', { name: 'Not received' })).toBeNull();
        });

        it('shows the database’s refusal when ending the ride with payments outstanding', async () => {
          const rides = creatorFake([
            settlementPayment({ paymentId: 'payment-1', status: 'confirmed', method: 'upi' }),
            mahir({ paymentId: 'payment-2', status: 'confirmed', method: 'cash' }),
          ]);
          rides.completeRide.mockResolvedValue({
            ok: false,
            error: {
              kind: 'paymentsOutstanding',
              message: 'Confirm every rider’s payment before ending the ride.',
            },
          });
          const user = await openSettlement(rides);
          await user.press(await screen.findByRole('button', { name: 'End Ride' }));
          expect(await screen.findByText('Ride not ended')).toBeOnTheScreen();
          expect(rides.getSettlement.mock.calls.length).toBeGreaterThan(1);
        });
      });
    });
  });
});

describe('admin tools', () => {
  const signedIn = (
    admin: jest.Mocked<AdminRepository>,
    rides: jest.Mocked<RidesRepository> = fakeRidesRepository(),
  ) =>
    renderWith(
      { status: 'signedIn', session },
      ready(completedProfile),
      {},
      fakeCommunitiesRepository(),
      rides,
      admin,
    );
  const staff = (
    role: 'admin' | 'moderator',
    overrides: Partial<jest.Mocked<AdminRepository>> = {},
  ) =>
    fakeAdminRepository({
      getMyAccess: jest
        .fn()
        .mockResolvedValue({ ok: true, data: accountAccess({ staffRole: role }) }),
      ...overrides,
    });
  const page = <T,>(items: T[]) => ({ ok: true as const, data: { items, nextCursor: null } });
  const openAdmin = async (admin: jest.Mocked<AdminRepository>) => {
    const user = userEvent.setup();
    await signedIn(admin);
    await user.press(await screen.findByRole('tab', { name: 'Profile' }));
    await user.press(await screen.findByRole('button', { name: 'Admin tools' }));
    expect(await screen.findByTestId('admin-home-screen')).toBeOnTheScreen();
    return user;
  };

  it('shows no admin entry to an ordinary user', async () => {
    const user = userEvent.setup();
    const admin = fakeAdminRepository();
    await signedIn(admin);
    await user.press(await screen.findByRole('tab', { name: 'Profile' }));
    expect(await screen.findByRole('button', { name: 'Payment History' })).toBeOnTheScreen();
    await waitFor(() => expect(admin.getMyAccess).toHaveBeenCalled());
    expect(screen.queryByRole('button', { name: 'Admin tools' })).not.toBeOnTheScreen();
    expect(screen.queryByTestId('profile-account-restricted')).not.toBeOnTheScreen();
  });

  it('tells a restricted user what still works', async () => {
    const user = userEvent.setup();
    await signedIn(
      fakeAdminRepository({
        getMyAccess: jest
          .fn()
          .mockResolvedValue({ ok: true, data: accountAccess({ accountStatus: 'suspended' }) }),
      }),
    );
    await user.press(await screen.findByRole('tab', { name: 'Profile' }));
    expect(await screen.findByTestId('profile-account-restricted')).toHaveTextContent(
      /Rides you’re already on, and their payments, still work/,
    );
  });

  it('gives a moderator reviews and the audit log only', async () => {
    await openAdmin(staff('moderator'));
    expect(screen.getByRole('button', { name: 'Membership requests' })).toBeOnTheScreen();
    expect(screen.getByRole('button', { name: 'Reports' })).toBeOnTheScreen();
    expect(screen.getByRole('button', { name: 'Audit log' })).toBeOnTheScreen();
    expect(screen.queryByRole('button', { name: 'Communities' })).not.toBeOnTheScreen();
    expect(screen.queryByRole('button', { name: 'Users' })).not.toBeOnTheScreen();
  });

  it('approves a request only with a reason, then removes it from the queue', async () => {
    const admin = staff('moderator', {
      listMembershipRequests: jest
        .fn()
        .mockResolvedValue(
          page([
            membershipRequest(),
            membershipRequest({ membershipId: 'membership-2', displayName: 'Bob Mehta' }),
          ]),
        ),
    });
    const user = await openAdmin(admin);
    await user.press(screen.getByRole('button', { name: 'Membership requests' }));
    const row = await screen.findByTestId('admin-request-membership-1');
    await user.press(within(row).getByRole('button', { name: 'Approve' }));
    expect(screen.getByText('Approve Alice Iyer for Beta Works?')).toBeOnTheScreen();

    await user.press(within(row).getByRole('button', { name: 'Approve' }));
    expect(
      await within(row).findByText('Add a reason. It’s recorded in the audit log.'),
    ).toBeOnTheScreen();
    expect(admin.decideMembership).not.toHaveBeenCalled();

    await user.type(within(row).getByLabelText('Reason'), 'Works at Beta');
    await user.press(within(row).getByRole('button', { name: 'Approve' }));
    expect(admin.decideMembership).toHaveBeenCalledWith('membership-1', true, 'Works at Beta');
    expect(await screen.findByText('Alice Iyer is now a member of Beta Works.')).toBeOnTheScreen();
    expect(screen.queryByTestId('admin-request-membership-1')).not.toBeOnTheScreen();
    expect(screen.getByTestId('admin-request-membership-2')).toBeOnTheScreen();
  });

  it('shows why a decision failed and reloads the queue when it already changed', async () => {
    const admin = staff('moderator', {
      listMembershipRequests: jest.fn().mockResolvedValue(page([membershipRequest()])),
      decideMembership: jest.fn().mockResolvedValue({
        ok: false,
        error: {
          kind: 'stateChanged',
          message: 'This has already changed. Refresh to see its current state.',
        },
      }),
    });
    const user = await openAdmin(admin);
    await user.press(screen.getByRole('button', { name: 'Membership requests' }));
    const row = await screen.findByTestId('admin-request-membership-1');
    await user.press(within(row).getByRole('button', { name: 'Decline' }));
    await user.type(within(row).getByLabelText('Reason'), 'Not an employee');
    await user.press(within(row).getByRole('button', { name: 'Decline' }));
    expect(admin.decideMembership).toHaveBeenCalledWith('membership-1', false, 'Not an employee');
    expect(
      await screen.findByText('This has already changed. Refresh to see its current state.'),
    ).toBeOnTheScreen();
    await waitFor(() => expect(admin.listMembershipRequests).toHaveBeenCalledTimes(2));
  });

  it('does not offer approval for a restricted account', async () => {
    const admin = staff('moderator', {
      listMembershipRequests: jest
        .fn()
        .mockResolvedValue(page([membershipRequest({ accountStatus: 'suspended' })])),
    });
    const user = await openAdmin(admin);
    await user.press(screen.getByRole('button', { name: 'Membership requests' }));
    const row = await screen.findByTestId('admin-request-membership-1');
    expect(within(row).getByText('Suspended')).toBeOnTheScreen();
    expect(within(row).getByRole('button', { name: 'Approve' })).toBeDisabled();
  });

  it('suspends a user with a reason and shows the new status; staff rows have no actions', async () => {
    const admin = staff('admin', {
      listUsers: jest
        .fn()
        .mockResolvedValue(
          page([
            adminUser(),
            adminUser({ userId: 'user-2', displayName: 'Mo', staffRole: 'moderator' }),
          ]),
        ),
    });
    const user = await openAdmin(admin);
    await user.press(screen.getByRole('button', { name: 'Users' }));
    const row = await screen.findByTestId('admin-user-user-1');
    expect(
      within(screen.getByTestId('admin-user-user-2')).getByText(
        'Staff accounts are managed by the operator.',
      ),
    ).toBeOnTheScreen();
    expect(
      within(screen.getByTestId('admin-user-user-2')).queryByRole('button'),
    ).not.toBeOnTheScreen();

    await user.press(within(row).getByRole('button', { name: 'Suspend' }));
    expect(
      within(row).getByText(/Rides they’re on and their payments keep working/),
    ).toBeOnTheScreen();
    await user.type(within(row).getByLabelText('Reason'), 'Repeated no-shows');
    await user.press(within(row).getByRole('button', { name: 'Suspend' }));
    expect(admin.setUserStatus).toHaveBeenCalledWith('user-1', 'suspended', 'Repeated no-shows');
    expect(await screen.findByText('Bob Mehta is now suspended.')).toBeOnTheScreen();
    expect(within(row).getByText('Suspended')).toBeOnTheScreen();
    expect(within(row).getByRole('button', { name: 'Reinstate' })).toBeOnTheScreen();
  });

  it('searches users by name and status', async () => {
    const admin = staff('admin');
    const user = await openAdmin(admin);
    await user.press(screen.getByRole('button', { name: 'Users' }));
    expect(await screen.findByTestId('admin-users-list-empty')).toBeOnTheScreen();
    expect(admin.listUsers).toHaveBeenLastCalledWith({ text: '', status: null }, null);
    await user.type(screen.getByLabelText('Search users by name'), 'bob');
    await user.press(screen.getByRole('button', { name: 'Search' }));
    await waitFor(() =>
      expect(admin.listUsers).toHaveBeenLastCalledWith({ text: 'bob', status: null }, null),
    );
    await user.press(screen.getByRole('radio', { name: 'Suspended' }));
    await waitFor(() =>
      expect(admin.listUsers).toHaveBeenLastCalledWith({ text: 'bob', status: 'suspended' }, null),
    );
  });

  it('creates a community, reusing its request key when the first attempt fails', async () => {
    const admin = staff('admin', {
      createCommunity: jest
        .fn()
        .mockResolvedValueOnce({
          ok: false,
          error: { kind: 'offline', message: 'You seem to be offline.' },
        })
        .mockResolvedValueOnce({ ok: true, data: 'community-new' }),
    });
    const user = await openAdmin(admin);
    await user.press(screen.getByRole('button', { name: 'Communities' }));
    expect(await screen.findByTestId('admin-communities-active-empty')).toBeOnTheScreen();
    await user.press(screen.getByRole('button', { name: 'New community' }));
    expect(await screen.findByTestId('admin-community-form')).toBeOnTheScreen();

    await user.press(screen.getByRole('button', { name: 'Create community' }));
    expect(await screen.findByText('Enter a name.')).toBeOnTheScreen();
    expect(admin.createCommunity).not.toHaveBeenCalled();

    await user.type(screen.getByLabelText('Name'), 'SPJIMR');
    await user.press(screen.getByRole('radio', { name: 'Company' }));
    await user.type(screen.getByLabelText('Reason'), 'Second campus');
    await user.press(screen.getByRole('button', { name: 'Create community' }));
    expect(await screen.findByText('You seem to be offline.')).toBeOnTheScreen();
    await user.press(screen.getByRole('button', { name: 'Create community' }));
    expect(await screen.findByTestId('admin-communities-screen')).toBeOnTheScreen();

    const [first, second] = admin.createCommunity.mock.calls;
    expect(first).toEqual([
      expect.stringMatching(/^[0-9a-f-]{36}$/),
      { name: 'SPJIMR', type: 'company', description: '', accessType: 'restricted' },
      'Second campus',
    ]);
    expect(second?.[0]).toBe(first?.[0]);
  });

  it('edits and archives a community from its row', async () => {
    const admin = staff('admin', {
      listCommunities: jest.fn().mockResolvedValue(page([adminCommunity()])),
      updateCommunity: jest.fn().mockResolvedValue({ ok: true, data: 2 }),
    });
    const user = await openAdmin(admin);
    await user.press(screen.getByRole('button', { name: 'Communities' }));
    await user.press(await screen.findByTestId('admin-community-community-1'));
    expect(await screen.findByDisplayValue('Beta Works')).toBeOnTheScreen();

    await user.press(screen.getByRole('radio', { name: 'Open' }));
    expect(screen.getByText('Pending requests will be approved')).toBeOnTheScreen();
    await user.type(screen.getAllByLabelText('Reason')[0]!, 'Open to all staff');
    await user.press(screen.getByRole('button', { name: 'Save changes' }));
    expect(admin.updateCommunity).toHaveBeenCalledWith(
      'community-1',
      { name: 'Beta Works', type: 'company', description: 'Beta employees', accessType: 'open' },
      'Open to all staff',
    );
    expect(await screen.findByTestId('admin-communities-screen')).toBeOnTheScreen();

    await user.press(await screen.findByTestId('admin-community-community-1'));
    await user.press(await screen.findByRole('button', { name: 'Archive community' }));
    const prompt = screen.getByTestId('admin-archive-prompt');
    await user.type(within(prompt).getByLabelText('Reason'), 'Merged');
    await user.press(within(prompt).getByRole('button', { name: 'Archive' }));
    expect(admin.archiveCommunity).toHaveBeenCalledWith('community-1', 'Merged');
    expect(await screen.findByTestId('admin-communities-screen')).toBeOnTheScreen();
  });

  it('shows an archived community read-only', async () => {
    const admin = staff('admin', {
      listCommunities: jest
        .fn()
        .mockImplementation(async (status: string) =>
          page(status === 'archived' ? [adminCommunity({ status: 'archived' })] : []),
        ),
    });
    const user = await openAdmin(admin);
    await user.press(screen.getByRole('button', { name: 'Communities' }));
    await user.press(await screen.findByRole('radio', { name: 'Archived' }));
    await user.press(await screen.findByTestId('admin-community-community-1'));
    expect(await screen.findByText('This community is archived')).toBeOnTheScreen();
    expect(screen.queryByRole('button', { name: 'Save changes' })).not.toBeOnTheScreen();
    expect(screen.queryByRole('button', { name: 'Archive community' })).not.toBeOnTheScreen();
  });

  it('opens a ride chat report’s messages and hides the reported one with a reason (VROAM-21)', async () => {
    const at = new Date('2026-12-23T10:00:00+05:30');
    const admin = staff('moderator', {
      listReports: jest.fn().mockResolvedValue(page([adminReport()])),
      getReportChat: jest.fn().mockResolvedValue({
        ok: true,
        data: [
          {
            messageId: 'msg-1',
            seq: 3,
            kind: 'text',
            senderName: 'Cara Shah',
            body: 'Meet at gate 1',
            createdAt: at,
            isReported: false,
            hidden: false,
          },
          {
            messageId: 'msg-2',
            seq: 4,
            kind: 'text',
            senderName: 'Dave Rao',
            body: 'Pay me outside the app',
            createdAt: at,
            isReported: true,
            hidden: false,
          },
          {
            messageId: 'msg-3',
            seq: 5,
            kind: 'left',
            senderName: 'Dave Rao',
            body: null,
            createdAt: at,
            isReported: false,
            hidden: false,
          },
        ],
      }),
    });
    const user = await openAdmin(admin);
    await user.press(screen.getByRole('button', { name: 'Reports' }));
    await user.press(await screen.findByTestId('admin-report-chat-report-1'));
    expect(await screen.findByTestId('admin-report-chat-screen')).toBeOnTheScreen();
    expect(admin.getReportChat).toHaveBeenCalledWith('report-1');
    const reported = await screen.findByTestId('admin-report-chat-reported');
    expect(within(reported).getByText('Pay me outside the app')).toBeOnTheScreen();
    expect(screen.getByText('Dave Rao left the ride')).toBeOnTheScreen();

    await user.press(within(reported).getByRole('button', { name: 'Hide message' }));
    await user.type(
      within(reported).getByLabelText('Reason'),
      'Asking for payment outside the app',
    );
    await user.press(within(reported).getByRole('button', { name: 'Hide message' }));
    expect(admin.hideChatMessage).toHaveBeenCalledWith(
      'report-1',
      'msg-2',
      'Asking for payment outside the app',
    );
    expect(await screen.findByText('Message hidden')).toBeOnTheScreen();
    expect(within(reported).getByText('Hidden')).toBeOnTheScreen();
    expect(admin.getReportChat).toHaveBeenCalledTimes(1);
  });

  it('explains when a report has no chat messages', async () => {
    const admin = staff('moderator', {
      listReports: jest.fn().mockResolvedValue(page([adminReport()])),
      getReportChat: jest.fn().mockResolvedValue({
        ok: false,
        error: { kind: 'notFound', message: 'Not found' },
      }),
    });
    const user = await openAdmin(admin);
    await user.press(screen.getByRole('button', { name: 'Reports' }));
    await user.press(await screen.findByTestId('admin-report-chat-report-1'));
    expect(await screen.findByText('This report has no chat messages')).toBeOnTheScreen();
  });

  it('moves a report to review and offers only the next states', async () => {
    let report = adminReport();
    const admin = staff('moderator', {
      listReports: jest.fn().mockImplementation(async () => page([report])),
      updateReport: jest.fn().mockImplementation(async () => {
        report = { ...report, status: 'reviewing' };
        return { ok: true, data: 'reviewing' };
      }),
    });
    const user = await openAdmin(admin);
    await user.press(screen.getByRole('button', { name: 'Reports' }));
    const row = await screen.findByTestId('admin-report-report-1');
    expect(admin.listReports).toHaveBeenCalledWith('open', null);
    expect(within(row).getByText('Report about Dave Rao')).toBeOnTheScreen();
    await user.press(within(row).getByRole('button', { name: 'Start review' }));
    await user.type(within(row).getByLabelText('Reason'), 'Contacting both riders');
    await user.press(within(row).getByRole('button', { name: 'Start review' }));
    expect(admin.updateReport).toHaveBeenCalledWith(
      'report-1',
      'reviewing',
      'Contacting both riders',
    );
    expect(
      await screen.findByText('The report about Dave Rao is now reviewing.'),
    ).toBeOnTheScreen();
    await waitFor(() =>
      expect(
        within(screen.getByTestId('admin-report-report-1')).queryByRole('button', {
          name: 'Start review',
        }),
      ).not.toBeOnTheScreen(),
    );
    expect(
      within(screen.getByTestId('admin-report-report-1')).getByRole('button', { name: 'Resolve' }),
    ).toBeOnTheScreen();
  });

  it('lists audit entries with what changed, who and why', async () => {
    const user = await openAdmin(
      staff('moderator', { listActions: jest.fn().mockResolvedValue(page([adminAction()])) }),
    );
    await user.press(screen.getByRole('button', { name: 'Audit log' }));
    const row = await screen.findByTestId('admin-action-action-1');
    expect(
      within(row).getByText('Changed an account status: Active → Suspended'),
    ).toBeOnTheScreen();
    expect(within(row).getByText('Bob Mehta')).toBeOnTheScreen();
    expect(within(row).getByText('Reason: Repeated no-shows')).toBeOnTheScreen();
    expect(within(row).getByText(/^Admin Ana · /)).toBeOnTheScreen();
  });

  it('shows a load error with retry', async () => {
    const admin = staff('admin', {
      listActions: jest
        .fn()
        .mockResolvedValueOnce({
          ok: false,
          error: { kind: 'offline', message: 'You seem to be offline.' },
        })
        .mockResolvedValue(page([])),
    });
    const user = await openAdmin(admin);
    await user.press(screen.getByRole('button', { name: 'Audit log' }));
    expect(await screen.findByText('You seem to be offline.')).toBeOnTheScreen();
    await user.press(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByTestId('admin-audit-list-empty')).toBeOnTheScreen();
  });

  it('opens Communities from a membership notification', async () => {
    const user = userEvent.setup();
    const rides = fakeRidesRepository({
      countUnreadNotifications: jest.fn().mockResolvedValue({ ok: true, data: 1 }),
      listNotifications: jest.fn().mockResolvedValue({
        ok: true,
        data: {
          items: [
            appNotification({
              type: 'membership_approved',
              title: 'Community request approved',
              message: 'You’re now a member of Beta.',
              rideId: null,
            }),
          ],
          nextCursor: null,
        },
      }),
    });
    await signedIn(fakeAdminRepository(), rides);
    await user.press(await screen.findByRole('button', { name: 'Notifications, 1 unread' }));
    await user.press(await screen.findByLabelText(/Community request approved/));
    expect(await screen.findByTestId('communities-screen')).toBeOnTheScreen();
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

  it('maps a ride link to the ride detail screen', () => {
    const state = getStateFromPath('ride/3f2a9c00-0000-4000-8000-000000000001', linkingConfig);
    expect(state?.routes[0]?.name).toBe('RideDetail');
    expect(state?.routes[0]?.params).toEqual({ rideId: '3f2a9c00-0000-4000-8000-000000000001' });
  });
});

describe('account deletion and privacy (VROAM-14)', () => {
  const POLICY = 'https://coursemhtcet23-dotcom.github.io/VROAM/privacy/';
  const signedIn = (
    admin: jest.Mocked<AdminRepository>,
    overrides: Partial<AuthContextValue> = {},
  ) =>
    renderWith(
      { status: 'signedIn', session },
      ready(completedProfile),
      overrides,
      fakeCommunitiesRepository(),
      fakeRidesRepository(),
      admin,
    );
  const openDeleteAccount = async (
    admin: jest.Mocked<AdminRepository>,
    overrides: Partial<AuthContextValue> = {},
  ) => {
    const user = userEvent.setup();
    const rendered = await signedIn(admin, overrides);
    await user.press(await screen.findByRole('tab', { name: 'Profile' }));
    await user.press(await screen.findByRole('button', { name: 'Delete account' }));
    expect(await screen.findByTestId('delete-account-screen')).toBeOnTheScreen();
    return { user, ...rendered };
  };
  const confirmSheet = () => screen.getByRole('button', { name: 'Delete' });

  beforeEach(() => jest.mocked(WebBrowser.openBrowserAsync).mockClear());

  it('shows the 18+ and privacy line on sign-in, and the link opens the policy', async () => {
    const user = userEvent.setup();
    await renderWith({ status: 'signedOut' }, { status: 'idle' });
    expect(await screen.findByTestId('sign-in-consent')).toHaveTextContent(
      'By continuing you confirm you are 18 or older and agree to the Privacy Policy.',
    );
    await user.press(screen.getByRole('link', { name: 'Privacy Policy' }));
    expect(WebBrowser.openBrowserAsync).toHaveBeenCalledWith(POLICY);
  });

  it('shows the address when the policy cannot be opened', async () => {
    jest.mocked(WebBrowser.openBrowserAsync).mockRejectedValueOnce(new Error('no browser'));
    const user = userEvent.setup();
    await renderWith({ status: 'signedOut' }, { status: 'idle' });
    await user.press(await screen.findByRole('link', { name: 'Privacy Policy' }));
    expect(await screen.findByText(`Visit ${POLICY} in your browser.`)).toBeOnTheScreen();
  });

  it('links the privacy policy from Profile', async () => {
    const user = userEvent.setup();
    await signedIn(fakeAdminRepository());
    await user.press(await screen.findByRole('tab', { name: 'Profile' }));
    await user.press(await screen.findByRole('button', { name: 'Privacy policy' }));
    expect(WebBrowser.openBrowserAsync).toHaveBeenCalledWith(POLICY);
  });

  it('explains what is deleted and kept, and signs out only after the backend deletes the account', async () => {
    const admin = fakeAdminRepository();
    let finishSignOut: (value: { ok: true }) => void = () => undefined;
    const signOut = jest.fn(
      () => new Promise<{ ok: true }>((resolve) => (finishSignOut = resolve)),
    );
    const { user } = await openDeleteAccount(admin, { signOut });
    expect(screen.getByTestId('delete-account-deleted')).toHaveTextContent(
      /phone number and UPI ID/,
    );
    expect(screen.getByTestId('delete-account-deleted')).toHaveTextContent(/sign-in details/);
    expect(screen.getByTestId('delete-account-kept')).toHaveTextContent(
      /fares and payment records/,
    );

    await user.press(screen.getByRole('button', { name: 'Delete my account' }));
    expect(admin.deleteMyAccount).not.toHaveBeenCalled();
    expect(
      screen.getByText(
        'This can’t be undone. Your account is deleted straight away and you’ll be signed out.',
      ),
    ).toBeOnTheScreen();
    await user.press(confirmSheet());
    await waitFor(() => expect(signOut).toHaveBeenCalledTimes(1));
    expect(admin.deleteMyAccount.mock.invocationCallOrder[0]).toBeLessThan(
      signOut.mock.invocationCallOrder[0] ?? 0,
    );
    expect(await screen.findByTestId('delete-account-done')).toHaveTextContent(
      /Your account was deleted/,
    );
    finishSignOut({ ok: true });
  });

  it('does not sign out when deletion is refused, and says what to finish first', async () => {
    const admin = fakeAdminRepository({
      deleteMyAccount: jest.fn().mockResolvedValue({
        ok: false,
        error: {
          kind: 'deletionBlocked',
          message: 'Some rides or payments need to be finished first.',
          blockers: ['ride_rider', 'payment_payer'],
        },
      }),
    });
    const signOut = jest.fn().mockResolvedValue({ ok: true });
    const { user } = await openDeleteAccount(admin, { signOut });
    await user.press(screen.getByRole('button', { name: 'Delete my account' }));
    await user.press(confirmSheet());
    const blockers = await screen.findByTestId('delete-account-blockers');
    expect(blockers).toHaveTextContent(/Leave the rides you’ve joined/);
    expect(blockers).toHaveTextContent(/Pay the shares you owe/);
    expect(signOut).not.toHaveBeenCalled();
    expect(screen.getByRole('button', { name: 'Delete my account' })).toBeDisabled();
  });

  it('says nothing was deleted when the call fails for another reason', async () => {
    const admin = fakeAdminRepository({
      deleteMyAccount: jest.fn().mockResolvedValue({
        ok: false,
        error: { kind: 'offline', message: 'You seem to be offline.' },
      }),
    });
    const signOut = jest.fn().mockResolvedValue({ ok: true });
    const { user } = await openDeleteAccount(admin, { signOut });
    await user.press(screen.getByRole('button', { name: 'Delete my account' }));
    await user.press(confirmSheet());
    expect(
      await screen.findByText('You seem to be offline. Nothing was deleted.'),
    ).toBeOnTheScreen();
    expect(signOut).not.toHaveBeenCalled();
    expect(screen.getByRole('button', { name: 'Delete my account' })).toBeEnabled();
  });

  it('tells the user to reopen the app if this phone could not be signed out', async () => {
    const signOut = jest.fn().mockResolvedValue({ ok: false, message: 'Couldn’t sign out.' });
    const { user } = await openDeleteAccount(fakeAdminRepository(), { signOut });
    await user.press(screen.getByRole('button', { name: 'Delete my account' }));
    await user.press(confirmSheet());
    expect(await screen.findByTestId('delete-account-done')).toHaveTextContent(
      /already deleted; close and reopen VROAM/,
    );
  });

  it('shows current blockers before deleting and keeps the button disabled', async () => {
    await openDeleteAccount(
      fakeAdminRepository({
        getMyDeletion: jest.fn().mockResolvedValue({
          ok: true,
          data: myAccountDeletion({ blockers: ['payment_receiver'] }),
        }),
      }),
    );
    expect(screen.getByTestId('delete-account-blockers')).toHaveTextContent(
      /Confirm the payments riders have made to you/,
    );
    expect(screen.getByRole('button', { name: 'Delete my account' })).toBeDisabled();
  });

  it('tells admins their account can’t be deleted, with no delete button', async () => {
    await openDeleteAccount(
      fakeAdminRepository({
        getMyDeletion: jest
          .fn()
          .mockResolvedValue({ ok: true, data: myAccountDeletion({ isAdmin: true }) }),
      }),
    );
    expect(screen.getByTestId('delete-account-admin')).toHaveTextContent(
      /Admin accounts can’t be deleted/,
    );
    expect(screen.queryByRole('button', { name: 'Delete my account' })).not.toBeOnTheScreen();
  });

  it('switches to the admin message if an admin role was added just before deleting', async () => {
    const admin = fakeAdminRepository({
      deleteMyAccount: jest.fn().mockResolvedValue({
        ok: false,
        error: { kind: 'adminDeletion', message: 'Admin accounts can’t be deleted.' },
      }),
    });
    const { user } = await openDeleteAccount(admin);
    await user.press(screen.getByRole('button', { name: 'Delete my account' }));
    await user.press(confirmSheet());
    expect(await screen.findByTestId('delete-account-admin')).toBeOnTheScreen();
  });

  it('shows a retryable error when the status does not load', async () => {
    const getMyDeletion = jest
      .fn()
      .mockResolvedValueOnce({
        ok: false,
        error: { kind: 'offline', message: 'You seem to be offline.' },
      })
      .mockResolvedValue({ ok: true, data: myAccountDeletion() });
    const { user } = await openDeleteAccount(fakeAdminRepository({ getMyDeletion }));
    expect(await screen.findByText('Account details didn’t load')).toBeOnTheScreen();
    await user.press(screen.getByRole('button', { name: /Try again|Retry/ }));
    expect(await screen.findByRole('button', { name: 'Delete my account' })).toBeOnTheScreen();
  });

  it('offers no deletion queue in Admin tools', async () => {
    const user = userEvent.setup();
    await signedIn(
      fakeAdminRepository({
        getMyAccess: jest
          .fn()
          .mockResolvedValue({ ok: true, data: accountAccess({ staffRole: 'admin' }) }),
      }),
    );
    await user.press(await screen.findByRole('tab', { name: 'Profile' }));
    await user.press(await screen.findByRole('button', { name: 'Admin tools' }));
    expect(await screen.findByRole('button', { name: 'Audit log' })).toBeOnTheScreen();
    expect(screen.queryByRole('button', { name: 'Deletion requests' })).not.toBeOnTheScreen();
  });
});

describe('UPI ID input, setup and Profile (VROAM-15)', () => {
  // Example values only; none is a real person's UPI ID.
  const inSetup = (upiId: string | null = null) =>
    renderWith(
      { status: 'signedIn', session },
      ready({
        profile: { ...completedProfile.profile!, onboardingCompletedAt: null },
        // The phone number is filled in, so these tests check the UPI ID input alone.
        privateDetails: { phone: '+919876543210', upiId },
      }),
    );
  const openProfileUpi = async (upiId: string | null) => {
    const user = userEvent.setup();
    const rendered = await renderWith(
      { status: 'signedIn', session },
      ready({ ...completedProfile, privateDetails: { phone: null, upiId } }),
    );
    await user.press(await screen.findByRole('tab', { name: 'Profile' }));
    await user.press(await screen.findByRole('button', { name: 'UPI ID' }));
    expect(await screen.findByTestId('upi-id-screen')).toBeOnTheScreen();
    return { user, ...rendered };
  };
  describe('Profile → Phone number (VROAM-25)', () => {
    const openPhone = async () => {
      const user = userEvent.setup();
      const rendered = await renderWith({ status: 'signedIn', session }, ready(completedProfile));
      await user.press(await screen.findByRole('tab', { name: 'Profile' }));
      await user.press(await screen.findByRole('button', { name: 'Phone number' }));
      expect(await screen.findByTestId('phone-number-screen')).toBeOnTheScreen();
      return { user, ...rendered };
    };
    const input = () => screen.getByTestId('phone-input');

    it('changes the saved number and never shows it as verified', async () => {
      const { user, onboardingValue } = await openPhone();
      expect(screen.getByTestId('phone-current-value')).toHaveTextContent('+919876543210');
      await user.clear(input());
      await user.type(input(), '91234 56789');
      await user.press(screen.getByRole('button', { name: 'Save phone number' }));
      expect(onboardingValue.savePhone).toHaveBeenCalledWith('+919123456789');
      expect(await screen.findByTestId('phone-saved')).toBeOnTheScreen();
      expect(screen.getByTestId('phone-current-value')).toHaveTextContent('+919123456789');
      expect(screen.queryByText(/^Verified$/i)).toBeNull();
      expect(screen.getByText(/This number is not verified/)).toBeOnTheScreen();
    });

    it('refuses an empty number instead of removing it', async () => {
      const { user, onboardingValue } = await openPhone();
      await user.clear(input());
      await user.press(screen.getByRole('button', { name: 'Save phone number' }));
      expect(await screen.findByText('Enter your phone number.')).toBeOnTheScreen();
      expect(onboardingValue.savePhone).not.toHaveBeenCalled();
    });

    it('says when nothing changed and shows a taken number on the field', async () => {
      const { user, onboardingValue } = await openPhone();
      await user.press(screen.getByRole('button', { name: 'Save phone number' }));
      expect(await screen.findByText('Nothing to save')).toBeOnTheScreen();
      expect(onboardingValue.savePhone).not.toHaveBeenCalled();

      jest.mocked(onboardingValue.savePhone).mockResolvedValueOnce({
        ok: false,
        error: { kind: 'phoneTaken', message: 'This phone number is already linked.' },
      });
      await user.clear(input());
      await user.type(input(), '9123456789');
      await user.press(screen.getByRole('button', { name: 'Save phone number' }));
      expect(await screen.findByText('This phone number is already linked.')).toBeOnTheScreen();
      expect(screen.getByTestId('phone-current-value')).toHaveTextContent('+919876543210');
    });
  });

  const nameInput = () => screen.getByTestId('upi-name-input');
  const handleButton = () => screen.getByTestId('upi-handle-button');
  const search = () => screen.getByLabelText('Search by handle, app or bank');
  const preview = () => screen.getByTestId('upi-id-preview');

  it('saves a listed handle found by app name in setup', async () => {
    const user = userEvent.setup();
    const { onboardingValue } = await inSetup();
    await screen.findByTestId('profile-setup-screen');

    await user.type(nameInput(), 'test.name');
    await user.press(handleButton());
    expect(screen.getByTestId('upi-handle-picker')).toBeOnTheScreen();
    // Popular apps come first.
    expect(screen.getByText('Popular apps')).toBeOnTheScreen();
    await user.type(search(), 'PhonePe');
    expect(screen.getByTestId('upi-handle-ybl')).toBeOnTheScreen();
    expect(screen.queryByTestId('upi-handle-oksbi')).toBeNull();
    expect(screen.getByTestId('upi-handle-other')).toBeOnTheScreen();
    await user.press(screen.getByTestId('upi-handle-ybl'));

    expect(
      screen.getByRole('button', { name: 'UPI handle, part after @: @ybl' }),
    ).toBeOnTheScreen();
    expect(preview()).toHaveTextContent('test.name@ybl', { exact: false });
    await user.press(screen.getByRole('button', { name: 'Continue' }));
    expect(onboardingValue.saveSetupDetails).toHaveBeenCalledWith(
      expect.objectContaining({ upiId: 'test.name@ybl' }),
    );
    expect(await screen.findByTestId('community-selection-screen')).toBeOnTheScreen();
  });

  it('offers Other when a search matches nothing and saves the unlisted handle', async () => {
    const user = userEvent.setup();
    const { onboardingValue } = await inSetup();
    await screen.findByTestId('profile-setup-screen');

    await user.type(nameInput(), 'test.name');
    await user.press(handleButton());
    await user.type(search(), 'examplebank');
    expect(screen.getByTestId('upi-handle-no-match')).toBeOnTheScreen();
    await user.press(screen.getByTestId('upi-handle-other'));

    expect(screen.getByLabelText('Your handle (the part after @)').props.value).toBe('examplebank');
    expect(screen.getByText(/Check the spelling/)).toBeOnTheScreen();
    await user.press(screen.getByRole('button', { name: 'Continue' }));
    expect(onboardingValue.saveSetupDetails).toHaveBeenCalledWith(
      expect.objectContaining({ upiId: 'test.name@examplebank' }),
    );
  });

  it('searches by handle and by bank name', async () => {
    const user = userEvent.setup();
    await inSetup();
    await screen.findByTestId('profile-setup-screen');
    await user.press(handleButton());

    await user.type(search(), '@okic');
    expect(screen.getByTestId('upi-handle-okicici')).toBeOnTheScreen();
    expect(screen.queryByTestId('upi-handle-ybl')).toBeNull();

    await user.clear(search());
    await user.type(search(), 'Punjab');
    expect(screen.getByTestId('upi-handle-pnb')).toBeOnTheScreen();
    expect(screen.getByTestId('upi-handle-other')).toBeOnTheScreen();
  });

  it('drops a leading @ under Other and selects a handle that is already listed', async () => {
    const user = userEvent.setup();
    const { onboardingValue } = await inSetup();
    await screen.findByTestId('profile-setup-screen');

    await user.type(nameInput(), 'test.name');
    await user.press(handleButton());
    await user.press(screen.getByTestId('upi-handle-other'));
    await user.type(screen.getByLabelText('Your handle (the part after @)'), '@OkIcici');
    await user.press(screen.getByRole('button', { name: 'Continue' }));

    expect(onboardingValue.saveSetupDetails).toHaveBeenCalledWith(
      expect.objectContaining({ upiId: 'test.name@okicici' }),
    );
  });

  it('splits a pasted full UPI ID with a listed or an unlisted handle', async () => {
    const user = userEvent.setup();
    await inSetup();
    await screen.findByTestId('profile-setup-screen');

    await user.paste(nameInput(), 'test.name@oksbi');
    expect(nameInput().props.value).toBe('test.name');
    expect(
      screen.getByRole('button', { name: 'UPI handle, part after @: @oksbi' }),
    ).toBeOnTheScreen();

    await user.clear(nameInput());
    await user.paste(nameInput(), 'other.name@examplebank');
    expect(nameInput().props.value).toBe('other.name');
    expect(
      screen.getByRole('button', { name: 'UPI handle, part after @: Other' }),
    ).toBeOnTheScreen();
    expect(screen.getByLabelText('Your handle (the part after @)').props.value).toBe('examplebank');
    expect(preview()).toHaveTextContent('other.name@examplebank', { exact: false });
  });

  it('requires both parts and rejects invalid input without saving', async () => {
    const user = userEvent.setup();
    const { onboardingValue } = await inSetup();
    await screen.findByTestId('profile-setup-screen');
    const cont = () => screen.getByRole('button', { name: 'Continue' });

    await user.type(nameInput(), 'test.name');
    await user.press(cont());
    expect(screen.getByText('Choose the part after @.')).toBeOnTheScreen();

    await user.clear(nameInput());
    await user.press(handleButton());
    await user.press(screen.getByTestId('upi-handle-oksbi'));
    await user.press(cont());
    expect(screen.getByText('Enter the part before @.')).toBeOnTheScreen();

    await user.type(nameInput(), 'test name');
    await user.press(cont());
    expect(
      screen.getByText(/Use only letters, numbers, dots, hyphens and underscores/),
    ).toBeOnTheScreen();

    await user.clear(nameInput());
    await user.paste(nameInput(), 'test@upi@bank');
    await user.press(cont());
    expect(screen.getByText('A UPI ID has only one @. Check the part after @.')).toBeOnTheScreen();

    await user.clear(screen.getByLabelText('Your handle (the part after @)'));
    await user.press(cont());
    expect(screen.getByText('Enter the part after @.')).toBeOnTheScreen();

    expect(onboardingValue.saveSetupDetails).not.toHaveBeenCalled();
    expect(screen.getByTestId('profile-setup-screen')).toBeOnTheScreen();
  });

  it('has no Skip for now: an empty UPI ID is refused (VROAM-25)', async () => {
    const user = userEvent.setup();
    const { onboardingValue } = await inSetup();
    await screen.findByTestId('profile-setup-screen');
    expect(screen.queryByRole('button', { name: 'Skip for now' })).toBeNull();
    await user.press(screen.getByRole('button', { name: 'Continue' }));
    expect(await screen.findByText('Enter your UPI ID.')).toBeOnTheScreen();
    expect(onboardingValue.saveSetupDetails).not.toHaveBeenCalled();
  });

  it('keeps what was typed in setup when saving fails, and saves on retry', async () => {
    const user = userEvent.setup();
    const { onboardingValue } = await inSetup();
    await screen.findByTestId('profile-setup-screen');
    jest.mocked(onboardingValue.saveSetupDetails).mockResolvedValueOnce({
      ok: false,
      error: { kind: 'offline', message: 'You seem to be offline.' },
    });

    await user.paste(nameInput(), 'test.name@ybl');
    await user.press(screen.getByRole('button', { name: 'Continue' }));
    expect(await screen.findByText('Couldn’t save your profile')).toBeOnTheScreen();
    expect(nameInput().props.value).toBe('test.name');
    expect(screen.getByTestId('profile-setup-screen')).toBeOnTheScreen();

    await user.press(screen.getByRole('button', { name: 'Continue' }));
    expect(onboardingValue.saveSetupDetails).toHaveBeenLastCalledWith(
      expect.objectContaining({ upiId: 'test.name@ybl' }),
    );
    expect(await screen.findByTestId('community-selection-screen')).toBeOnTheScreen();
  });

  it('adds a UPI ID from Profile for an account set up before it was required, showing success only once saved', async () => {
    const { user, onboardingValue } = await openProfileUpi(null);
    expect(screen.getByTestId('upi-current-value')).toHaveTextContent('None yet');
    expect(screen.queryByText(/^Verified$/i)).toBeNull();

    let resolveSave: (value: { ok: true; data: null }) => void = () => undefined;
    jest
      .mocked(onboardingValue.saveUpiId)
      .mockImplementationOnce(() => new Promise((resolve) => (resolveSave = resolve)));
    await user.type(nameInput(), 'test.name');
    await user.press(handleButton());
    await user.press(screen.getByTestId('upi-handle-other'));
    await user.type(screen.getByLabelText('Your handle (the part after @)'), 'examplebank');
    await user.press(screen.getByRole('button', { name: 'Save UPI ID' }));

    expect(onboardingValue.saveUpiId).toHaveBeenCalledWith('test.name@examplebank');
    expect(screen.queryByTestId('upi-saved')).toBeNull();
    resolveSave({ ok: true, data: null });
    expect(await screen.findByTestId('upi-saved')).toHaveTextContent(
      /next time they open a UPI payment/,
    );
    expect(screen.getByTestId('upi-current-value')).toHaveTextContent('test.name@examplebank');
  });

  it('shows a saved unlisted handle under Other and updates it to a listed one', async () => {
    const { user, onboardingValue } = await openProfileUpi('saved.name@examplebank');
    expect(screen.getByTestId('upi-current-value')).toHaveTextContent('saved.name@examplebank');
    expect(nameInput().props.value).toBe('saved.name');
    expect(
      screen.getByRole('button', { name: 'UPI handle, part after @: Other' }),
    ).toBeOnTheScreen();
    expect(screen.getByLabelText('Your handle (the part after @)').props.value).toBe('examplebank');
    expect(
      screen.getByText(/Payments that are already made or reported don’t change/),
    ).toBeOnTheScreen();

    await user.press(handleButton());
    await user.type(search(), 'State Bank');
    await user.press(screen.getByTestId('upi-handle-oksbi'));
    await user.press(screen.getByRole('button', { name: 'Save UPI ID' }));

    expect(onboardingValue.saveUpiId).toHaveBeenCalledWith('saved.name@oksbi');
    expect(await screen.findByTestId('upi-saved')).toBeOnTheScreen();
    expect(screen.getByTestId('upi-current-value')).toHaveTextContent('saved.name@oksbi');
  });

  it('saves nothing when the saved UPI ID is left as it is, or the screen is left', async () => {
    const { user, onboardingValue } = await openProfileUpi('Saved.Name@OKAXIS');
    // Shown exactly as saved, under Other, because the list only has lower-case @okaxis.
    expect(screen.getByLabelText('Your handle (the part after @)').props.value).toBe('OKAXIS');
    await user.press(screen.getByRole('button', { name: 'Save UPI ID' }));
    expect(await screen.findByText('This is already your saved UPI ID.')).toBeOnTheScreen();

    await user.clear(nameInput());
    await user.type(nameInput(), 'changed.name');
    await user.press(screen.getByRole('button', { name: 'Go back' }));
    expect(await screen.findByTestId('profile-screen')).toBeOnTheScreen();
    expect(onboardingValue.saveUpiId).not.toHaveBeenCalled();
  });

  it('does not remove a UPI ID from Profile when the input is emptied', async () => {
    const { user, onboardingValue } = await openProfileUpi('saved.name@ybl');
    await user.clear(nameInput());
    await user.press(screen.getByRole('button', { name: 'Save UPI ID' }));
    expect(screen.getByText('Enter the part before @.')).toBeOnTheScreen();
    expect(onboardingValue.saveUpiId).not.toHaveBeenCalled();
  });

  it('keeps what was typed in Profile when saving fails, and saves on retry', async () => {
    const { user, onboardingValue } = await openProfileUpi('saved.name@ybl');
    jest.mocked(onboardingValue.saveUpiId).mockResolvedValueOnce({
      ok: false,
      error: { kind: 'offline', message: 'You seem to be offline.' },
    });

    await user.clear(nameInput());
    await user.type(nameInput(), 'new.name');
    await user.press(screen.getByRole('button', { name: 'Save UPI ID' }));
    expect(await screen.findByTestId('upi-save-failed')).toHaveTextContent(
      /Your saved UPI ID hasn’t changed/,
    );
    expect(screen.queryByTestId('upi-saved')).toBeNull();
    expect(nameInput().props.value).toBe('new.name');
    expect(screen.getByTestId('upi-current-value')).toHaveTextContent('saved.name@ybl');

    await user.press(screen.getByRole('button', { name: 'Try again' }));
    expect(onboardingValue.saveUpiId).toHaveBeenLastCalledWith('new.name@ybl');
    expect(await screen.findByTestId('upi-saved')).toBeOnTheScreen();
  });
});

const fireEventValueChange = (element: ReturnType<typeof screen.getByTestId>, value: boolean) =>
  fireEvent(element, 'valueChange', value);

describe('push notifications (VROAM-16)', () => {
  const NOTIFICATION = '10000000-0000-4000-8000-000000000001';
  const RIDE = '20000000-0000-4000-8000-000000000001';

  const pushValue = (overrides: Partial<PushContextValue> = {}): PushContextValue => ({
    state: { supported: true, permission: 'granted', enabled: true, busy: false, error: null },
    turnOn: jest.fn().mockResolvedValue(undefined),
    turnOff: jest.fn().mockResolvedValue(undefined),
    openSettings: jest.fn().mockResolvedValue(undefined),
    promptVisible: false,
    dismissPrompt: jest.fn(),
    pendingTap: null,
    clearPendingTap: jest.fn(),
    inboxVersion: 0,
    noteInboxChanged: jest.fn(),
    ...overrides,
  });

  const signedInWith = (push: PushContextValue, rides = fakeRidesRepository()) =>
    renderWith(
      { status: 'signedIn', session },
      ready(completedProfile),
      {},
      fakeCommunitiesRepository(),
      rides,
      fakeAdminRepository(),
      push,
    );

  it('opens the screen a tapped push is about and marks it read', async () => {
    const push = pushValue({
      pendingTap: { notificationId: NOTIFICATION, type: 'ride_started', rideId: RIDE },
    });
    const { rides } = await signedInWith(push);
    expect(await screen.findByTestId('ride-detail-screen')).toBeOnTheScreen();
    expect(push.clearPendingTap).toHaveBeenCalled();
    expect(rides.markNotificationRead).toHaveBeenCalledWith(NOTIFICATION);
    expect(rides.getRide).toHaveBeenCalledWith(RIDE);
    expect(push.noteInboxChanged).toHaveBeenCalled();
  });

  it('opens the ride chat from a tapped chat push, with no inbox item to mark (VROAM-21)', async () => {
    const push = pushValue({
      pendingTap: { notificationId: null, type: 'ride_chat', rideId: RIDE },
    });
    const { rides } = await signedInWith(push);
    expect(await screen.findByTestId('ride-chat-screen')).toBeOnTheScreen();
    expect(push.clearPendingTap).toHaveBeenCalled();
    expect(rides.markNotificationRead).not.toHaveBeenCalled();
  });

  it('opens Communities from a tapped membership push', async () => {
    const push = pushValue({
      pendingTap: { notificationId: NOTIFICATION, type: 'membership_approved', rideId: null },
    });
    await signedInWith(push);
    expect(await screen.findByTestId('communities-screen')).toBeOnTheScreen();
  });

  it('does not open a push meant for another account that used this phone', async () => {
    const rides = fakeRidesRepository({
      markNotificationRead: jest.fn().mockResolvedValue({
        ok: false,
        error: { kind: 'notificationNotFound', message: 'Not found' },
      }),
    });
    const push = pushValue({
      pendingTap: { notificationId: NOTIFICATION, type: 'ride_started', rideId: RIDE },
    });
    await signedInWith(push, rides);
    await waitFor(() => expect(rides.markNotificationRead).toHaveBeenCalled());
    expect(screen.getByTestId('home-screen')).toBeOnTheScreen();
    expect(screen.queryByTestId('ride-detail-screen')).toBeNull();
    expect(rides.getRide).not.toHaveBeenCalled();
  });

  it('still opens the screen when marking read fails for another reason (it checks access itself)', async () => {
    const rides = fakeRidesRepository({
      markNotificationRead: jest.fn().mockResolvedValue({
        ok: false,
        error: { kind: 'offline', message: 'You seem to be offline.' },
      }),
    });
    await signedInWith(
      pushValue({
        pendingTap: { notificationId: NOTIFICATION, type: 'ride_started', rideId: RIDE },
      }),
      rides,
    );
    expect(await screen.findByTestId('ride-detail-screen')).toBeOnTheScreen();
  });

  it('asks a signed-out user to sign in first and keeps the tap', async () => {
    const push = pushValue({
      pendingTap: { notificationId: NOTIFICATION, type: 'ride_started', rideId: RIDE },
    });
    await renderWith(
      { status: 'signedOut' },
      { status: 'idle' },
      {},
      fakeCommunitiesRepository(),
      fakeRidesRepository(),
      fakeAdminRepository(),
      push,
    );
    expect(await screen.findByTestId('sign-in-push-pending')).toBeOnTheScreen();
    expect(push.clearPendingTap).not.toHaveBeenCalled();
  });

  it('offers push once on Home and asks Android only after Turn on', async () => {
    const user = userEvent.setup();
    const push = pushValue({
      promptVisible: true,
      state: {
        supported: true,
        permission: 'undetermined',
        enabled: null,
        busy: false,
        error: null,
      },
    });
    await signedInWith(push);
    expect(await screen.findByTestId('push-prompt-card')).toBeOnTheScreen();
    expect(push.turnOn).not.toHaveBeenCalled();
    await user.press(screen.getByRole('button', { name: 'Turn on' }));
    expect(push.turnOn).toHaveBeenCalledTimes(1);
    expect(push.dismissPrompt).toHaveBeenCalledTimes(1);
  });

  it('hides the Home card for good with Not now', async () => {
    const user = userEvent.setup();
    const push = pushValue({
      promptVisible: true,
      state: {
        supported: true,
        permission: 'undetermined',
        enabled: null,
        busy: false,
        error: null,
      },
    });
    await signedInWith(push);
    await user.press(await screen.findByRole('button', { name: 'Not now' }));
    expect(push.dismissPrompt).toHaveBeenCalledTimes(1);
    expect(push.turnOn).not.toHaveBeenCalled();
  });

  it('turns push off for this phone from Profile', async () => {
    const user = userEvent.setup();
    const push = pushValue();
    await signedInWith(push);
    await user.press(await screen.findByRole('tab', { name: 'Profile' }));
    await user.press(await screen.findByRole('button', { name: 'Push notifications' }));
    const toggle = await screen.findByTestId('push-switch');
    expect(toggle.props.value).toBe(true);
    fireEventValueChange(toggle, false);
    expect(push.turnOff).toHaveBeenCalledTimes(1);
  });

  it('links to phone settings when Android blocks notifications', async () => {
    const user = userEvent.setup();
    const push = pushValue({
      state: { supported: true, permission: 'blocked', enabled: null, busy: false, error: null },
    });
    await signedInWith(push);
    await user.press(await screen.findByRole('tab', { name: 'Profile' }));
    await user.press(await screen.findByRole('button', { name: 'Push notifications' }));
    expect(await screen.findByTestId('push-blocked')).toBeOnTheScreen();
    expect(screen.getByTestId('push-switch').props.disabled).toBe(true);
    await user.press(screen.getByRole('button', { name: 'Open phone settings' }));
    expect(push.openSettings).toHaveBeenCalledTimes(1);
  });

  it('shows no push item where push is not supported', async () => {
    const user = userEvent.setup();
    await signedInWith(
      pushValue({
        state: { supported: false, permission: null, enabled: null, busy: false, error: null },
      }),
    );
    await user.press(await screen.findByRole('tab', { name: 'Profile' }));
    expect(await screen.findByTestId('profile-screen')).toBeOnTheScreen();
    expect(screen.queryByRole('button', { name: 'Push notifications' })).toBeNull();
  });
});

describe('skeleton loading (VROAM-19)', () => {
  /** A load the test finishes when it wants, to hold a screen in its loading state. */
  const deferred = <T,>() => {
    let resolve: (value: T) => void = () => undefined;
    const promise = new Promise<T>((done) => {
      resolve = done;
    });
    return { promise, resolve };
  };
  type Result<F extends (...args: never[]) => Promise<unknown>> = Awaited<ReturnType<F>>;
  const shapes = (testID: string) =>
    screen.queryByTestId(`${testID}-shapes`, { includeHiddenElements: true });
  const findShapes = (testID: string) =>
    screen.findByTestId(`${testID}-shapes`, { includeHiddenElements: true }, { timeout: 3000 });
  /** A quick reply that still takes real time (under SKELETON_DELAY_MS). */
  const FAST_LOAD_MS = 50;
  /** Longer than the skeleton delay: a fast load must still show no placeholder after it. */
  const pastDelay = () =>
    act(() => new Promise<void>((done) => setTimeout(done, SKELETON_DELAY_MS + 50)));

  const signedIn = (
    rides: jest.Mocked<RidesRepository>,
    communities: jest.Mocked<CommunitiesRepository> = fakeCommunitiesRepository(),
    location: LocationRepository | null = null,
  ) =>
    renderWith(
      { status: 'signedIn', session },
      ready(completedProfile),
      {},
      communities,
      rides,
      undefined,
      undefined,
      location,
    );

  const western = community({
    id: 'a',
    name: 'Western Line',
    membershipStatus: 'active',
    activeMemberCount: 12400,
  });
  const offline = { kind: 'offline' as const, message: 'You seem to be offline.' };

  describe('Home communities', () => {
    it('shows the known content at once and the skeleton only after the delay, then the list', async () => {
      const load = deferred<Result<CommunitiesRepository['listMyCommunities']>>();
      const communities = fakeCommunitiesRepository({
        listMyCommunities: jest.fn().mockImplementation(() => load.promise),
      });
      await signedIn(fakeRidesRepository(), communities);

      expect(await screen.findByLabelText('Loading your communities…')).toBeOnTheScreen();
      expect(screen.getByText('My Communities')).toBeOnTheScreen();
      expect(screen.getByRole('button', { name: 'Create Ride' })).toBeOnTheScreen();
      expect(shapes('home-communities-loading')).toBeNull();
      expect(await findShapes('home-communities-loading')).toBeTruthy();

      await act(async () => load.resolve({ ok: true, data: [western] }));
      expect(
        await screen.findByRole('button', { name: 'Western Line, 12.4K members' }),
      ).toBeOnTheScreen();
      expect(screen.queryByLabelText('Loading your communities…')).toBeNull();
      expect(shapes('home-communities-loading')).toBeNull();
    });

    it('never shows a skeleton when the communities load quickly', async () => {
      // The pulse starts only when the shapes appear, so it must never start for a fast load.
      const loop = { start: jest.fn(), stop: jest.fn(), reset: jest.fn() };
      const spy = jest.spyOn(Animated, 'loop').mockReturnValue(loop);
      await signedIn(
        fakeRidesRepository(),
        fakeCommunitiesRepository({
          // Fast, but not instant: well under the skeleton delay.
          listMyCommunities: jest
            .fn()
            .mockImplementation(
              () =>
                new Promise((done) =>
                  setTimeout(() => done({ ok: true, data: [western] }), FAST_LOAD_MS),
                ),
            ),
        }),
      );
      expect(
        await screen.findByRole('button', { name: 'Western Line, 12.4K members' }),
      ).toBeOnTheScreen();
      await pastDelay();
      expect(shapes('home-communities-loading')).toBeNull();
      expect(screen.queryByLabelText('Loading your communities…')).toBeNull();
      expect(loop.start).not.toHaveBeenCalled();
      spy.mockRestore();
    });

    it('replaces the skeleton with the error state when loading fails', async () => {
      const load = deferred<Result<CommunitiesRepository['listMyCommunities']>>();
      await signedIn(
        fakeRidesRepository(),
        fakeCommunitiesRepository({
          listMyCommunities: jest.fn().mockImplementation(() => load.promise),
        }),
      );
      expect(await findShapes('home-communities-loading')).toBeTruthy();
      await act(async () => load.resolve({ ok: false, error: offline }));
      expect(await screen.findByText('Your communities didn’t load')).toBeOnTheScreen();
      expect(shapes('home-communities-loading')).toBeNull();
      expect(screen.queryByLabelText('Loading your communities…')).toBeNull();
    });

    it('replaces the skeleton with the empty state when there are no communities', async () => {
      const load = deferred<Result<CommunitiesRepository['listMyCommunities']>>();
      await signedIn(
        fakeRidesRepository(),
        fakeCommunitiesRepository({
          listMyCommunities: jest.fn().mockImplementation(() => load.promise),
        }),
      );
      expect(await findShapes('home-communities-loading')).toBeTruthy();
      await act(async () => load.resolve({ ok: true, data: [] }));
      expect(await screen.findByText('No communities yet')).toBeOnTheScreen();
      expect(shapes('home-communities-loading')).toBeNull();
    });

    it('keeps the communities on screen while they refresh after switching tabs', async () => {
      const user = userEvent.setup();
      const listMyCommunities = jest.fn().mockResolvedValue({ ok: true, data: [western] });
      await signedIn(fakeRidesRepository(), fakeCommunitiesRepository({ listMyCommunities }));
      expect(
        await screen.findByRole('button', { name: 'Western Line, 12.4K members' }),
      ).toBeOnTheScreen();

      const refresh = deferred<Result<CommunitiesRepository['listMyCommunities']>>();
      listMyCommunities.mockImplementation(() => refresh.promise);
      await user.press(screen.getByRole('tab', { name: 'Rides' }));
      await user.press(await screen.findByRole('tab', { name: 'Home' }));
      await pastDelay();
      expect(screen.getByRole('button', { name: 'Western Line, 12.4K members' })).toBeOnTheScreen();
      expect(screen.queryByLabelText('Loading your communities…')).toBeNull();
      await act(async () => refresh.resolve({ ok: true, data: [western] }));
    });
  });

  describe('Rides tab', () => {
    it('shows the title and chips at once, a skeleton for the list, and keeps rows on return', async () => {
      const user = userEvent.setup();
      const first = deferred<Result<RidesRepository['listMyRides']>>();
      const listMyRides = jest.fn().mockImplementation(() => first.promise);
      await signedIn(fakeRidesRepository({ listMyRides }));
      await user.press(await screen.findByRole('tab', { name: 'Rides' }));

      expect(await screen.findByLabelText('Loading your rides…')).toBeOnTheScreen();
      expect(screen.getByRole('header', { name: 'Rides' })).toBeOnTheScreen();
      expect(screen.getByLabelText('Active')).toBeOnTheScreen();
      expect(await findShapes('rides-loading-active')).toBeTruthy();

      await act(async () =>
        first.resolve({ ok: true, data: { items: [historyRide()], nextCursor: null } }),
      );
      expect(await screen.findByTestId('ride-history-ride-1')).toBeOnTheScreen();
      expect(shapes('rides-loading-active')).toBeNull();

      // Coming back refreshes in the background; the rows stay.
      const refresh = deferred<Result<RidesRepository['listMyRides']>>();
      listMyRides.mockImplementation(() => refresh.promise);
      await user.press(screen.getByRole('tab', { name: 'Home' }));
      await user.press(await screen.findByRole('tab', { name: 'Rides' }));
      await pastDelay();
      expect(screen.getByTestId('ride-history-ride-1')).toBeOnTheScreen();
      expect(screen.queryByLabelText('Loading your rides…')).toBeNull();
      await act(async () =>
        refresh.resolve({ ok: true, data: { items: [historyRide()], nextCursor: null } }),
      );
    });

    it('replaces the skeleton with the error state when the rides fail to load', async () => {
      const user = userEvent.setup();
      const load = deferred<Result<RidesRepository['listMyRides']>>();
      await signedIn(
        fakeRidesRepository({ listMyRides: jest.fn().mockImplementation(() => load.promise) }),
      );
      await user.press(await screen.findByRole('tab', { name: 'Rides' }));
      expect(await findShapes('rides-loading-active')).toBeTruthy();
      await act(async () => load.resolve({ ok: false, error: offline }));
      expect(await screen.findByText('Your rides didn’t load')).toBeOnTheScreen();
      expect(shapes('rides-loading-active')).toBeNull();
    });
  });

  describe('Notifications', () => {
    const openInbox = async (rides: jest.Mocked<RidesRepository>) => {
      const user = userEvent.setup();
      await signedIn(rides);
      await user.press(await screen.findByRole('button', { name: /^Notifications/ }));
      expect(await screen.findByTestId('notifications-screen')).toBeOnTheScreen();
      return user;
    };

    it('keeps the app bar, shows the skeleton, then the empty state', async () => {
      const load = deferred<Result<RidesRepository['listNotifications']>>();
      await openInbox(
        fakeRidesRepository({
          listNotifications: jest.fn().mockImplementation(() => load.promise),
        }),
      );
      expect(screen.getByLabelText('Loading notifications…')).toBeOnTheScreen();
      expect(screen.getByText('Notifications')).toBeOnTheScreen();
      expect(await findShapes('notifications-loading')).toBeTruthy();
      await act(async () => load.resolve({ ok: true, data: { items: [], nextCursor: null } }));
      expect(await screen.findByTestId('notifications-empty')).toBeOnTheScreen();
      expect(shapes('notifications-loading')).toBeNull();
    });

    it('stops the pulse when the user leaves during loading', async () => {
      const loop = { start: jest.fn(), stop: jest.fn(), reset: jest.fn() };
      const spy = jest.spyOn(Animated, 'loop').mockReturnValue(loop);
      try {
        const load = deferred<Result<RidesRepository['listNotifications']>>();
        const user = await openInbox(
          fakeRidesRepository({
            listNotifications: jest.fn().mockImplementation(() => load.promise),
          }),
        );
        expect(await findShapes('notifications-loading')).toBeTruthy();
        expect(loop.start).toHaveBeenCalledTimes(1);
        await user.press(screen.getByRole('button', { name: 'Go back' }));
        await waitFor(() => expect(screen.queryByTestId('notifications-screen')).toBeNull());
        expect(loop.stop).toHaveBeenCalledTimes(1);
      } finally {
        spy.mockRestore();
      }
    });
  });

  describe('community rides feed', () => {
    const memberships = () =>
      fakeCommunitiesRepository({
        listMyCommunities: jest.fn().mockResolvedValue({ ok: true, data: [western] }),
      });
    const openFeed = async (rides: jest.Mocked<RidesRepository>, location?: LocationRepository) => {
      const user = userEvent.setup();
      await signedIn(rides, memberships(), location ?? null);
      await user.press(await screen.findByRole('button', { name: 'Western Line, 12.4K members' }));
      expect(await screen.findByTestId('community-rides-screen')).toBeOnTheScreen();
      return user;
    };

    it('keeps the header and search, shows ride placeholders, then the rides', async () => {
      const load = deferred<Result<RidesRepository['listCommunityRides']>>();
      await openFeed(
        fakeRidesRepository({
          listCommunityRides: jest.fn().mockImplementation(() => load.promise),
        }),
      );
      expect(screen.getByLabelText('Loading rides…')).toBeOnTheScreen();
      expect(screen.getByText('Western Line')).toBeOnTheScreen();
      expect(await findShapes('feed-loading')).toBeTruthy();
      await act(async () =>
        load.resolve({ ok: true, data: { rides: [feedRide()], nextCursor: null } }),
      );
      expect(await screen.findByText('Dhruv Shah')).toBeOnTheScreen();
      expect(shapes('feed-loading')).toBeNull();
    });

    it('replaces the skeleton with the error state when the feed fails', async () => {
      const load = deferred<Result<RidesRepository['listCommunityRides']>>();
      await openFeed(
        fakeRidesRepository({
          listCommunityRides: jest.fn().mockImplementation(() => load.promise),
        }),
      );
      expect(await findShapes('feed-loading')).toBeTruthy();
      await act(async () => load.resolve({ ok: false, error: offline }));
      expect(await screen.findByText('Rides didn’t load')).toBeOnTheScreen();
      expect(shapes('feed-loading')).toBeNull();
    });
  });

  describe('ride details', () => {
    const START = { lat: 19.2289, lng: 72.857208 };
    const openRide = async (
      getRide: RidesRepository['getRide'],
      location: LocationRepository | null = null,
      isCreator = false,
    ) => {
      const user = userEvent.setup();
      await signedIn(
        fakeRidesRepository({
          listCommunityRides: jest.fn().mockResolvedValue({
            ok: true,
            data: { rides: [feedRide({ isCreator })], nextCursor: null },
          }),
          getRide: jest.fn().mockImplementation(getRide),
        }),
        fakeCommunitiesRepository({
          listMyCommunities: jest.fn().mockResolvedValue({ ok: true, data: [western] }),
        }),
        location,
      );
      await user.press(await screen.findByRole('button', { name: 'Western Line, 12.4K members' }));
      await user.press(
        await screen.findByText(isCreator ? 'Dhruv Shah · Your ride' : 'Dhruv Shah'),
      );
      expect(await screen.findByTestId('ride-detail-screen')).toBeOnTheScreen();
      return user;
    };

    it('keeps the app bar, shows the ride placeholder, then the error state on failure', async () => {
      const load = deferred<Result<RidesRepository['getRide']>>();
      await openRide(() => load.promise);
      expect(screen.getByLabelText('Loading ride…')).toBeOnTheScreen();
      expect(screen.getByText('Ride details')).toBeOnTheScreen();
      expect(await findShapes('ride-detail-loading')).toBeTruthy();
      await act(async () => load.resolve({ ok: false, error: offline }));
      expect(await screen.findByText('This ride didn’t load')).toBeOnTheScreen();
      expect(shapes('ride-detail-loading')).toBeNull();
    });

    it('shows the ride, with a placeholder only for the riders still loading', async () => {
      const riders = deferred<Awaited<ReturnType<LocationRepository['listRiderLocations']>>>();
      const location = fakeLocationRepository({
        getRideLocations: jest.fn().mockResolvedValue({
          ok: true,
          data: { start: START, end: null, myPickup: null, myDropoff: null },
        }),
        listRiderLocations: jest.fn().mockImplementation(() => riders.promise),
      });
      await openRide(
        async () => ({ ok: true, data: rideDetail({ viewerRole: 'creator' }) }),
        location,
        true,
      );
      expect(await screen.findByTestId('ride-detail-summary')).toBeOnTheScreen();
      expect(shapes('ride-detail-loading')).toBeNull();
      expect(screen.getByLabelText('Loading riders’ pins…')).toBeOnTheScreen();
      expect(await findShapes('rider-pins-loading')).toBeTruthy();

      await act(async () =>
        riders.resolve({ ok: true, data: [riderLocation({ entryId: 's1', name: 'Alice Iyer' })] }),
      );
      expect(await screen.findByTestId('rider-pin-list')).toBeOnTheScreen();
      expect(shapes('rider-pins-loading')).toBeNull();
      expect(screen.queryByLabelText('Loading riders’ pins…')).toBeNull();
    });
  });

  describe('ride lobby', () => {
    it('keeps the app bar, shows the lobby placeholder, then the lobby', async () => {
      const user = userEvent.setup();
      const detail = rideDetail({
        isCreator: true,
        viewerRole: 'creator',
        joinable: false,
        filledSeats: 2,
      });
      const members = deferred<Result<RidesRepository['listRideMembers']>>();
      const rides = fakeRidesRepository({
        listCommunityRides: jest.fn().mockResolvedValue({
          ok: true,
          data: { rides: [feedRide({ isCreator: true })], nextCursor: null },
        }),
        getRide: jest.fn().mockResolvedValue({ ok: true, data: detail }),
      });
      await signedIn(
        rides,
        fakeCommunitiesRepository({
          listMyCommunities: jest.fn().mockResolvedValue({ ok: true, data: [western] }),
        }),
      );
      await user.press(await screen.findByRole('button', { name: 'Western Line, 12.4K members' }));
      await user.press(await screen.findByText('Dhruv Shah · Your ride'));
      // Held only for the lobby, so the ride details screen before it loads normally.
      rides.listRideMembers.mockImplementation(() => members.promise);
      await user.press(await screen.findByRole('button', { name: 'Open ride lobby' }));

      expect(await screen.findByLabelText('Loading ride lobby…')).toBeOnTheScreen();
      expect(await findShapes('ride-lobby-loading')).toBeTruthy();
      await act(async () =>
        members.resolve({
          ok: true,
          data: [
            lobbyMember({ id: 'm-c', name: 'Dhruv Shah', isCreator: true }),
            lobbyMember({ id: 'm-a', name: 'Akanksha Iyer' }),
          ],
        }),
      );
      expect(await screen.findByRole('button', { name: 'Remove Akanksha Iyer' })).toBeOnTheScreen();
      expect(shapes('ride-lobby-loading')).toBeNull();
      expect(screen.queryByLabelText('Loading ride lobby…')).toBeNull();
    });
  });

  describe('payments', () => {
    const owedToYou = paymentHistoryItem({
      fareShareId: 'share-9',
      rideId: 'ride-9',
      direction: 'owed_to_you',
      counterpartyName: 'Mahir Mehta',
      amountPaise: 17990,
      status: 'confirmed',
      method: 'cash',
    });
    const openHistory = async (rides: jest.Mocked<RidesRepository>) => {
      const user = userEvent.setup();
      await signedIn(rides);
      await user.press(await screen.findByRole('tab', { name: 'Profile' }));
      await user.press(await screen.findByRole('button', { name: 'Payment History' }));
      expect(await screen.findByTestId('payment-history-screen')).toBeOnTheScreen();
      return user;
    };
    const historyPage = (items: ReturnType<typeof paymentHistoryItem>[]) => ({
      ok: true as const,
      data: { items, nextCursor: null },
    });

    it('shows list placeholders for the payment history, then the payments', async () => {
      const load = deferred<Result<RidesRepository['listPaymentHistory']>>();
      await openHistory(
        fakeRidesRepository({
          listPaymentHistory: jest.fn().mockImplementation(() => load.promise),
        }),
      );
      expect(screen.getByLabelText('Loading payments…')).toBeOnTheScreen();
      expect(await findShapes('payment-history-loading')).toBeTruthy();
      await act(async () => load.resolve(historyPage([paymentHistoryItem()])));
      expect(await screen.findByTestId('payment-history-list')).toBeOnTheScreen();
      expect(shapes('payment-history-loading')).toBeNull();
    });

    it('replaces the payment history placeholder with the error state', async () => {
      const load = deferred<Result<RidesRepository['listPaymentHistory']>>();
      await openHistory(
        fakeRidesRepository({
          listPaymentHistory: jest.fn().mockImplementation(() => load.promise),
        }),
      );
      expect(await findShapes('payment-history-loading')).toBeTruthy();
      await act(async () => load.resolve({ ok: false, error: offline }));
      expect(await screen.findByRole('button', { name: 'Try again' })).toBeOnTheScreen();
      expect(shapes('payment-history-loading')).toBeNull();
      expect(screen.queryByLabelText('Loading payments…')).toBeNull();
    });

    it('shows a payment placeholder for your payment, then the payment', async () => {
      const payment = deferred<Result<RidesRepository['getMyPayment']>>();
      const user = await openHistory(
        fakeRidesRepository({
          listPaymentHistory: jest.fn().mockResolvedValue(historyPage([paymentHistoryItem()])),
          getMyPayment: jest.fn().mockImplementation(() => payment.promise),
        }),
      );
      await user.press(await screen.findByTestId('payment-history-share-1'));
      expect(await screen.findByTestId('ride-payment-screen')).toBeOnTheScreen();
      expect(screen.getByLabelText('Loading your payment…')).toBeOnTheScreen();
      expect(await findShapes('ride-payment-loading')).toBeTruthy();
      await act(async () => payment.resolve({ ok: true, data: myPayment() }));
      expect(await screen.findByTestId('payment-summary')).toBeOnTheScreen();
      expect(shapes('ride-payment-loading')).toBeNull();
    });

    it('replaces the payment review placeholder with the error state', async () => {
      const review = deferred<Result<RidesRepository['getSettlement']>>();
      const user = await openHistory(
        fakeRidesRepository({
          listPaymentHistory: jest.fn().mockResolvedValue(historyPage([owedToYou])),
          getSettlement: jest.fn().mockImplementation(() => review.promise),
        }),
      );
      await user.press(await screen.findByTestId('payment-history-share-9'));
      expect(await screen.findByTestId('payment-review-screen')).toBeOnTheScreen();
      expect(await findShapes('payment-review-loading')).toBeTruthy();
      await act(async () => review.resolve({ ok: false, error: offline }));
      expect(await screen.findByRole('button', { name: 'Try again' })).toBeOnTheScreen();
      expect(shapes('payment-review-loading')).toBeNull();
    });
  });

  describe('fare split', () => {
    const fareRide = (rides: Partial<jest.Mocked<RidesRepository>>, detail = rideDetail()) =>
      fakeRidesRepository({
        listCommunityRides: jest.fn().mockResolvedValue({
          ok: true,
          data: { rides: [feedRide({ isCreator: detail.isCreator })], nextCursor: null },
        }),
        getRide: jest.fn().mockResolvedValue({ ok: true, data: detail }),
        ...rides,
      });
    const memberships = () =>
      fakeCommunitiesRepository({
        listMyCommunities: jest.fn().mockResolvedValue({ ok: true, data: [western] }),
      });

    it('shows a payment placeholder while a saved split loads', async () => {
      const user = userEvent.setup();
      const saved = deferred<Result<RidesRepository['getRideFare']>>();
      await signedIn(
        fareRide(
          { getRideFare: jest.fn().mockImplementation(() => saved.promise) },
          rideDetail({ viewerRole: 'rider', status: 'awaiting_settlement' }),
        ),
        memberships(),
      );
      await user.press(await screen.findByRole('button', { name: 'Western Line, 12.4K members' }));
      await user.press(await screen.findByText('Dhruv Shah'));
      await user.press(await screen.findByRole('button', { name: 'View fare split' }));

      expect(await screen.findByTestId('fare-split-screen')).toBeOnTheScreen();
      expect(screen.getByLabelText('Loading fare split…')).toBeOnTheScreen();
      expect(await findShapes('fare-split-loading')).toBeTruthy();
      await act(async () => saved.resolve({ ok: true, data: fareSplit() }));
      expect(await screen.findByTestId('fare-split-rows')).toBeOnTheScreen();
      expect(shapes('fare-split-loading')).toBeNull();
    });

    it('keeps the spinner, not a placeholder, while working out a new split', async () => {
      const user = userEvent.setup();
      const preview = deferred<Result<RidesRepository['previewRideFare']>>();
      await signedIn(
        fareRide(
          {
            listRideMembers: jest.fn().mockResolvedValue({
              ok: true,
              data: [lobbyMember({ id: 'm-c', name: 'Dhruv Shah', isCreator: true })],
            }),
            previewRideFare: jest.fn().mockImplementation(() => preview.promise),
          },
          rideDetail({
            isCreator: true,
            viewerRole: 'creator',
            joinable: false,
            filledSeats: 3,
            status: 'in_progress',
            availability: 'in_progress',
          }),
        ),
        memberships(),
      );
      await user.press(await screen.findByRole('button', { name: 'Western Line, 12.4K members' }));
      await user.press(await screen.findByText('Dhruv Shah · Your ride'));
      await user.press(await screen.findByRole('button', { name: 'Open ride lobby' }));
      await user.press(await screen.findByRole('button', { name: 'Enter actual fare' }));
      await user.type(await screen.findByTestId('fare-amount-input'), '684');
      await user.press(screen.getByRole('button', { name: 'Next: Review fare split' }));

      expect(await screen.findByLabelText('Working out the split…')).toBeOnTheScreen();
      await pastDelay();
      expect(
        screen.queryByTestId('fare-split-loading', { includeHiddenElements: true }),
      ).toBeNull();
      await act(async () => preview.resolve({ ok: true, data: fareSplit({ finalized: false }) }));
      expect(await screen.findByTestId('fare-split-rows')).toBeOnTheScreen();
    });
  });

  describe('forms', () => {
    it('shows text placeholders while delete account checks the account, then the screen', async () => {
      const user = userEvent.setup();
      const check = deferred<Result<AdminRepository['getMyDeletion']>>();
      await renderWith(
        { status: 'signedIn', session },
        ready(completedProfile),
        {},
        fakeCommunitiesRepository(),
        fakeRidesRepository(),
        fakeAdminRepository({ getMyDeletion: jest.fn().mockImplementation(() => check.promise) }),
      );
      await user.press(await screen.findByRole('tab', { name: 'Profile' }));
      await user.press(await screen.findByRole('button', { name: 'Delete account' }));
      expect(await screen.findByTestId('delete-account-screen')).toBeOnTheScreen();
      expect(screen.getByLabelText('Checking your account…')).toBeOnTheScreen();
      expect(await findShapes('delete-account-loading')).toBeTruthy();
      await act(async () => check.resolve({ ok: true, data: myAccountDeletion() }));
      expect(await screen.findByRole('button', { name: /Delete/ })).toBeOnTheScreen();
      expect(shapes('delete-account-loading')).toBeNull();
    });
  });

  describe('admin lists', () => {
    it('shows list placeholders for the users list, then the empty state', async () => {
      const user = userEvent.setup();
      const load = deferred<Result<AdminRepository['listUsers']>>();
      await renderWith(
        { status: 'signedIn', session },
        ready(completedProfile),
        {},
        fakeCommunitiesRepository(),
        fakeRidesRepository(),
        fakeAdminRepository({
          getMyAccess: jest
            .fn()
            .mockResolvedValue({ ok: true, data: accountAccess({ staffRole: 'admin' }) }),
          listUsers: jest.fn().mockImplementation(() => load.promise),
        }),
      );
      await user.press(await screen.findByRole('tab', { name: 'Profile' }));
      await user.press(await screen.findByRole('button', { name: 'Admin tools' }));
      await user.press(await screen.findByRole('button', { name: 'Users' }));
      expect(await findShapes('admin-users-list-loading')).toBeTruthy();
      // No action shapes: a placeholder must not suggest admin actions on rows not loaded yet.
      expect(screen.queryAllByRole('button', { name: 'Suspend' })).toHaveLength(0);
      await act(async () => load.resolve({ ok: true, data: { items: [], nextCursor: null } }));
      expect(await screen.findByTestId('admin-users-list-empty')).toBeOnTheScreen();
      expect(shapes('admin-users-list-loading')).toBeNull();
    });
  });
});

describe('ride chat button (VROAM-21)', () => {
  const western = community({
    id: 'a',
    name: 'Western Line',
    membershipStatus: 'active',
    activeMemberCount: 12400,
  });

  const openRide = async (
    detail: ReturnType<typeof rideDetail>,
    chat: ChatRepository,
    isCreator: boolean,
  ) => {
    const user = userEvent.setup();
    const rides = fakeRidesRepository({
      listCommunityRides: jest.fn().mockResolvedValue({
        ok: true,
        data: { rides: [feedRide({ isCreator })], nextCursor: null },
      }),
      getRide: jest.fn().mockResolvedValue({ ok: true, data: detail }),
    });
    await renderWith(
      { status: 'signedIn', session },
      ready(completedProfile),
      {},
      fakeCommunitiesRepository({
        listMyCommunities: jest.fn().mockResolvedValue({ ok: true, data: [western] }),
      }),
      rides,
      undefined,
      undefined,
      null,
      chat,
    );
    await user.press(await screen.findByRole('button', { name: 'Western Line, 12.4K members' }));
    await user.press(await screen.findByText(isCreator ? 'Dhruv Shah · Your ride' : 'Dhruv Shah'));
    expect(await screen.findByTestId('ride-detail-screen')).toBeOnTheScreen();
    return { user, rides };
  };

  it('shows the creator the unread count on ride details and in the lobby, and opens the chat', async () => {
    const chat = fakeChatRepository({
      getSummary: jest.fn().mockResolvedValue({ ok: true, data: openSummary({ unreadCount: 2 }) }),
    });
    const detail = rideDetail({ isCreator: true, viewerRole: 'creator' });
    const { user } = await openRide(detail, chat, true);

    expect(
      await screen.findByRole('button', { name: 'Ride chat, 2 unread messages' }),
    ).toBeOnTheScreen();
    expect(screen.getByTestId('ride-chat-unread')).toHaveTextContent('2 new');
    expect(chat.getSummary).toHaveBeenCalledWith(detail.id);

    await user.press(screen.getByRole('button', { name: 'Open ride lobby' }));
    expect(await screen.findByTestId('ride-lobby-screen')).toBeOnTheScreen();
    await user.press(await screen.findByRole('button', { name: 'Ride chat, 2 unread messages' }));
    expect(await screen.findByTestId('ride-chat-screen')).toBeOnTheScreen();
    expect(await screen.findByTestId('ride-chat-empty')).toBeOnTheScreen();
  });

  it('shows an accepted rider a read-only chat once it is closed', async () => {
    const chat = fakeChatRepository({
      getSummary: jest.fn().mockResolvedValue({
        ok: true,
        data: openSummary({
          canSend: false,
          closeReason: 'completed',
          deleteOn: new Date('2027-01-02T09:00:00+05:30'),
        }),
      }),
    });
    await openRide(rideDetail({ viewerRole: 'rider', status: 'completed' }), chat, false);
    expect(await screen.findByRole('button', { name: 'Ride chat, closed' })).toBeOnTheScreen();
    expect(screen.getByText('Closed · read only')).toBeOnTheScreen();
  });

  it('is hidden when the database says the viewer can’t read the chat (or it was deleted)', async () => {
    const chat = fakeChatRepository({
      getSummary: jest.fn().mockResolvedValue({ ok: true, data: { canRead: false } }),
    });
    await openRide(rideDetail({ viewerRole: 'rider' }), chat, false);
    await waitFor(() => expect(chat.getSummary).toHaveBeenCalled());
    expect(screen.queryByTestId('ride-chat-link')).not.toBeOnTheScreen();
  });

  it('isn’t offered to community members who aren’t on the ride', async () => {
    const chat = fakeChatRepository();
    await openRide(rideDetail({ viewerRole: 'community' }), chat, false);
    expect(await screen.findByTestId('ride-detail-summary')).toBeOnTheScreen();
    expect(chat.getSummary).not.toHaveBeenCalled();
    expect(screen.queryByTestId('ride-chat-link')).not.toBeOnTheScreen();
  });
});

describe('live updates while the app is open (VROAM-25)', () => {
  /** A live connection the test drives: it delivers the events it is given. */
  const fakeLive = () => {
    const listeners = new Set<(event: LiveEvent) => void>();
    const value: LiveContextValue = {
      connection: 'live',
      addListener: (listener) => {
        listeners.add(listener);
        return () => {
          listeners.delete(listener);
        };
      },
      startViewing: jest.fn(() => jest.fn()),
    };
    const emit = async (event: LiveEvent) => {
      await act(async () => {
        for (const listener of [...listeners]) listener(event);
      });
    };
    return { value, emit };
  };
  const memberships = fakeCommunitiesRepository({
    listMyCommunities: jest.fn().mockResolvedValue({
      ok: true,
      data: [community({ id: 'a', name: 'Western Line', membershipStatus: 'active' })],
    }),
  });
  const page = (rides: FeedRide[]) => ({ ok: true as const, data: { rides, nextCursor: null } });
  /** Waits past the grouping delay so a live reload runs. */
  const settle = () =>
    act(() => new Promise<void>((done) => setTimeout(done, LIVE_RELOAD_DELAY_MS + 50)));
  const renderLive = (
    rides: jest.Mocked<RidesRepository>,
    live: LiveContextValue,
    chat: ChatRepository | null = null,
  ) =>
    renderWith(
      { status: 'signedIn', session },
      ready(completedProfile),
      {},
      memberships,
      rides,
      undefined,
      undefined,
      fakeLocationRepository(),
      chat,
      live,
    );

  it('shows a banner for a new notification and opens its screen when tapped', async () => {
    const user = userEvent.setup();
    const live = fakeLive();
    const rides = fakeRidesRepository({
      listNotifications: jest
        .fn()
        .mockResolvedValue({ ok: true, data: { items: [appNotification()], nextCursor: null } }),
    });
    await renderLive(rides, live.value);
    await screen.findByTestId('home-screen');

    await live.emit({ kind: 'notification', id: 'notification-1' });
    expect(await screen.findByTestId('live-banner')).toBeOnTheScreen();
    expect(screen.getByLabelText(/^Amount due\. You owe Dhruv Shah ₹268\.05/)).toBeOnTheScreen();

    // The same notification again (for example from the push too) shows nothing new.
    await live.emit({ kind: 'notification', id: 'notification-1' });
    expect(rides.listNotifications).toHaveBeenCalledTimes(1);

    await user.press(screen.getByTestId('live-banner-open'));
    expect(rides.markNotificationRead).toHaveBeenCalledWith('notification-1');
    expect(await screen.findByTestId('ride-payment-screen')).toBeOnTheScreen();
    expect(screen.queryByTestId('live-banner')).toBeNull();
  });

  it('shows no banner for a notification already read, missing or about the ride on screen', async () => {
    const user = userEvent.setup();
    const live = fakeLive();
    const rides = fakeRidesRepository({
      listCommunityRides: jest.fn().mockResolvedValue(page([feedRide()])),
      getRide: jest.fn().mockResolvedValue({ ok: true, data: rideDetail() }),
      listNotifications: jest.fn().mockResolvedValue({
        ok: true,
        data: {
          items: [
            appNotification({ id: 'read-1', readAt: new Date('2026-12-22T10:00:00Z') }),
            appNotification({ id: 'here-1', rideId: rideDetail().id }),
          ],
          nextCursor: null,
        },
      }),
    });
    await renderLive(rides, live.value);
    await live.emit({ kind: 'notification', id: 'read-1' });
    await live.emit({ kind: 'notification', id: 'not-mine' });
    expect(screen.queryByTestId('live-banner')).toBeNull();

    await user.press(await screen.findByRole('button', { name: /^Western Line/ }));
    await user.press(await screen.findByText('Dhruv Shah'));
    expect(await screen.findByTestId('ride-detail-screen')).toBeOnTheScreen();
    await live.emit({ kind: 'notification', id: 'here-1' });
    expect(screen.queryByTestId('live-banner')).toBeNull();
  });

  it('reloads the open ride by itself, keeps it on screen when the reload fails and sends a heartbeat', async () => {
    const user = userEvent.setup();
    const live = fakeLive();
    const detail = rideDetail();
    const rides = fakeRidesRepository({
      listCommunityRides: jest.fn().mockResolvedValue(page([feedRide()])),
      getRide: jest.fn().mockResolvedValue({ ok: true, data: detail }),
    });
    await renderLive(rides, live.value);
    await user.press(await screen.findByRole('button', { name: /^Western Line/ }));
    expect(live.value.startViewing).toHaveBeenCalledWith('feed', 'a');
    await user.press(await screen.findByText('Dhruv Shah'));
    expect(await screen.findByText('1 of 4 filled · 3 left')).toBeOnTheScreen();
    expect(live.value.startViewing).toHaveBeenCalledWith('ride', detail.id);
    const loads = rides.getRide.mock.calls.length;

    rides.getRide.mockResolvedValue({ ok: true, data: { ...detail, filledSeats: 3 } });
    await live.emit({ kind: 'ride', rideId: detail.id });
    await live.emit({ kind: 'ride', rideId: detail.id });
    await settle();
    expect(rides.getRide.mock.calls.length).toBe(loads + 1);
    expect(await screen.findByText('3 of 4 filled · 1 left')).toBeOnTheScreen();

    rides.getRide.mockResolvedValue({
      ok: false,
      error: { kind: 'offline', message: 'You seem to be offline.' },
    });
    await live.emit({ kind: 'resume' });
    await settle();
    expect(screen.getByText('3 of 4 filled · 1 left')).toBeOnTheScreen();
    expect(screen.queryByText(/offline/)).toBeNull();

    // Another ride's signal changes nothing here.
    const calls = rides.getRide.mock.calls.length;
    await live.emit({ kind: 'ride', rideId: 'another-ride' });
    await settle();
    expect(rides.getRide.mock.calls.length).toBe(calls);
  });

  it('shows a chat banner without the message text, and none for a muted chat or the open chat', async () => {
    const live = fakeLive();
    const detail = rideDetail();
    const chat = fakeChatRepository({
      getSummary: jest
        .fn()
        .mockResolvedValue({ ok: true, data: openSummary({ unreadCount: 2, lastSeq: 7 }) }),
    });
    const rides = fakeRidesRepository({
      getRide: jest.fn().mockResolvedValue({ ok: true, data: detail }),
    });
    await renderLive(rides, live.value, chat);
    await screen.findByTestId('home-screen');

    await live.emit({ kind: 'chat', rideId: detail.id, seq: 7 });
    await live.emit({ kind: 'chat', rideId: detail.id, seq: 7 });
    await act(() => new Promise<void>((done) => setTimeout(done, CHAT_BANNER_DELAY_MS + 50)));
    expect(await screen.findByTestId('live-banner')).toBeOnTheScreen();
    expect(screen.getByText('New message in your ride chat')).toBeOnTheScreen();
    expect(screen.getByText(`Your ride to ${detail.destination}`)).toBeOnTheScreen();
    expect(chat.listMessages).not.toHaveBeenCalled();
    expect(chat.getSummary).toHaveBeenCalledTimes(1);

    await userEvent.setup().press(screen.getByTestId('live-banner-dismiss'));
    jest.mocked(chat.getSummary).mockResolvedValue({
      ok: true,
      data: openSummary({ unreadCount: 3, lastSeq: 8, muted: true }),
    });
    await live.emit({ kind: 'chat', rideId: detail.id, seq: 8 });
    await act(() => new Promise<void>((done) => setTimeout(done, CHAT_BANNER_DELAY_MS + 50)));
    expect(screen.queryByTestId('live-banner')).toBeNull();
  });
});
