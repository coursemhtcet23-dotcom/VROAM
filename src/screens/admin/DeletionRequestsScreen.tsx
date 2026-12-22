import { useCallback, useState } from 'react';
import { StyleSheet, View } from 'react-native';

import { AppBar, AppText, Avatar, Button, InfoPanel, Screen } from '../../components';
import {
  adminBlockerCopy,
  type DeletionRequest,
  type DeletionRequestCursor,
} from '../../features/admin/accountDeletion';
import type { AdminError } from '../../features/admin/adminRepository';
import { useAdminRepository } from '../../features/admin/AdminProvider';
import { formatNotificationTime } from '../../features/rides/notifications';
import { usePagedList } from '../../features/rides/usePagedList';
import type { RootStackScreenProps } from '../../navigation/types';
import { sizes, spacing } from '../../theme';
import { PagedListView } from './PagedListView';
import { ReasonPrompt } from './ReasonPrompt';

/**
 * Account deletion requests, oldest first (admins only; VROAM-14). Processing re-checks the
 * user's rides and payments, erases their personal data, keeps ride and payment records and
 * writes the audit row in one database transaction.
 */
export function DeletionRequestsScreen({
  navigation,
}: RootStackScreenProps<'AdminDeletionRequests'>) {
  const repository = useAdminRepository();
  const load = useCallback(
    (cursor: DeletionRequestCursor | null) => repository.listDeletionRequests(cursor),
    [repository],
  );
  const { state, retry, loadMore, update, refresh } = usePagedList(load);
  const [processing, setProcessing] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<AdminError | null>(null);
  const [done, setDone] = useState<string | null>(null);

  const process = async (request: DeletionRequest, reason: string) => {
    setBusy(true);
    const result = await repository.processDeletion(request.requestId, reason);
    setBusy(false);
    if (result.ok) {
      setProcessing(null);
      update((items) => items.filter((r) => r.requestId !== request.requestId));
      setDone(`${request.displayName}’s account was deleted.`);
      return;
    }
    setError(result.error);
    // Cancelled, already processed, or new rides/payments: show the current queue.
    if (['stateChanged', 'notFound', 'deletionBlocked'].includes(result.error.kind)) {
      setProcessing(null);
      void refresh();
    }
  };

  return (
    <Screen
      testID="admin-deletions-screen"
      header={<AppBar title="Deletion requests" onBack={navigation.goBack} />}
    >
      {done ? <InfoPanel tone="success" live title="Saved" message={done} /> : null}
      {error && !processing ? (
        <InfoPanel
          tone="danger"
          live
          title="Couldn’t process the request"
          message={error.message}
        />
      ) : null}
      <PagedListView
        state={state}
        retry={retry}
        loadMore={loadMore}
        loadingLabel="Loading requests…"
        errorTitle="Requests didn’t load"
        emptyTitle="No deletion requests"
        emptyDescription="Requests to delete an account appear here, oldest first."
        keyOf={(r) => r.requestId}
        testID="admin-deletions-list"
        renderItem={(request) => {
          const blocked = request.blockers.length > 0 || request.isStaff;
          return (
            <View style={styles.row} testID={`admin-deletion-${request.requestId}`}>
              <View style={styles.identity}>
                <Avatar
                  size={sizes.selectionAvatar}
                  source={request.profilePhotoUrl ? { uri: request.profilePhotoUrl } : undefined}
                  name={request.displayName}
                />
                <View style={styles.grow}>
                  <AppText variant="subtitleStrong">{request.displayName}</AppText>
                  <AppText variant="caption" color="secondary">
                    {`Asked ${formatNotificationTime(request.requestedAt)}`}
                  </AppText>
                </View>
              </View>
              {blocked ? (
                <AppText
                  variant="caption"
                  color="danger"
                  testID={`admin-deletion-blockers-${request.requestId}`}
                >
                  {[
                    ...(request.isStaff ? ['Has a staff role (the operator must remove it)'] : []),
                    ...request.blockers.map((b) => adminBlockerCopy[b]),
                  ]
                    .map((line) => `• ${line}`)
                    .join('\n')}
                </AppText>
              ) : null}
              {processing === request.requestId ? (
                <ReasonPrompt
                  title={`Delete ${request.displayName}’s account?`}
                  message="Their name becomes “Deleted user”; photo, phone number, UPI ID, notifications, seat requests and community memberships are removed, and the account is blocked. Ride and payment records stay. This can’t be undone from the app."
                  confirmLabel="Delete account"
                  confirmVariant="destructive"
                  busy={busy}
                  error={error?.message ?? null}
                  onConfirm={(reason) => void process(request, reason)}
                  onCancel={() => setProcessing(null)}
                />
              ) : (
                <Button
                  label="Process"
                  variant="destructive"
                  disabled={blocked}
                  accessibilityHint={
                    blocked ? 'This user has rides or payments to finish first' : undefined
                  }
                  onPress={() => {
                    setError(null);
                    setDone(null);
                    setProcessing(request.requestId);
                  }}
                />
              )}
            </View>
          );
        }}
      />
    </Screen>
  );
}

const styles = StyleSheet.create({
  row: { gap: spacing.lg, paddingVertical: spacing.xl },
  identity: { flexDirection: 'row', alignItems: 'center', gap: spacing.lg },
  grow: { flex: 1 },
});
