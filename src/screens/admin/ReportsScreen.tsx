import { useCallback, useState } from 'react';
import { StyleSheet, View } from 'react-native';

import {
  AppBar,
  AppText,
  Button,
  ChoiceChip,
  ChoiceChipGroup,
  InfoPanel,
  Screen,
  StatusPill,
} from '../../components';
import {
  accountStatusCopy,
  reportActionLabel,
  reportStatusCopy,
  reportTransitions,
  type AdminReport,
  type BeforeCursor,
  type ReportStatus,
} from '../../features/admin/admin';
import type { AdminError } from '../../features/admin/adminRepository';
import { useAdminRepository } from '../../features/admin/AdminProvider';
import { formatNotificationTime } from '../../features/rides/notifications';
import { routeLine } from '../../features/rides/rideSummary';
import { usePagedList } from '../../features/rides/usePagedList';
import type { RootStackScreenProps } from '../../navigation/types';
import { spacing } from '../../theme';
import { PagedListView } from './PagedListView';
import { ReasonPrompt } from './ReasonPrompt';

const filters: readonly { label: string; status: ReportStatus | null }[] = [
  { label: 'Open', status: 'open' },
  { label: 'Reviewing', status: 'reviewing' },
  { label: 'Resolved', status: 'resolved' },
  { label: 'Dismissed', status: 'dismissed' },
  { label: 'All', status: null },
];

/**
 * User reports (moderators and admins), newest first. A report moves open → reviewing →
 * resolved or dismissed; each change needs a reason and is audited. Riders report messages
 * and people from a ride chat (VROAM-21), the only way reports are made; a report linked to a
 * ride opens its chat messages (that view is audited).
 */
export function ReportsScreen({ navigation }: RootStackScreenProps<'AdminReports'>) {
  const [status, setStatus] = useState<ReportStatus | null>('open');
  return (
    <Screen
      testID="admin-reports-screen"
      header={<AppBar title="Reports" onBack={navigation.goBack} />}
    >
      <ChoiceChipGroup label="Report status">
        {filters.map((f) => (
          <ChoiceChip
            key={f.label}
            label={f.label}
            selected={status === f.status}
            onPress={() => setStatus(f.status)}
          />
        ))}
      </ChoiceChipGroup>
      <ReportList
        key={status ?? 'all'}
        status={status}
        onViewChat={(report) =>
          navigation.navigate('AdminReportChat', {
            reportId: report.reportId,
            reportedUserName: report.reportedUserName,
          })
        }
      />
    </Screen>
  );
}

function ReportList({
  status,
  onViewChat,
}: {
  status: ReportStatus | null;
  onViewChat: (report: AdminReport) => void;
}) {
  const repository = useAdminRepository();
  const load = useCallback(
    (cursor: BeforeCursor | null) => repository.listReports(status, cursor),
    [repository, status],
  );
  const { state, retry, loadMore, refresh } = usePagedList(load);
  const [changing, setChanging] = useState<{ reportId: string; to: ReportStatus } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<AdminError | null>(null);
  const [done, setDone] = useState<string | null>(null);

  const change = async (report: AdminReport, to: ReportStatus, reason: string) => {
    setBusy(true);
    const result = await repository.updateReport(report.reportId, to, reason);
    setBusy(false);
    if (result.ok) {
      setChanging(null);
      setDone(
        `The report about ${report.reportedUserName} is now ${reportStatusCopy[to].label.toLowerCase()}.`,
      );
    } else {
      setError(result.error);
    }
    void refresh();
  };

  return (
    <>
      {done ? <InfoPanel tone="success" live title="Saved" message={done} /> : null}
      <PagedListView
        state={state}
        retry={retry}
        loadMore={loadMore}
        loadingLabel="Loading reports…"
        errorTitle="Reports didn’t load"
        emptyTitle="No reports here"
        emptyDescription="Reports riders make about other users appear here."
        keyOf={(r) => r.reportId}
        testID="admin-reports-list"
        renderItem={(report) => {
          const active = changing?.reportId === report.reportId ? changing : null;
          const details = [
            `Reported by ${report.reporterName}`,
            formatNotificationTime(report.createdAt),
          ];
          if (report.rideOrigin && report.rideDestination) {
            details.push(routeLine(report.rideOrigin, report.rideDestination));
          }
          return (
            <View style={styles.row} testID={`admin-report-${report.reportId}`}>
              <AppText variant="subtitleStrong">{`Report about ${report.reportedUserName}`}</AppText>
              <AppText variant="caption" color="secondary">
                {details.join(' · ')}
              </AppText>
              <AppText variant="body">{report.reason}</AppText>
              {report.description ? (
                <AppText variant="caption" color="secondary">
                  {report.description}
                </AppText>
              ) : null}
              {report.rideOrigin ? (
                <Button
                  label="View chat messages"
                  variant="tertiary"
                  onPress={() => onViewChat(report)}
                  testID={`admin-report-chat-${report.reportId}`}
                />
              ) : null}
              <View style={styles.pills}>
                <StatusPill
                  label={reportStatusCopy[report.status].label}
                  tone={reportStatusCopy[report.status].tone}
                />
                {report.reportedUserStatus !== 'active' ? (
                  <StatusPill
                    label={`User ${accountStatusCopy[report.reportedUserStatus].label.toLowerCase()}`}
                    tone="danger"
                  />
                ) : null}
              </View>
              {active ? (
                <ReasonPrompt
                  title={`${reportActionLabel[active.to]} this report?`}
                  confirmLabel={reportActionLabel[active.to]}
                  busy={busy}
                  error={error?.message ?? null}
                  onConfirm={(reason) => void change(report, active.to, reason)}
                  onCancel={() => setChanging(null)}
                />
              ) : (
                <View style={styles.actions}>
                  {reportTransitions(report.status).map((to) => (
                    <Button
                      key={to}
                      label={reportActionLabel[to]}
                      variant="secondary"
                      onPress={() => {
                        setChanging({ reportId: report.reportId, to });
                        setError(null);
                        setDone(null);
                      }}
                    />
                  ))}
                </View>
              )}
            </View>
          );
        }}
      />
    </>
  );
}

const styles = StyleSheet.create({
  row: { gap: spacing.md, paddingVertical: spacing.xl },
  pills: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.md },
  actions: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.md },
});
