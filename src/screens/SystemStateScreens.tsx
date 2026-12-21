import { useState } from 'react';

import { AppBar, Button, ErrorState, Screen } from '../components';
import { useAuth } from '../features/auth/AuthProvider';
import { useOnboarding } from '../features/onboarding/OnboardingProvider';

/** Shown when the Supabase URL/publishable key are not configured for this build. */
export function ConfigErrorScreen() {
  const { state } = useAuth();
  const detail = state.status === 'misconfigured' ? state.message : undefined;
  return (
    <Screen testID="config-error-screen" header={<AppBar title="VROAM" />}>
      <ErrorState
        status="Setup required"
        title="VROAM isn’t configured"
        description={
          detail ??
          'Add the Supabase project URL and publishable key to .env.local, then restart the app.'
        }
      />
    </Screen>
  );
}

/** Signed in, but the profile could not be loaded (offline, expired session, …). */
export function AccountErrorScreen() {
  const { signOut } = useAuth();
  const { state, reload } = useOnboarding();
  const [signOutError, setSignOutError] = useState<string | null>(null);
  const [signingOut, setSigningOut] = useState(false);
  const message = state.status === 'error' ? state.error.message : 'We couldn’t load your profile.';

  const handleSignOut = async () => {
    setSigningOut(true);
    const result = await signOut();
    setSigningOut(false);
    setSignOutError(result.ok ? null : result.message);
  };

  return (
    <Screen
      testID="account-error-screen"
      header={<AppBar title="VROAM" />}
      footer={
        <>
          <Button label="Try again" onPress={() => void reload()} disabled={signingOut} />
          <Button
            label="Sign out"
            variant="secondary"
            onPress={() => void handleSignOut()}
            loading={signingOut}
          />
        </>
      }
    >
      <ErrorState
        status="Couldn’t load profile"
        title="We couldn’t load your account"
        description={signOutError ?? message}
      />
    </Screen>
  );
}
