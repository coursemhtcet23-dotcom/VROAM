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
} from '../../components';
import type { RepositoryResult } from '../../features/onboarding/onboardingRepository';
import { useOnboarding } from '../../features/onboarding/OnboardingProvider';
import { UpiIdInput } from '../../features/upi/UpiIdInput';
import {
  draftFromSavedUpiId,
  isUntouchedSavedDraft,
  validateUpiIdDraft,
  type UpiIdErrors,
} from '../../features/upi/upiId';
import type { RootStackScreenProps } from '../../navigation/types';
import { spacing } from '../../theme';

type SaveState =
  | { status: 'idle' }
  | { status: 'saving' }
  | { status: 'saved'; value: string }
  | { status: 'failed'; message: string }
  | { status: 'unchanged' };

function UpiIdEditor({
  saved,
  saveUpiId,
}: {
  saved: string | null;
  saveUpiId: (upiId: string) => Promise<RepositoryResult<null>>;
}) {
  // The value the backend last confirmed; the fields start from it and keep what's typed.
  const [current, setCurrent] = useState(saved);
  const [draft, setDraft] = useState(() => draftFromSavedUpiId(saved));
  const [errors, setErrors] = useState<UpiIdErrors>({});
  const [matched, setMatched] = useState<string | undefined>();
  const [save, setSave] = useState<SaveState>({ status: 'idle' });
  const saving = save.status === 'saving';

  const submit = async () => {
    if (current !== null && isUntouchedSavedDraft(draft, current)) {
      setErrors({});
      setSave({ status: 'unchanged' });
      return;
    }
    const result = validateUpiIdDraft(draft);
    setDraft(result.draft);
    setMatched(result.matched);
    if (!result.ok) {
      setErrors(result.errors);
      return;
    }
    // There is no way to remove a UPI ID here; an empty input is not saved.
    if (result.value === null) {
      setErrors({ name: 'Enter your UPI ID.' });
      return;
    }
    setErrors({});
    if (result.value === current) {
      setSave({ status: 'unchanged' });
      return;
    }
    setSave({ status: 'saving' });
    const outcome = await saveUpiId(result.value);
    if (outcome.ok) {
      setCurrent(result.value);
      setSave({ status: 'saved', value: result.value });
    } else {
      setSave({ status: 'failed', message: outcome.error.message });
    }
  };

  return (
    <>
      <View style={styles.current} testID="upi-current">
        <AppText variant="subtitle" color="secondary">
          Saved UPI ID
        </AppText>
        <AppText variant="label" testID="upi-current-value">
          {current ?? 'None yet'}
        </AppText>
      </View>
      <UpiIdInput
        label={current ? 'New UPI ID' : 'UPI ID'}
        draft={draft}
        onChange={(next) => {
          setDraft(next);
          setErrors({});
          setMatched(undefined);
          if (save.status !== 'saving') setSave({ status: 'idle' });
        }}
        errors={errors}
        matchedHandle={matched}
        editable={!saving}
        onSubmitEditing={() => void submit()}
      />
      {save.status === 'saved' ? (
        <InfoPanel
          testID="upi-saved"
          tone="success"
          live
          title="UPI ID saved"
          message={`Riders will pay ${save.value} the next time they open a UPI payment to you.`}
        />
      ) : null}
      {save.status === 'unchanged' ? (
        <InfoPanel live title="Nothing to save" message="This is already your saved UPI ID." />
      ) : null}
      {save.status === 'failed' ? (
        <InfoPanel
          testID="upi-save-failed"
          tone="danger"
          live
          title="Couldn’t save your UPI ID"
          message={`${save.message} Your saved UPI ID hasn’t changed.`}
        />
      ) : null}
      <InfoPanel
        title="When a new UPI ID is used"
        message="Riders who still owe you will use your new UPI ID the next time they open a UPI payment to you. Payments that are already made or reported don’t change."
      />
      <InfoPanel
        title="Kept private"
        message="Your UPI ID is only shared with riders who need to pay you, when they choose to pay by UPI."
      />
      <Button
        label={save.status === 'failed' ? 'Try again' : 'Save UPI ID'}
        onPress={() => void submit()}
        loading={saving}
      />
    </>
  );
}

/**
 * Profile → UPI ID (VROAM-15): add a UPI ID, or view and change the saved one, with the same
 * input as setup. Saved through set_my_upi_id, which checks the format again and only ever
 * changes the signed-in user's own row. Nothing here verifies the ID or sets upi_verified_at.
 */
export function UpiIdScreen({ navigation }: RootStackScreenProps<'UpiId'>) {
  const { state, reload, saveUpiId } = useOnboarding();

  return (
    <Screen
      testID="upi-id-screen"
      header={
        <AppBar
          title="UPI ID"
          subtitle="Riders use it to pay you their share"
          onBack={navigation.goBack}
        />
      }
    >
      {state.status === 'ready' ? (
        <UpiIdEditor saved={state.snapshot.privateDetails?.upiId ?? null} saveUpiId={saveUpiId} />
      ) : state.status === 'error' ? (
        <ErrorState
          status="Couldn’t load"
          title="Your UPI ID didn’t load"
          description={state.error.message}
          onRetry={() => void reload()}
        />
      ) : (
        <SkeletonArea label="Loading your UPI ID" testID="upi-id-loading">
          <FormSkeleton fields={2} />
        </SkeletonArea>
      )}
    </Screen>
  );
}

const styles = StyleSheet.create({
  current: { gap: spacing.xs },
});
