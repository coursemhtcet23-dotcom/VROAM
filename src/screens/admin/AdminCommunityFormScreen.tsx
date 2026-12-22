import { useState } from 'react';
import { StyleSheet, View } from 'react-native';

import {
  AppBar,
  AppText,
  Button,
  ChoiceChip,
  ChoiceChipGroup,
  InfoPanel,
  Screen,
  TextField,
} from '../../components';
import {
  COMMUNITY_DESCRIPTION_MAX,
  COMMUNITY_NAME_MAX,
  REASON_MAX,
  communityInputErrors,
  communityTypeOption,
  communityTypes,
  reasonError,
  type CommunityInput,
} from '../../features/admin/admin';
import type { AdminError } from '../../features/admin/adminRepository';
import { useAdminRepository } from '../../features/admin/AdminProvider';
import { newRequestKey } from '../../features/rides/requestKey';
import type { RootStackScreenProps } from '../../navigation/types';
import { spacing } from '../../theme';
import { ReasonPrompt } from './ReasonPrompt';

/**
 * Create a community, or edit or archive one (admins only). Archiving hides the community
 * from browsing and feeds and stops new joins; memberships, rides and history are kept.
 */
export function AdminCommunityFormScreen({
  navigation,
  route,
}: RootStackScreenProps<'AdminCommunityForm'>) {
  const repository = useAdminRepository();
  const existing = route.params?.community ?? null;
  const archived = existing?.status === 'archived';
  const [input, setInput] = useState<CommunityInput>({
    name: existing?.name ?? '',
    type: existing?.type ?? 'college',
    description: existing?.description ?? '',
    accessType: existing?.accessType ?? 'restricted',
  });
  const [reason, setReason] = useState('');
  const [submitted, setSubmitted] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<AdminError | null>(null);
  // One key per form: a retry after a lost response returns the community already created.
  const [requestKey] = useState(newRequestKey);
  const [archiving, setArchiving] = useState(false);
  const [archiveBusy, setArchiveBusy] = useState(false);
  const [archiveError, setArchiveError] = useState<AdminError | null>(null);

  const fieldErrors = submitted ? communityInputErrors(input) : {};
  const reasonInvalid = submitted ? reasonError(reason) : undefined;
  const update = (patch: Partial<CommunityInput>) => setInput((prev) => ({ ...prev, ...patch }));

  const save = async () => {
    setSubmitted(true);
    const errors = communityInputErrors(input);
    if (errors.name || errors.description || reasonError(reason)) return;
    setSaving(true);
    setError(null);
    const result = existing
      ? await repository.updateCommunity(existing.id, input, reason)
      : await repository.createCommunity(requestKey, input, reason);
    setSaving(false);
    if (result.ok) navigation.goBack();
    else setError(result.error);
  };

  const archive = async (archiveReason: string) => {
    if (!existing) return;
    setArchiveBusy(true);
    setArchiveError(null);
    const result = await repository.archiveCommunity(existing.id, archiveReason);
    setArchiveBusy(false);
    if (result.ok) navigation.goBack();
    else setArchiveError(result.error);
  };

  const opening = existing?.accessType === 'restricted' && input.accessType === 'open';

  return (
    <Screen
      testID="admin-community-form"
      header={
        <AppBar
          title={existing ? (archived ? 'Archived community' : 'Edit community') : 'New community'}
          onBack={navigation.goBack}
        />
      }
    >
      {archived ? (
        <InfoPanel
          title="This community is archived"
          message="Archived communities can’t be edited or joined. Their memberships, rides and history are kept."
        />
      ) : null}
      <TextField
        label="Name"
        value={input.name}
        onChangeText={(name) => update({ name })}
        error={fieldErrors.name}
        maxLength={COMMUNITY_NAME_MAX}
        editable={!archived && !saving}
      />
      <ChoiceChipGroup label="Type">
        {communityTypes.map((type) => (
          <ChoiceChip
            key={type}
            label={communityTypeOption(type)}
            selected={input.type === type}
            disabled={archived || saving}
            onPress={() => update({ type })}
          />
        ))}
      </ChoiceChipGroup>
      <TextField
        label="Description (optional)"
        value={input.description}
        onChangeText={(description) => update({ description })}
        error={fieldErrors.description}
        maxLength={COMMUNITY_DESCRIPTION_MAX}
        multiline
        editable={!archived && !saving}
      />
      <View style={styles.group}>
        <AppText variant="subtitle" color="secondary">
          Who can join
        </AppText>
        <ChoiceChipGroup label="Who can join">
          <ChoiceChip
            label="Restricted"
            selected={input.accessType === 'restricted'}
            disabled={archived || saving}
            onPress={() => update({ accessType: 'restricted' })}
          />
          <ChoiceChip
            label="Open"
            selected={input.accessType === 'open'}
            disabled={archived || saving}
            onPress={() => update({ accessType: 'open' })}
          />
        </ChoiceChipGroup>
        <AppText variant="micro" color="secondary">
          {input.accessType === 'open'
            ? 'Anyone signed in can join straight away.'
            : 'People request to join and a moderator or admin approves them.'}
        </AppText>
      </View>
      {opening ? (
        <InfoPanel
          title="Pending requests will be approved"
          message="Making this community open approves its pending requests, except from restricted accounts."
        />
      ) : null}
      {!archived ? (
        <>
          <TextField
            label="Reason"
            helperText="Recorded in the audit log with your name and the time."
            value={reason}
            onChangeText={setReason}
            error={reasonInvalid}
            maxLength={REASON_MAX}
            multiline
            editable={!saving}
          />
          {error ? (
            <InfoPanel tone="danger" live title="Not saved" message={error.message} />
          ) : null}
          <Button
            label={existing ? 'Save changes' : 'Create community'}
            loading={saving}
            onPress={() => void save()}
          />
        </>
      ) : null}
      {existing && !archived ? (
        archiving ? (
          <ReasonPrompt
            title={`Archive ${existing.name}?`}
            message="It disappears from browsing and ride feeds and can’t be joined. Memberships, rides and history are kept."
            confirmLabel="Archive"
            confirmVariant="destructive"
            busy={archiveBusy}
            error={archiveError?.message ?? null}
            onConfirm={(archiveReason) => void archive(archiveReason)}
            onCancel={() => setArchiving(false)}
            testID="admin-archive-prompt"
          />
        ) : (
          <Button label="Archive community" variant="tertiary" onPress={() => setArchiving(true)} />
        )
      ) : null}
    </Screen>
  );
}

const styles = StyleSheet.create({
  group: { gap: spacing.md },
});
