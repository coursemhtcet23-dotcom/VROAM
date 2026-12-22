import Ionicons from '@expo/vector-icons/Ionicons';
import { useCallback, useState } from 'react';
import { StyleSheet } from 'react-native';

import { AppText, Button, InfoPanel, Screen } from '../../components';
import { PRIVACY_POLICY_URL } from '../../config/app';
import { useAuth } from '../../features/auth/AuthProvider';
import type { SignInFailureReason } from '../../features/auth/googleSignIn';
import { useGoogleSignInAction } from '../../features/auth/useGoogleSignInAction';
import { openPrivacyPolicy } from '../../features/legal/openPrivacyPolicy';
import { usePush } from '../../features/push/PushProvider';
import type { OnboardingScreenProps } from '../../navigation/types';
import { colors, spacing } from '../../theme';

/**
 * Sign in · Google (Figma 2:6). Google via Supabase Auth is the only sign-in method. The
 * age and privacy line (VROAM-14) is not in the Figma frame: Google Play requires the policy
 * link in the app, and VROAM is for people aged 18 and over.
 */
export function SignInScreen({ navigation }: OnboardingScreenProps<'SignIn'>) {
  const { state } = useAuth();
  const onFailed = useCallback(
    (reason: SignInFailureReason) => navigation.navigate('SignInFailed', { reason }),
    [navigation],
  );
  const { start, busy, cancelled } = useGoogleSignInAction(onFailed);
  const notice = state.status === 'signedOut' ? state.notice : undefined;
  // A tapped push opens after sign-in (VROAM-16).
  const { pendingTap } = usePush();
  const [policyError, setPolicyError] = useState(false);

  return (
    <Screen testID="sign-in-screen" contentStyle={styles.content}>
      <AppText variant="heading" accessibilityRole="header">
        Welcome to VROAM
      </AppText>
      <AppText variant="subtitle" color="secondary">
        Sign in with Google to get started. You’ll add your phone number and profile details next.
      </AppText>
      {notice ? <InfoPanel title="Signed out" message={notice} live /> : null}
      {pendingTap ? (
        <InfoPanel
          testID="sign-in-push-pending"
          title="Sign in to see this update"
          message="Sign in to the account the notification was sent to, and we’ll open it for you."
          live
        />
      ) : null}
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
      <AppText variant="caption" color="secondary" align="center" testID="sign-in-consent">
        By continuing you confirm you are 18 or older and agree to the{' '}
        <AppText
          variant="caption"
          color="brand"
          accessibilityRole="link"
          accessibilityHint="Opens the VROAM privacy policy in a browser."
          onPress={() => {
            setPolicyError(false);
            void openPrivacyPolicy().then((opened) => setPolicyError(!opened));
          }}
          style={styles.link}
          testID="sign-in-privacy-link"
        >
          Privacy Policy
        </AppText>
        .
      </AppText>
      {policyError ? (
        <InfoPanel
          tone="danger"
          live
          title="Couldn’t open the privacy policy"
          message={`Visit ${PRIVACY_POLICY_URL} in your browser.`}
        />
      ) : null}
      <AppText variant="micro" color="secondary" align="center">
        Sign-in powered by Supabase Auth
      </AppText>
    </Screen>
  );
}

const styles = StyleSheet.create({
  // Figma places the welcome copy 157pt from the frame top (below a 156pt header).
  content: { paddingTop: spacing.xxxl * 4 },
  link: { textDecorationLine: 'underline' },
});
