import { act, render, screen, userEvent, waitFor } from '@testing-library/react-native';
import * as WebBrowser from 'expo-web-browser';

import App from '../App';
import { createFakeBackend } from '../platform/testing/fakeBackend';

jest.mock('@expo-google-fonts/inter', () => ({ useFonts: () => [true, null] }));
jest.mock('expo-splash-screen', () => ({
  preventAutoHideAsync: jest.fn().mockResolvedValue(true),
  hideAsync: jest.fn().mockResolvedValue(undefined),
}));
jest.mock('expo-web-browser', () => ({
  openAuthSessionAsync: jest.fn(),
  openBrowserAsync: jest.fn(),
}));

const mockFake = createFakeBackend({
  rows: {
    profiles: {
      id: '00000000-0000-4000-8000-00000000000a',
      display_name: 'Test User',
      profile_photo_url: null,
      onboarding_completed_at: null,
    },
    user_private_details: null,
  },
});
jest.mock('../platform', () => ({ getBackend: () => mockFake.backend }));

// VROAM-26: nothing above src/platform knows which backend it talks to.
it('runs on a backend that isn’t Supabase: signs in, loads the profile and signs out', async () => {
  const user = userEvent.setup();
  jest.mocked(WebBrowser.openAuthSessionAsync).mockResolvedValue({
    type: 'success',
    url: 'vroam://auth/callback?code=made-up-code',
  });
  await render(<App />);

  await user.press(await screen.findByRole('button', { name: /google/i }));

  expect(mockFake.backend.auth.finishSignIn).toHaveBeenCalledWith('made-up-code');
  expect(await screen.findByTestId('profile-setup-screen')).toBeOnTheScreen();
  expect(screen.getByDisplayValue('Test User')).toBeOnTheScreen();

  await act(async () => mockFake.setSession(null));
  await waitFor(() => expect(screen.queryByTestId('profile-setup-screen')).toBeNull());
});
