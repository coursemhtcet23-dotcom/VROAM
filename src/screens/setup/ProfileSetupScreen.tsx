import { useMemo, useState } from 'react';
import { StyleSheet, View } from 'react-native';

import { AppBar, Avatar, Button, InfoPanel, Screen, TextField } from '../../components';
import { useAuth } from '../../features/auth/AuthProvider';
import {
  ContactDetailsFields,
  useContactDetailsForm,
} from '../../features/onboarding/ContactDetailsFields';
import { useOnboarding } from '../../features/onboarding/OnboardingProvider';
import { readGoogleIdentity } from '../../features/onboarding/onboardingStage';
import { DISPLAY_NAME_MAX_LENGTH, validateDisplayName } from '../../features/onboarding/validation';
import type { SetupScreenProps } from '../../navigation/types';
import { spacing } from '../../theme';

const PROFILE_AVATAR_SIZE = 86;

/**
 * Profile setup (Figma 2:10, with the UPI ID from 2:14 merged in by VROAM-25). Name is
 * prefilled from Google. The phone number and UPI ID are required and format-checked only:
 * neither is verified, and no "Verified" wording is shown. Someone who left setup halfway
 * comes back here with what they saved filled in.
 */
export function ProfileSetupScreen({ navigation }: SetupScreenProps<'ProfileSetup'>) {
  const { state: authState, signOut } = useAuth();
  const { state, saveSetupDetails } = useOnboarding();

  const identity = useMemo(
    () =>
      authState.status === 'signedIn'
        ? readGoogleIdentity(authState.session.user)
        : { email: null, fullName: null, avatarUrl: null },
    [authState],
  );
  const snapshot = state.status === 'ready' ? state.snapshot : null;
  const photoUrl = snapshot?.profile?.profilePhotoUrl ?? identity.avatarUrl;

  const [name, setName] = useState(snapshot?.profile?.displayName ?? identity.fullName ?? '');
  const contact = useContactDetailsForm({
    phone: snapshot?.privateDetails?.phone ?? null,
    upiId: snapshot?.privateDetails?.upiId ?? null,
  });
  const [nameError, setNameError] = useState<string | undefined>();
  const [saveError, setSaveError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const submit = async () => {
    const nameResult = validateDisplayName(name);
    const details = contact.validate();
    setNameError(nameResult.ok ? undefined : nameResult.message);
    if (!nameResult.ok || !details) return;

    setSaving(true);
    setSaveError(null);
    const result = await saveSetupDetails({
      displayName: nameResult.value,
      profilePhotoUrl: photoUrl,
      ...details,
    });
    setSaving(false);
    if (!result.ok) {
      // What was typed stays in the fields so the user can fix it and try again.
      if (result.error.kind === 'phoneTaken') contact.setPhoneError(result.error.message);
      else setSaveError(result.error.message);
      return;
    }
    navigation.navigate('CommunitySelection');
  };

  return (
    <Screen
      testID="profile-setup-screen"
      header={<AppBar title="Set up your profile" subtitle="Add your details after signing in" />}
      footer={
        <>
          <Button label="Continue" onPress={() => void submit()} loading={saving} />
          <Button
            label="Use a different Google account"
            variant="tertiary"
            onPress={() =>
              void signOut().then((result) => {
                if (!result.ok) setSaveError(result.message);
              })
            }
            disabled={saving}
          />
        </>
      }
    >
      <View style={styles.photo}>
        <Avatar
          size={PROFILE_AVATAR_SIZE}
          source={photoUrl ? { uri: photoUrl } : undefined}
          name={name}
        />
      </View>
      <TextField
        label="Full Name"
        value={name}
        onChangeText={setName}
        error={nameError}
        autoComplete="name"
        textContentType="name"
        autoCapitalize="words"
        maxLength={DISPLAY_NAME_MAX_LENGTH}
        returnKeyType="next"
      />
      <TextField
        label="Email from Google"
        value={identity.email ?? ''}
        editable={false}
        helperText="Managed by your Google account."
      />
      <ContactDetailsFields {...contact.fields} editable={!saving} onSubmit={() => void submit()} />
      <InfoPanel
        title="Kept private"
        message="Your phone number and UPI ID aren’t shown on your profile. Your UPI ID is shared only with riders who pay you by UPI."
      />
      {saveError ? (
        <InfoPanel title="Couldn’t save your profile" message={saveError} tone="danger" live />
      ) : null}
    </Screen>
  );
}

const styles = StyleSheet.create({
  photo: { alignItems: 'center', marginBottom: spacing.xs },
});
