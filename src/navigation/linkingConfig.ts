import type { LinkingOptions } from '@react-navigation/native';

import type { RootStackParamList } from './types';

/** Custom scheme from app.json. Supabase OAuth redirects to `vroam://auth/callback`. */
export const APP_SCHEME = 'vroam';
export const AUTH_CALLBACK_PATH = 'auth/callback';

/** Deep-link paths. Setup steps, ComingSoon and community feeds are internal-only. */
export const linkingConfig: NonNullable<LinkingOptions<RootStackParamList>['config']> = {
  screens: {
    Onboarding: {
      screens: {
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
    RideDetail: 'ride/:rideId',
  },
};
