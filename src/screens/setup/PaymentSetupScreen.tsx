import { useState } from 'react';

import { AppBar, Button, InfoPanel, Screen, TextField } from '../../components';
import { useOnboarding } from '../../features/onboarding/OnboardingProvider';
import { validateUpiIdFormat } from '../../features/onboarding/validation';
import type { SetupScreenProps } from '../../navigation/types';

/**
 * Payment setup (Figma 2:14). The UPI ID is optional and only format-checked (see
 * docs/UPI_VALIDATION.md). The Figma "Verify" action and "UPI ID Verified" banner are
 * intentionally omitted because no real verification mechanism exists.
 */
export function PaymentSetupScreen({ navigation }: SetupScreenProps<'PaymentSetup'>) {
  const { state, saveUpiId } = useOnboarding();
  const saved = state.status === 'ready' ? (state.snapshot.privateDetails?.upiId ?? '') : '';
  const [upiId, setUpiId] = useState(saved);
  const [error, setError] = useState<string | undefined>();
  const [saveError, setSaveError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const save = async (value: string | null) => {
    setSaving(true);
    setSaveError(null);
    const result = await saveUpiId(value);
    setSaving(false);
    if (!result.ok) {
      if (result.error.kind === 'invalidInput') setError(result.error.message);
      else setSaveError(result.error.message);
      return;
    }
    navigation.navigate('CommunitiesHandoff');
  };

  const submit = () => {
    const result = validateUpiIdFormat(upiId);
    if (!result.ok) {
      setError(result.message);
      return;
    }
    setError(undefined);
    if (result.value === null && !saved) {
      navigation.navigate('CommunitiesHandoff'); // Nothing to save or clear.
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
            onPress={() => navigation.navigate('CommunitiesHandoff')}
            disabled={saving}
            accessibilityHint="You can add a UPI ID later, before you need to receive payments."
          />
        </>
      }
    >
      <TextField
        label="UPI ID (optional)"
        value={upiId}
        onChangeText={setUpiId}
        error={error}
        helperText="We only check the format (name@bank). This doesn’t confirm the account or that it can receive money."
        placeholder="name@bank"
        autoCapitalize="none"
        autoCorrect={false}
        keyboardType="email-address"
        returnKeyType="done"
        onSubmitEditing={submit}
      />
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
