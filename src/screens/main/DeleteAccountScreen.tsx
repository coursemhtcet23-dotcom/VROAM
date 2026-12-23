import { useFocusEffect } from '@react-navigation/native';
import { useCallback, useState } from 'react';
import { StyleSheet, View } from 'react-native';

import {
  AppBar,
  AppText,
  Button,
  ConfirmationSheet,
  ErrorState,
  FormSkeleton,
  InfoPanel,
  Screen,
  SkeletonArea,
} from '../../components';
import {
  blockerCopy,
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
  | { status: 'ready'; mine: MyAccountDeletion }
  /** The backend deleted the account; the app is clearing the session on this phone. */
  | { status: 'deleted'; signOutError: string | null };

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
 * Profile → Delete account (VROAM-14; flow in docs/ACCOUNT_DELETION.md). The user deletes
 * their own account at once. The backend refuses while rides or payments are unfinished and
 * says which, and refuses admin accounts. The session on this phone is cleared only after
 * the backend confirms the deletion.
 */
export function DeleteAccountScreen({ navigation }: RootStackScreenProps<'DeleteAccount'>) {
  const repository = useAdminRepository();
  const { signOut } = useAuth();
  const [state, setState] = useState<LoadState>({ status: 'loading' });
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [actionError, setActionError] = useState<AdminError | null>(null);

  const load = useCallback(async () => {
    const result = await repository.getMyDeletion();
    setState((current) =>
      current.status === 'deleted'
        ? current
        : result.ok
          ? { status: 'ready', mine: result.data }
          : { status: 'error', error: result.error },
    );
  }, [repository]);

  useFocusEffect(
    useCallback(() => {
      void load();
    }, [load]),
  );

  const showRefusal = (error: AdminError) => {
    const blockers: DeletionBlocker[] | undefined =
      error.kind === 'deletionBlocked' ? error.blockers : undefined;
    const isAdmin = error.kind === 'adminDeletion';
    setState((current) =>
      current.status === 'ready'
        ? {
            status: 'ready',
            mine: {
              blockers: blockers ?? current.mine.blockers,
              isAdmin: isAdmin || current.mine.isAdmin,
            },
          }
        : current,
    );
  };

  const deleteAccount = async () => {
    setBusy(true);
    setActionError(null);
    const result = await repository.deleteMyAccount();
    if (!result.ok) {
      setBusy(false);
      setConfirming(false);
      setActionError(result.error);
      showRefusal(result.error);
      return;
    }
    // The account is deleted; only now clear the session on this phone.
    setState({ status: 'deleted', signOutError: null });
    const signedOut = await signOut();
    setBusy(false);
    setConfirming(false);
    if (!signedOut.ok) setState({ status: 'deleted', signOutError: signedOut.message });
  };

  const header = <AppBar title="Delete account" onBack={navigation.goBack} />;

  if (state.status === 'loading') {
    return (
      <Screen testID="delete-account-screen" header={header}>
        {/* Text sections, no inputs: lines only, so no field is suggested. */}
        <SkeletonArea label="Checking your account…" testID="delete-account-loading">
          <FormSkeleton fields={0} lines={6} />
        </SkeletonArea>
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
  if (state.status === 'deleted') {
    return (
      <Screen testID="delete-account-screen">
        <InfoPanel
          testID="delete-account-done"
          tone="brand"
          live
          title="Your account was deleted"
          message={
            state.signOutError
              ? `${state.signOutError} Your account is already deleted; close and reopen VROAM to finish signing out.`
              : 'Signing you out…'
          }
        />
      </Screen>
    );
  }

  const { mine } = state;
  if (mine.isAdmin) {
    return (
      <Screen testID="delete-account-screen" header={header}>
        <InfoPanel
          testID="delete-account-admin"
          title="Admin accounts can’t be deleted"
          message="This account has an admin or moderator role, which belongs to the VROAM app owners."
        />
      </Screen>
    );
  }

  const blocked = mine.blockers.length > 0;
  const errorPanel =
    actionError && actionError.kind !== 'deletionBlocked' ? (
      <InfoPanel
        tone="danger"
        live
        title="That didn’t work"
        message={`${actionError.message} Nothing was deleted.`}
      />
    ) : null;
  return (
    <Screen testID="delete-account-screen" header={header}>
      <AppText variant="subtitle" color="secondary">
        Delete your VROAM account now. This can’t be undone.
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
      {errorPanel}
      <Button
        label="Delete my account"
        variant="destructive"
        disabled={blocked}
        accessibilityHint={blocked ? 'Finish your rides and payments first' : undefined}
        onPress={() => {
          setActionError(null);
          setConfirming(true);
        }}
        testID="delete-account-delete"
      />
      <ConfirmationSheet
        visible={confirming}
        title="Delete your VROAM account?"
        message="This can’t be undone. Your account is deleted straight away and you’ll be signed out."
        confirmLabel="Delete"
        confirmVariant="destructive"
        busy={busy}
        onConfirm={() => void deleteAccount()}
        onCancel={() => setConfirming(false)}
      />
    </Screen>
  );
}

const styles = StyleSheet.create({
  section: { gap: spacing.md },
  bullets: { gap: spacing.sm },
});
