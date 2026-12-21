import { useEffect, useState } from 'react';

import { AppBar, Button, ErrorState, LoadingState, Screen } from '../components';
import { useAuth } from '../features/auth/AuthProvider';
import { signInFailureMessages, type SignInFailureReason } from '../features/auth/googleSignIn';
import { readAuthCallbackParams } from '../features/auth/oauthCallback';
import type { RootStackScreenProps } from '../navigation/types';

/**
 * Deep-link target for the Supabase OAuth redirect (`vroam://auth/callback?code=…`). It
 * exchanges the PKCE code; on success the session switches the navigator to the signed-in
 * area, so this screen only ever shows progress or a recoverable error.
 */
export function AuthCallbackScreen({ navigation, route }: RootStackScreenProps<'AuthCallback'>) {
  const { completeSignInFromCallback } = useAuth();
  const [failure, setFailure] = useState<SignInFailureReason | null>(null);
  const params = route.params ?? {};
  const { code, error, error_description: errorDescription } = params;

  useEffect(() => {
    let active = true;
    const callback = readAuthCallbackParams({ code, error, error_description: errorDescription });
    void completeSignInFromCallback(callback).then((result) => {
      if (active && result.kind === 'failed') setFailure(result.reason);
    });
    return () => {
      active = false;
    };
  }, [completeSignInFromCallback, code, error, errorDescription]);

  const backToSignIn = () =>
    navigation.reset({ index: 0, routes: [{ name: 'Onboarding', params: { screen: 'SignIn' } }] });

  if (!failure) {
    return (
      <Screen testID="auth-callback-screen" scroll={false}>
        <LoadingState label="Finishing sign-in…" />
      </Screen>
    );
  }

  return (
    <Screen
      testID="auth-callback-screen"
      header={<AppBar title="VROAM" onBack={backToSignIn} />}
      footer={<Button label="Back to sign in" onPress={backToSignIn} />}
    >
      <ErrorState
        status="Sign-in failed"
        title="Couldn’t sign in with Google"
        description={`Your profile hasn’t changed. ${signInFailureMessages[failure]}`}
      />
    </Screen>
  );
}
