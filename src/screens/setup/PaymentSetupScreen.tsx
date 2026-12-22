import { useState } from 'react';

import { AppBar, AppText, Button, InfoPanel, Screen } from '../../components';
import { useOnboarding } from '../../features/onboarding/OnboardingProvider';
import { UpiIdInput } from '../../features/upi/UpiIdInput';
import {
  draftFromSavedUpiId,
  isUntouchedSavedDraft,
  validateUpiIdDraft,
  type UpiIdErrors,
} from '../../features/upi/upiId';
import type { SetupScreenProps } from '../../navigation/types';

/**
 * Payment setup (Figma 2:14). The UPI ID is optional and only format-checked (see
 * docs/UPI_VALIDATION.md). The Figma "Verify" action and "UPI ID Verified" banner are
 * intentionally omitted because no real verification mechanism exists. The same UPI ID input
 * is used in Profile → UPI ID (VROAM-15).
 */
export function PaymentSetupScreen({ navigation }: SetupScreenProps<'PaymentSetup'>) {
  const { state, saveUpiId } = useOnboarding();
  const saved = state.status === 'ready' ? (state.snapshot.privateDetails?.upiId ?? null) : null;
  const [draft, setDraft] = useState(() => draftFromSavedUpiId(saved));
  const [errors, setErrors] = useState<UpiIdErrors>({});
  const [matched, setMatched] = useState<string | undefined>();
  const [saveError, setSaveError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const save = async (value: string | null) => {
    setSaving(true);
    setSaveError(null);
    const result = await saveUpiId(value);
    setSaving(false);
    if (!result.ok) {
      // What the user typed stays in the fields so they can retry.
      setSaveError(result.error.message);
      return;
    }
    navigation.navigate('CommunitySelection');
  };

  const submit = () => {
    if (isUntouchedSavedDraft(draft, saved)) {
      navigation.navigate('CommunitySelection'); // Nothing to save or clear.
      return;
    }
    const result = validateUpiIdDraft(draft);
    setDraft(result.draft);
    setMatched(result.matched);
    if (!result.ok) {
      setErrors(result.errors);
      return;
    }
    setErrors({});
    if (result.value === saved) {
      navigation.navigate('CommunitySelection'); // Nothing to save or clear.
      return;
    }
    void save(result.value);
  };

  return (
    <Screen
      testID="payment-setup-screen"
      header={
        <AppBar
          title="Add your UPI ID"
          subtitle="We’ll use this to collect & receive payments"
          onBack={navigation.canGoBack() ? navigation.goBack : undefined}
        />
      }
      footer={
        <>
          <Button label="Continue" onPress={submit} loading={saving} />
          <Button
            label="Skip for now"
            variant="tertiary"
            onPress={() => navigation.navigate('CommunitySelection')}
            disabled={saving}
            accessibilityHint="You can add a UPI ID later in Profile."
          />
        </>
      }
    >
      <UpiIdInput
        label="UPI ID (optional)"
        draft={draft}
        onChange={(next) => {
          setDraft(next);
          setErrors({});
          setMatched(undefined);
        }}
        errors={errors}
        matchedHandle={matched}
        editable={!saving}
        onSubmitEditing={submit}
      />
      <AppText variant="caption" color="secondary">
        Not now? You can add or change your UPI ID later in Profile → UPI ID.
      </AppText>
      <InfoPanel
        title="Kept private"
        message="Your UPI ID is only shared with riders who need to pay you, when they choose to pay by UPI."
      />
      {saveError ? (
        <InfoPanel title="Couldn’t save your UPI ID" message={saveError} tone="danger" live />
      ) : null}
    </Screen>
  );
}
