import { useCallback, useState } from 'react';
import { StyleSheet, View } from 'react-native';

import { AppBar, AppText, Avatar, Button, InfoPanel, Screen, StatusPill } from '../../components';
import {
  accountStatusCopy,
  type MembershipRequest,
  type MembershipRequestCursor,
} from '../../features/admin/admin';
import type { AdminError } from '../../features/admin/adminRepository';
import { useAdminRepository } from '../../features/admin/AdminProvider';
import { formatNotificationTime } from '../../features/rides/notifications';
import { usePagedList } from '../../features/rides/usePagedList';
import type { RootStackScreenProps } from '../../navigation/types';
import { sizes, spacing } from '../../theme';
import { PagedListView } from './PagedListView';
import { ReasonPrompt } from './ReasonPrompt';

type Decision = { membershipId: string; approve: boolean };

/**
 * Pending requests to join restricted communities, oldest first (moderators and admins).
 * Approving or declining updates the membership, notifies the requester and writes the
 * audit row in one database transaction.
 */
export function MembershipRequestsScreen({
  navigation,
}: RootStackScreenProps<'AdminMembershipRequests'>) {
  const repository = useAdminRepository();
  const load = useCallback(
    (cursor: MembershipRequestCursor | null) => repository.listMembershipRequests(cursor),
    [repository],
  );
  const { state, retry, loadMore, update, refresh } = usePagedList(load);
  const [deciding, setDeciding] = useState<Decision | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<AdminError | null>(null);
  const [done, setDone] = useState<string | null>(null);

  const start = (decision: Decision) => {
    setDeciding(decision);
    setError(null);
    setDone(null);
  };

  const decide = async (request: MembershipRequest, approve: boolean, reason: string) => {
    setBusy(true);
    const result = await repository.decideMembership(request.membershipId, approve, reason);
    setBusy(false);
    if (result.ok) {
      setDeciding(null);
      update((items) => items.filter((r) => r.membershipId !== request.membershipId));
      setDone(
        approve
          ? `${request.displayName} is now a member of ${request.communityName}.`
          : `${request.displayName}’s request to join ${request.communityName} was declined.`,
      );
      return;
    }
    setError(result.error);
    // Someone else decided it, or it no longer exists: show the current queue.
    if (result.error.kind === 'stateChanged' || result.error.kind === 'notFound') void refresh();
  };

  return (
    <Screen
      testID="admin-requests-screen"
      header={<AppBar title="Membership requests" onBack={navigation.goBack} />}
    >
      {done ? <InfoPanel tone="success" live title="Saved" message={done} /> : null}
      <PagedListView
        state={state}
        retry={retry}
        loadMore={loadMore}
        loadingLabel="Loading requests…"
        errorTitle="Requests didn’t load"
        emptyTitle="No pending requests"
        emptyDescription="Requests to join restricted communities appear here, oldest first."
        keyOf={(r) => r.membershipId}
        testID="admin-requests-list"
        renderItem={(request) => {
          const active = deciding?.membershipId === request.membershipId ? deciding : null;
          const restricted = request.accountStatus !== 'active';
          return (
            <View style={styles.row} testID={`admin-request-${request.membershipId}`}>
              <View style={styles.identity}>
                <Avatar
                  size={sizes.selectionAvatar}
                  source={request.profilePhotoUrl ? { uri: request.profilePhotoUrl } : undefined}
                  name={request.displayName}
                />
                <View style={styles.grow}>
                  <AppText variant="subtitleStrong">{request.displayName}</AppText>
                  <AppText variant="caption" color="secondary">
                    {`Wants to join ${request.communityName} · ${formatNotificationTime(request.requestedAt)}`}
                  </AppText>
                </View>
              </View>
              {restricted ? (
                <StatusPill
                  label={accountStatusCopy[request.accountStatus].label}
                  tone={accountStatusCopy[request.accountStatus].tone}
                />
              ) : null}
              {active ? (
                <ReasonPrompt
                  title={
                    active.approve
                      ? `Approve ${request.displayName} for ${request.communityName}?`
                      : `Decline ${request.displayName}’s request?`
                  }
                  message={
                    active.approve
                      ? 'They become an active member straight away and are notified.'
                      : 'They’re notified and can’t request this community again.'
                  }
                  confirmLabel={active.approve ? 'Approve' : 'Decline'}
                  confirmVariant={active.approve ? 'success' : 'destructive'}
                  busy={busy}
                  error={error?.message ?? null}
                  onConfirm={(reason) => void decide(request, active.approve, reason)}
                  onCancel={() => setDeciding(null)}
                />
              ) : (
                <View style={styles.actions}>
                  <Button
                    label="Approve"
                    variant="success"
                    disabled={restricted}
                    accessibilityHint={restricted ? 'This account is restricted' : undefined}
                    onPress={() => start({ membershipId: request.membershipId, approve: true })}
                    style={styles.grow}
                  />
                  <Button
                    label="Decline"
                    variant="secondary"
                    onPress={() => start({ membershipId: request.membershipId, approve: false })}
                    style={styles.grow}
                  />
                </View>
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
  actions: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.md },
});
