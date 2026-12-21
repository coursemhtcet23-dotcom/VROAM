import { useCallback, useState } from 'react';

import { AppBar, AppText, Button, ErrorState, InfoPanel, Screen } from '../../components';
import { signInFailureMessages, type SignInFailureReason } from '../../features/auth/googleSignIn';
import { useGoogleSignInAction } from '../../features/auth/useGoogleSignInAction';
import type { OnboardingScreenProps } from '../../navigation/types';

/** Google sign-in · Failed (Figma 14:13), with retry in place. */
export function SignInFailedScreen({ navigation, route }: OnboardingScreenProps<'SignInFailed'>) {
  const [reason, setReason] = useState<SignInFailureReason>(route.params.reason);
  const onFailed = useCallback((next: SignInFailureReason) => setReason(next), []);
  const { start, busy, cancelled } = useGoogleSignInAction(onFailed);

  return (
    <Screen
      testID="sign-in-failed-screen"
      header={<AppBar title="VROAM" onBack={navigation.goBack} />}
      footer={
        <Button label="Try Google sign-in again" onPress={() => void start()} loading={busy} />
      }
    >
      <ErrorState
        status="Sign-in failed"
        title="Couldn’t sign in with Google"
        description={`Your profile hasn’t changed. ${signInFailureMessages[reason]}`}
      >
        <InfoPanel
          title="Account access"
          message="Google sign-in is the only sign-in method for VROAM."
        />
      </ErrorState>
      {cancelled ? (
        <AppText variant="subtitle" color="secondary" accessibilityLiveRegion="polite">
          Sign-in was cancelled.
        </AppText>
      ) : null}
    </Screen>
  );
}
