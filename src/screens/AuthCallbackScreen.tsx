import { AppBar, Button, ErrorState, Screen } from '../components';
import type { RootStackScreenProps } from '../navigation/types';

/**
 * Deep-link target for the future Supabase OAuth redirect (`vroam://auth/callback`).
 * Task 01 only reserves the route; it does not read tokens or create a session.
 */
export function AuthCallbackScreen({ navigation }: RootStackScreenProps<'AuthCallback'>) {
  const backToSignIn = () =>
    navigation.reset({
      index: 0,
      routes: [{ name: 'Onboarding', params: { screen: 'SignIn' } }],
    });

  return (
    <Screen
      testID="auth-callback-screen"
      header={<AppBar title="VROAM" onBack={backToSignIn} />}
      footer={<Button label="Back to sign in" onPress={backToSignIn} />}
    >
      <ErrorState
        status="Sign-in unavailable"
        title="Sign-in isn’t available yet"
        description="Google sign-in will be enabled in an upcoming update. Your account hasn’t changed."
      />
    </Screen>
  );
}
