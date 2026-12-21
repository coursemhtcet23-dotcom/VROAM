import { getStateFromPath, NavigationContainer } from '@react-navigation/native';
import { act, render, screen, userEvent } from '@testing-library/react-native';

import { SPLASH_DURATION_MS } from '../../screens/onboarding/SplashScreen';
import { linkingConfig } from '../linkingConfig';
import { RootNavigator } from '../RootNavigator';
import type { SessionStatus } from '../session';

const renderNavigator = (sessionStatus: SessionStatus) =>
  render(
    <NavigationContainer>
      <RootNavigator sessionStatus={sessionStatus} />
    </NavigationContainer>,
  );

describe('RootNavigator', () => {
  afterEach(() => {
    jest.useRealTimers();
  });

  it('starts signed-out users on the splash, then the sign-in placeholder', async () => {
    jest.useFakeTimers();
    await renderNavigator('signedOut');

    expect(screen.getByTestId('splash-screen')).toBeOnTheScreen();
    await act(async () => {
      jest.advanceTimersByTime(SPLASH_DURATION_MS);
    });

    expect(await screen.findByTestId('sign-in-screen')).toBeOnTheScreen();
    expect(screen.getByRole('button', { name: 'Continue with Google' })).toBeDisabled();
    expect(screen.queryByTestId('tab-Home')).not.toBeOnTheScreen();
  });

  it('renders the signed-in tab placeholders and navigates between them', async () => {
    const user = userEvent.setup();
    await renderNavigator('signedIn');

    expect(screen.getByTestId('home-screen')).toBeOnTheScreen();
    expect(screen.getByRole('tab', { name: 'Home' })).toBeSelected();
    expect(screen.queryByRole('tab', { name: 'Chats' })).not.toBeOnTheScreen();

    await user.press(screen.getByRole('tab', { name: 'Rides' }));
    expect(await screen.findByTestId('rides-screen')).toBeOnTheScreen();

    await user.press(screen.getByRole('tab', { name: 'Profile' }));
    expect(await screen.findByTestId('profile-screen')).toBeOnTheScreen();

    await user.press(screen.getByRole('button', { name: 'Payment History' }));
    expect(await screen.findByTestId('coming-soon-screen')).toBeOnTheScreen();

    await user.press(screen.getByRole('button', { name: 'Go back' }));
    expect(await screen.findByTestId('profile-screen')).toBeOnTheScreen();
  });

  it('routes Create Ride to a placeholder instead of a workflow', async () => {
    const user = userEvent.setup();
    await renderNavigator('signedIn');

    await user.press(screen.getByRole('button', { name: 'Create Ride' }));

    expect(await screen.findByTestId('coming-soon-screen')).toBeOnTheScreen();
  });

  it('maps the Supabase OAuth callback deep link to a reserved route', () => {
    const state = getStateFromPath('auth/callback', linkingConfig);
    expect(state?.routes[0]?.name).toBe('AuthCallback');
  });

  it('maps tab deep links into the signed-in area', () => {
    const state = getStateFromPath('profile', linkingConfig);
    expect(state?.routes[0]?.name).toBe('Main');
    expect(state?.routes[0]?.state?.routes[0]?.name).toBe('Profile');
  });
});
