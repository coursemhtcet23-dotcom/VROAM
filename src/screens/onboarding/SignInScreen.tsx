import Ionicons from '@expo/vector-icons/Ionicons';
import { useCallback } from 'react';
import { StyleSheet } from 'react-native';

import { AppText, Button, InfoPanel, Screen } from '../../components';
import { useAuth } from '../../features/auth/AuthProvider';
import type { SignInFailureReason } from '../../features/auth/googleSignIn';
import { getAuthRedirectUrl } from '../../features/auth/redirectUrl';
import { useGoogleSignInAction } from '../../features/auth/useGoogleSignInAction';
import type { OnboardingScreenProps } from '../../navigation/types';
import { colors, spacing } from '../../theme';

/** Sign in · Google (Figma 2:6). Google via Supabase Auth is the only sign-in method. */
export function SignInScreen({ navigation }: OnboardingScreenProps<'SignIn'>) {
  const { state } = useAuth();
  const onFailed = useCallback(
    (reason: SignInFailureReason) => navigation.navigate('SignInFailed', { reason }),
    [navigation],
  );
  const { start, busy, cancelled } = useGoogleSignInAction(onFailed);
  const notice = state.status === 'signedOut' ? state.notice : undefined;

  return (
    <Screen testID="sign-in-screen" contentStyle={styles.content}>
      <AppText variant="heading" accessibilityRole="header">
        Welcome to VROAM
      </AppText>
      <AppText variant="subtitle" color="secondary">
        Sign in with Google to get started. You’ll add your phone number and profile details next.
      </AppText>
      {notice ? <InfoPanel title="Signed out" message={notice} live /> : null}
      <Button
        label="Continue with Google"
        leading={<Ionicons name="logo-google" size={16} color={colors.textOnPrimary} />}
        onPress={() => void start()}
        loading={busy}
        accessibilityHint="Opens Google in a secure browser window."
      />
      {cancelled ? (
        <AppText
          variant="subtitle"
          color="secondary"
          align="center"
          accessibilityLiveRegion="polite"
        >
          Sign-in was cancelled. You can try again when you’re ready.
        </AppText>
      ) : null}
      <AppText variant="micro" color="secondary" align="center">
        Sign-in powered by Supabase Auth
      </AppText>
      {__DEV__ ? (
        <InfoPanel
          title="Developer: sign-in return address"
          message={`${getAuthRedirectUrl()}\nAdd this (or exp://** for Expo Go) to Supabase → Authentication → Redirect URLs. If Google keeps loading after Continue, it is missing.`}
          testID="dev-redirect-url"
        />
      ) : null}
    </Screen>
  );
}

const styles = StyleSheet.create({
  // Figma places the welcome copy 157pt from the frame top (below a 156pt header).
  content: { paddingTop: spacing.xxxl * 4 },
});
