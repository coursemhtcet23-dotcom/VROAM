import { useCallback } from 'react';
import { StyleSheet, View } from 'react-native';

import { AppBar, AppText, Screen } from '../../components';
import { describeAction, type BeforeCursor } from '../../features/admin/admin';
import { useAdminRepository } from '../../features/admin/AdminProvider';
import { formatNotificationTime } from '../../features/rides/notifications';
import { usePagedList } from '../../features/rides/usePagedList';
import type { RootStackScreenProps } from '../../navigation/types';
import { spacing } from '../../theme';
import { PagedListView } from './PagedListView';

/**
 * Every admin and moderator action, newest first: who did what, to what, why and when. The
 * database writes these rows in the same transaction as each change and never edits them.
 */
export function AuditLogScreen({ navigation }: RootStackScreenProps<'AdminAuditLog'>) {
  const repository = useAdminRepository();
  const load = useCallback(
    (cursor: BeforeCursor | null) => repository.listActions(cursor),
    [repository],
  );
  const { state, retry, loadMore } = usePagedList(load);

  return (
    <Screen
      testID="admin-audit-screen"
      header={<AppBar title="Audit log" onBack={navigation.goBack} />}
    >
      <PagedListView
        state={state}
        retry={retry}
        loadMore={loadMore}
        loadingLabel="Loading the audit log…"
        errorTitle="The audit log didn’t load"
        emptyTitle="No actions yet"
        emptyDescription="Every admin and moderator action appears here with its reason."
        keyOf={(a) => a.actionId}
        testID="admin-audit-list"
        renderItem={(action) => (
          <View style={styles.row} testID={`admin-action-${action.actionId}`}>
            <AppText variant="subtitleStrong">{describeAction(action)}</AppText>
            {action.targetLabel ? <AppText variant="caption">{action.targetLabel}</AppText> : null}
            {action.reason ? (
              <AppText variant="caption" color="secondary">{`Reason: ${action.reason}`}</AppText>
            ) : null}
            <AppText variant="micro" color="secondary">
              {`${action.adminName} · ${formatNotificationTime(action.createdAt)}`}
            </AppText>
          </View>
        )}
      />
    </Screen>
  );
}

const styles = StyleSheet.create({
  row: { gap: spacing.xs, paddingVertical: spacing.xl },
});
