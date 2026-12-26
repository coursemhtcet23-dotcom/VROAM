import { useState } from 'react';
import { StyleSheet, View } from 'react-native';

import {
  AppBar,
  AppText,
  Button,
  ErrorState,
  FormSkeleton,
  InfoPanel,
  Screen,
  SkeletonArea,
  TextField,
} from '../../components';
import type { RepositoryResult } from '../../features/onboarding/onboardingRepository';
import { useOnboarding } from '../../features/onboarding/OnboardingProvider';
import { normalizeIndianPhone, phoneForInput } from '../../features/onboarding/validation';
import type { RootStackScreenProps } from '../../navigation/types';
import { spacing } from '../../theme';

type SaveState =
  | { status: 'idle' }
  | { status: 'saving' }
  | { status: 'saved' }
  | { status: 'failed'; message: string }
  | { status: 'unchanged' };

function PhoneEditor({
  saved,
  savePhone,
}: {
  saved: string | null;
  savePhone: (phone: string) => Promise<RepositoryResult<null>>;
}) {
  const [current, setCurrent] = useState(saved);
  const [phone, setPhone] = useState(() => phoneForInput(saved));
  const [error, setError] = useState<string | undefined>();
  const [save, setSave] = useState<SaveState>({ status: 'idle' });
  const saving = save.status === 'saving';

  const submit = async () => {
    // Required: an empty field is an error, never a way to remove the number.
    const result = normalizeIndianPhone(phone);
    if (!result.ok) {
      setError(result.message);
      return;
    }
    setError(undefined);
    if (result.value === current) {
      setSave({ status: 'unchanged' });
      return;
    }
    setSave({ status: 'saving' });
    const outcome = await savePhone(result.value);
    if (outcome.ok) {
      setCurrent(result.value);
      setSave({ status: 'saved' });
    } else if (outcome.error.kind === 'phoneTaken') {
      setError(outcome.error.message);
      setSave({ status: 'idle' });
    } else {
      setSave({ status: 'failed', message: outcome.error.message });
    }
  };

  return (
    <>
      <View style={styles.current} testID="phone-current">
        <AppText variant="subtitle" color="secondary">
          Saved phone number
        </AppText>
        <AppText variant="label" testID="phone-current-value">
          {current ?? 'None yet'}
        </AppText>
      </View>
      <TextField
        label={current ? 'New phone number' : 'Phone number'}
        value={phone}
        onChangeText={(text) => {
          setPhone(text);
          setError(undefined);
          if (save.status !== 'saving') setSave({ status: 'idle' });
        }}
        error={error}
        helperText="+91 · For ride coordination. This number is not verified."
        keyboardType="phone-pad"
        autoComplete="tel"
        textContentType="telephoneNumber"
        placeholder="98765 43210"
        maxLength={16}
        editable={!saving}
        returnKeyType="done"
        onSubmitEditing={() => void submit()}
        testID="phone-input"
      />
      {save.status === 'saved' ? (
        <InfoPanel
          testID="phone-saved"
          tone="success"
          live
          title="Phone number saved"
          message="Your new number is saved."
        />
      ) : null}
      {save.status === 'unchanged' ? (
        <InfoPanel
          live
          title="Nothing to save"
          message="This is already your saved phone number."
        />
      ) : null}
      {save.status === 'failed' ? (
        <InfoPanel
          testID="phone-save-failed"
          tone="danger"
          live
          title="Couldn’t save your phone number"
          message={`${save.message} Your saved number hasn’t changed.`}
        />
      ) : null}
      <InfoPanel
        title="Kept private"
        message="Your phone number isn’t shown on your profile or to other riders. You can change it here but not remove it."
      />
      <Button
        label={save.status === 'failed' ? 'Try again' : 'Save phone number'}
        onPress={() => void submit()}
        loading={saving}
      />
    </>
  );
}

/**
 * Profile → Phone number (VROAM-25): view and change the saved number. Required since VROAM-25,
 * so it can be changed but not removed; set_my_phone checks again in the database. Format check
 * only: the number is not verified and nothing sets phone_verified_at.
 */
export function PhoneNumberScreen({ navigation }: RootStackScreenProps<'PhoneNumber'>) {
  const { state, reload, savePhone } = useOnboarding();

  return (
    <Screen
      testID="phone-number-screen"
      header={
        <AppBar title="Phone number" subtitle="For ride coordination" onBack={navigation.goBack} />
      }
    >
      {state.status === 'ready' ? (
        <PhoneEditor saved={state.snapshot.privateDetails?.phone ?? null} savePhone={savePhone} />
      ) : state.status === 'error' ? (
        <ErrorState
          status="Couldn’t load"
          title="Your phone number didn’t load"
          description={state.error.message}
          onRetry={() => void reload()}
        />
      ) : (
        <SkeletonArea label="Loading your phone number" testID="phone-number-loading">
          <FormSkeleton fields={1} />
        </SkeletonArea>
      )}
    </Screen>
  );
}

const styles = StyleSheet.create({
  current: { gap: spacing.xs },
});
