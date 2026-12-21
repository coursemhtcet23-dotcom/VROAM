import type { BottomTabScreenProps } from '@react-navigation/bottom-tabs';
import type { CompositeScreenProps, NavigatorScreenParams } from '@react-navigation/native';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';

/** Features reachable from the shell that later tasks will implement. */
export type ComingSoonFeature =
  'createRide' | 'myRides' | 'paymentHistory' | 'savedPlaces' | 'myCommunities' | 'settings';

export type OnboardingStackParamList = {
  Splash: undefined;
  SignIn: undefined;
};

/** Bottom tabs from the Figma Home/Profile frames: Home, Rides, Profile (no Chats tab). */
export type MainTabParamList = {
  Home: undefined;
  Rides: undefined;
  Profile: undefined;
};

export type RootStackParamList = {
  Onboarding: NavigatorScreenParams<OnboardingStackParamList> | undefined;
  /** Supabase OAuth redirect target. Task 02 implements the session exchange. */
  AuthCallback: undefined;
  Main: NavigatorScreenParams<MainTabParamList> | undefined;
  ComingSoon: { feature: ComingSoonFeature };
};

export type RootStackScreenProps<T extends keyof RootStackParamList> = NativeStackScreenProps<
  RootStackParamList,
  T
>;

export type OnboardingScreenProps<T extends keyof OnboardingStackParamList> = CompositeScreenProps<
  NativeStackScreenProps<OnboardingStackParamList, T>,
  RootStackScreenProps<keyof RootStackParamList>
>;

export type MainTabScreenProps<T extends keyof MainTabParamList> = CompositeScreenProps<
  BottomTabScreenProps<MainTabParamList, T>,
  RootStackScreenProps<keyof RootStackParamList>
>;

declare global {
  namespace ReactNavigation {
    // eslint-disable-next-line @typescript-eslint/no-empty-object-type
    interface RootParamList extends RootStackParamList {}
  }
}
