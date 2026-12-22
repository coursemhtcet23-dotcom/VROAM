import { useFocusEffect } from '@react-navigation/native';
import { useCallback, useState } from 'react';
import { StyleSheet, View } from 'react-native';

import {
  AppBar,
  AppText,
  Button,
  ConfirmationSheet,
  ErrorState,
  InfoPanel,
  LoadingState,
  Screen,
} from '../../components';
import {
  blockerCopy,
  DELETION_PROCESSING_DAYS,
  deletedItems,
  keptItems,
  type DeletionBlocker,
  type MyAccountDeletion,
} from '../../features/admin/accountDeletion';
import type { AdminError } from '../../features/admin/adminRepository';
import { useAdminRepository } from '../../features/admin/AdminProvider';
import { useAuth } from '../../features/auth/AuthProvider';
import type { RootStackScreenProps } from '../../navigation/types';
import { spacing } from '../../theme';

type LoadState =
  | { status: 'loading' }
  | { status: 'error'; error: AdminError }
  | { status: 'ready'; mine: MyAccountDeletion };

const formatDay = (date: Date) =>
  date.toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' });

function Bullets({ items, testID }: { items: readonly string[]; testID?: string }) {
  return (
    <View style={styles.bullets} testID={testID}>
      {items.map((item) => (
        <AppText key={item} variant="subtitle" color="secondary">
          {`• ${item}`}
        </AppText>
      ))}
    </View>
  );
}

/**
 * Profile → Delete account (VROAM-14). The user asks for their own account to be deleted;
 * an admin processes the request. The backend refuses while rides or payments are
 * unfinished and says which, and the user is signed out only after it confirms the request.
 * After signing in again they see the pending request here and can cancel it.
 */
export function DeleteAccountScreen({ navigation }: RootStackScreenProps<'DeleteAccount'>) {
  const repository = useAdminRepository();
  const { signOut } = useAuth();
  const [state, setState] = useState<LoadState>({ status: 'loading' });
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [actionError, setActionError] = useState<AdminError | null>(null);
  const [signOutError, setSignOutError] = useState<string | null>(null);

  const load = useCallback(async () => {
    const result = await repository.getMyDeletion();
    setState(
      result.ok ? { status: 'ready', mine: result.data } : { status: 'error', error: result.error },
    );
  }, [repository]);

  useFocusEffect(
    useCallback(() => {
      void load();
    }, [load]),
  );

  const showBlockers = (blockers: DeletionBlocker[]) =>
    setState((current) =>
      current.status === 'ready'
        ? { status: 'ready', mine: { ...current.mine, blockers } }
        : current,
    );

  const request = async () => {
    setBusy(true);
    setActionError(null);
    const result = await repository.requestDeletion();
    if (!result.ok) {
      setBusy(false);
      setConfirming(false);
      setActionError(result.error);
      if (result.error.kind === 'deletionBlocked' && result.error.blockers) {
        showBlockers(result.error.blockers);
      }
      return;
    }
    // The request is saved; only now sign out.
    const signedOut = await signOut();
    setBusy(false);
    setConfirming(false);
    if (!signedOut.ok) {
      setSignOutError(signedOut.message);
      void load();
    }
  };

  const cancel = async () => {
    setBusy(true);
    setActionError(null);
    const result = await repository.cancelDeletion();
    setBusy(false);
    if (!result.ok) {
      setActionError(result.error);
      return;
    }
    void load();
  };

  const header = <AppBar title="Delete account" onBack={navigation.goBack} />;

  if (state.status === 'loading') {
    return (
      <Screen testID="delete-account-screen" header={header}>
        <LoadingState label="Checking your account…" />
      </Screen>
    );
  }
  if (state.status === 'error') {
    return (
      <Screen testID="delete-account-screen" header={header}>
        <ErrorState
          status="Couldn’t load"
          title="Account details didn’t load"
          description={state.error.message}
          onRetry={() => {
            setState({ status: 'loading' });
            void load();
          }}
        />
      </Screen>
    );
  }

  const { mine } = state;
  const errorPanel =
    actionError && actionError.kind !== 'deletionBlocked' ? (
      <InfoPanel tone="danger" live title="That didn’t work" message={actionError.message} />
    ) : null;
  const signOutPanel = signOutError ? (
    <InfoPanel
      tone="danger"
      live
      title="Request saved, but you’re still signed in"
      message={`${signOutError} Your deletion request was saved. Sign out from Profile.`}
    />
  ) : null;

  if (mine.status === 'requested') {
    return (
      <Screen testID="delete-account-screen" header={header}>
        <InfoPanel
          testID="delete-account-pending"
          tone="brand"
          title="Deletion requested"
          message={`You asked on ${mine.requestedAt ? formatDay(mine.requestedAt) : 'an earlier date'}. An admin will delete your account within ${DELETION_PROCESSING_DAYS} days. Until then you can’t post rides, request seats or join communities. Cancel the request to keep using VROAM.`}
        />
        {signOutPanel}
        {errorPanel}
        <Button
          label="Cancel deletion request"
          variant="secondary"
          loading={busy}
          onPress={() => void cancel()}
          testID="delete-account-cancel"
        />
      </Screen>
    );
  }

  if (mine.isStaff) {
    return (
      <Screen testID="delete-account-screen" header={header}>
        <InfoPanel
          testID="delete-account-staff"
          title="Staff accounts can’t be deleted here"
          message="Ask the VROAM operator to remove your staff role first. You can then request deletion like anyone else."
        />
      </Screen>
    );
  }

  const blocked = mine.blockers.length > 0;
  return (
    <Screen testID="delete-account-screen" header={header}>
      <AppText variant="subtitle" color="secondary">
        {`Ask for your VROAM account to be deleted. An admin processes requests within ${DELETION_PROCESSING_DAYS} days, and you can cancel until then.`}
      </AppText>
      <View style={styles.section}>
        <AppText variant="subtitleStrong" accessibilityRole="header">
          What’s deleted
        </AppText>
        <Bullets items={deletedItems} testID="delete-account-deleted" />
      </View>
      <View style={styles.section}>
        <AppText variant="subtitleStrong" accessibilityRole="header">
          What’s kept
        </AppText>
        <Bullets items={keptItems} testID="delete-account-kept" />
      </View>
      {blocked ? (
        <InfoPanel
          testID="delete-account-blockers"
          tone="danger"
          live={actionError?.kind === 'deletionBlocked'}
          title="Finish these first"
          message={mine.blockers.map((b) => `• ${blockerCopy[b]}`).join('\n')}
        />
      ) : null}
      {signOutPanel}
      {errorPanel}
      <Button
        label="Request account deletion"
        variant="destructive"
        disabled={blocked}
        accessibilityHint={blocked ? 'Finish your rides and payments first' : undefined}
        onPress={() => {
          setActionError(null);
          setConfirming(true);
        }}
        testID="delete-account-request"
      />
      <ConfirmationSheet
        visible={confirming}
        title="Delete your VROAM account?"
        message={`We’ll sign you out once your request is saved. An admin deletes your account within ${DELETION_PROCESSING_DAYS} days; until then you can sign in and cancel.`}
        confirmLabel="Request deletion"
        confirmVariant="destructive"
        busy={busy}
        onConfirm={() => void request()}
        onCancel={() => setConfirming(false)}
      />
    </Screen>
  );
}

const styles = StyleSheet.create({
  section: { gap: spacing.md },
  bullets: { gap: spacing.sm },
});
