import { createNativeStackNavigator } from '@react-navigation/native-stack';

import { AuthCallbackScreen } from '../screens/AuthCallbackScreen';
import { ComingSoonScreen } from '../screens/ComingSoonScreen';
import { SignInScreen } from '../screens/onboarding/SignInScreen';
import { SplashScreen } from '../screens/onboarding/SplashScreen';
import { colors } from '../theme';
import { MainTabs } from './MainTabs';
import type { SessionStatus } from './session';
import type { OnboardingStackParamList, RootStackParamList } from './types';

const Root = createNativeStackNavigator<RootStackParamList>();
const Onboarding = createNativeStackNavigator<OnboardingStackParamList>();

const screenOptions = {
  headerShown: false,
  contentStyle: { backgroundColor: colors.surface },
} as const;

function OnboardingNavigator() {
  return (
    <Onboarding.Navigator screenOptions={screenOptions}>
      <Onboarding.Screen name="Splash" component={SplashScreen} />
      <Onboarding.Screen name="SignIn" component={SignInScreen} options={{ animation: 'fade' }} />
    </Onboarding.Navigator>
  );
}

export interface RootNavigatorProps {
  sessionStatus: SessionStatus;
}

/**
 * Signed-out and signed-in areas are separate screen groups, so signed-in routes do not
 * exist while signed out (and Android back cannot return to onboarding after sign-in).
 */
export function RootNavigator({ sessionStatus }: RootNavigatorProps) {
  return (
    <Root.Navigator screenOptions={screenOptions}>
      {sessionStatus === 'signedIn' ? (
        <Root.Group>
          <Root.Screen name="Main" component={MainTabs} />
          <Root.Screen name="ComingSoon" component={ComingSoonScreen} />
        </Root.Group>
      ) : (
        <Root.Group>
          <Root.Screen name="Onboarding" component={OnboardingNavigator} />
          <Root.Screen name="AuthCallback" component={AuthCallbackScreen} />
        </Root.Group>
      )}
    </Root.Navigator>
  );
}
