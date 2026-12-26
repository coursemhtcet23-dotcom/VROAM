import { useState } from 'react';

import {
  AppBar,
  Button,
  ErrorState,
  FormSkeleton,
  InfoPanel,
  Screen,
  SkeletonArea,
} from '../../components';
import {
  ContactDetailsFields,
  useContactDetailsForm,
} from '../../features/onboarding/ContactDetailsFields';
import type { OnboardingSnapshot } from '../../features/onboarding/onboardingRepository';
import { useOnboarding } from '../../features/onboarding/OnboardingProvider';
import type { RootStackScreenProps } from '../../navigation/types';

/** Why the details are asked for, for the subtitle. */
export type ContactDetailsReason = 'ride' | 'request';

const SUBTITLE: Record<ContactDetailsReason, string> = {
  ride: 'Needed before you post a ride',
  request: 'Needed before you request a seat',
};

function ContactDetailsForm({
  snapshot,
  onSaved,
}: {
  snapshot: OnboardingSnapshot;
  onSaved: () => void;
}) {
  const { saveSetupDetails } = useOnboarding();
  const contact = useContactDetailsForm({
    phone: snapshot.privateDetails?.phone ?? null,
    upiId: snapshot.privateDetails?.upiId ?? null,
  });
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);

  const submit = async () => {
    const details = contact.validate();
    const profile = snapshot.profile;
    if (!details || !profile) return;
    setSaving(true);
    setSaveError(null);
    // Saved together with the name and photo already on the profile, which don't change.
    const result = await saveSetupDetails({
      displayName: profile.displayName,
      profilePhotoUrl: profile.profilePhotoUrl,
      ...details,
    });
    setSaving(false);
    if (!result.ok) {
      if (result.error.kind === 'phoneTaken') contact.setPhoneError(result.error.message);
      else setSaveError(result.error.message);
      return;
    }
    onSaved();
  };

  return (
    <>
      <InfoPanel
        title="Your phone number and UPI ID are now required"
        message="Riders and creators need them to coordinate and to pay each other. Add them once; you can change them later in Profile."
      />
      <ContactDetailsFields {...contact.fields} editable={!saving} onSubmit={() => void submit()} />
      <InfoPanel
        title="Kept private"
        message="Your phone number and UPI ID aren’t shown on your profile. Your UPI ID is shared only with riders who pay you by UPI."
      />
      {saveError ? (
        <InfoPanel title="Couldn’t save your details" message={saveError} tone="danger" live />
      ) : null}
      <Button label="Save and continue" onPress={() => void submit()} loading={saving} />
    </>
  );
}

/**
 * Asks an account set up before VROAM-25 for the phone number and UPI ID it lacks, before it
 * creates a ride or requests a seat. Other features (finishing and settling current rides,
 * chat, account deletion) never send people here. Format check only: nothing is verified.
 */
export function ContactDetailsScreen({
  navigation,
  route,
}: RootStackScreenProps<'ContactDetails'>) {
  const { state, reload } = useOnboarding();
  const reason = route.params?.reason ?? 'ride';

  return (
    <Screen
      testID="contact-details-screen"
      header={
        <AppBar
          title="Add your phone number and UPI ID"
          subtitle={SUBTITLE[reason]}
          onBack={navigation.goBack}
        />
      }
    >
      {state.status === 'ready' ? (
        <ContactDetailsForm snapshot={state.snapshot} onSaved={navigation.goBack} />
      ) : state.status === 'error' ? (
        <ErrorState
          status="Couldn’t load"
          title="Your details didn’t load"
          description={state.error.message}
          onRetry={() => void reload()}
        />
      ) : (
        <SkeletonArea label="Loading your details" testID="contact-details-loading">
          <FormSkeleton fields={3} />
        </SkeletonArea>
      )}
    </Screen>
  );
}
