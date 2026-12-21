import type { LinkingOptions } from '@react-navigation/native';

import type { RootStackParamList } from './types';

/** Custom scheme from app.json. Supabase OAuth will redirect to `vroam://auth/callback`. */
export const APP_SCHEME = 'vroam';
export const AUTH_CALLBACK_PATH = 'auth/callback';

/** Deep-link paths. ComingSoon is intentionally internal-only. */
export const linkingConfig: NonNullable<LinkingOptions<RootStackParamList>['config']> = {
  screens: {
    Onboarding: {
      screens: {
        Splash: 'welcome',
        SignIn: 'sign-in',
      },
    },
    AuthCallback: AUTH_CALLBACK_PATH,
    Main: {
      screens: {
        Home: 'home',
        Rides: 'rides',
        Profile: 'profile',
      },
    },
  },
};
