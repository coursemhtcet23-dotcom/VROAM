import { useMemo, useState } from 'react';
import { StyleSheet, View } from 'react-native';

import { AppBar, Avatar, Button, InfoPanel, Screen, TextField } from '../../components';
import { useAuth } from '../../features/auth/AuthProvider';
import { useOnboarding } from '../../features/onboarding/OnboardingProvider';
import { readGoogleIdentity } from '../../features/onboarding/onboardingStage';
import {
  DISPLAY_NAME_MAX_LENGTH,
  normalizeIndianPhone,
  phoneForInput,
  validateDisplayName,
} from '../../features/onboarding/validation';
import type { SetupScreenProps } from '../../navigation/types';
import { spacing } from '../../theme';

const PROFILE_AVATAR_SIZE = 86;

/** Profile setup (Figma 2:10). Name is prefilled from Google; phone is optional and unverified. */
export function ProfileSetupScreen({ navigation }: SetupScreenProps<'ProfileSetup'>) {
  const { state: authState, signOut } = useAuth();
  const { state, saveProfile } = useOnboarding();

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
  const [phone, setPhone] = useState(phoneForInput(snapshot?.privateDetails?.phone));
  const [nameError, setNameError] = useState<string | undefined>();
  const [phoneError, setPhoneError] = useState<string | undefined>();
  const [saveError, setSaveError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const submit = async () => {
    const nameResult = validateDisplayName(name);
    const phoneResult = normalizeIndianPhone(phone);
    setNameError(nameResult.ok ? undefined : nameResult.message);
    setPhoneError(phoneResult.ok ? undefined : phoneResult.message);
    if (!nameResult.ok || !phoneResult.ok) return;

    setSaving(true);
    setSaveError(null);
    const result = await saveProfile({
      displayName: nameResult.value,
      profilePhotoUrl: photoUrl,
      phone: phoneResult.value,
    });
    setSaving(false);
    if (!result.ok) {
      if (result.error.kind === 'phoneTaken') setPhoneError(result.error.message);
      else setSaveError(result.error.message);
      return;
    }
    navigation.navigate('PaymentSetup');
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
      <TextField
        label="Phone number (optional)"
        value={phone}
        onChangeText={setPhone}
        error={phoneError}
        helperText="+91 · For ride coordination. This number is not verified."
        keyboardType="phone-pad"
        autoComplete="tel"
        textContentType="telephoneNumber"
        placeholder="98765 43210"
        maxLength={16}
        returnKeyType="done"
        onSubmitEditing={() => void submit()}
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
