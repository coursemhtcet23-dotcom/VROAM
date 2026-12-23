import { useEffect, useState } from 'react';
import { StyleSheet, View } from 'react-native';

import {
  AppBar,
  AppText,
  Button,
  ErrorState,
  InfoPanel,
  ListSkeleton,
  Screen,
  SkeletonArea,
  StatusPill,
} from '../../components';
import type { ReportChatMessage } from '../../features/admin/admin';
import type { AdminError } from '../../features/admin/adminRepository';
import { useAdminRepository } from '../../features/admin/AdminProvider';
import { formatMessageTime } from '../../features/chat/rideChat';
import type { RootStackScreenProps } from '../../navigation/types';
import { colors, spacing } from '../../theme';
import { ReasonPrompt } from './ReasonPrompt';

type State =
  | { phase: 'loading' }
  | { phase: 'error'; error: AdminError }
  | { phase: 'ready'; messages: ReportChatMessage[] };

const systemText: Record<Exclude<ReportChatMessage['kind'], 'text'>, string> = {
  joined: 'joined the ride',
  left: 'left the ride',
  removed: 'was removed from the ride',
};

/**
 * A ride chat report's message with the 5 messages before and after it (VROAM-21), for
 * moderators and admins. Opening this screen is recorded in the audit log (without any text);
 * hiding a message needs a reason and is audited. Nothing here is stored on the device.
 */
export function ReportChatScreen({ navigation, route }: RootStackScreenProps<'AdminReportChat'>) {
  const { reportId, reportedUserName } = route.params;
  const repository = useAdminRepository();
  const [state, setState] = useState<State>({ phase: 'loading' });
  const [tick, setTick] = useState(0);
  const [hiding, setHiding] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [hideError, setHideError] = useState<string | null>(null);
  const [done, setDone] = useState(false);

  useEffect(() => {
    let live = true;
    void repository.getReportChat(reportId).then((result) => {
      if (!live) return;
      setState(
        result.ok
          ? { phase: 'ready', messages: result.data }
          : { phase: 'error', error: result.error },
      );
    });
    return () => {
      live = false;
    };
  }, [repository, reportId, tick]);

  const hide = async (messageId: string, reason: string) => {
    setBusy(true);
    const result = await repository.hideChatMessage(reportId, messageId, reason);
    setBusy(false);
    if (!result.ok) {
      setHideError(result.error.message);
      return;
    }
    setHiding(null);
    setDone(true);
    // Updated here rather than fetched again, so the audit log gets no extra view.
    setState((current) =>
      current.phase === 'ready'
        ? {
            phase: 'ready',
            messages: current.messages.map((m) =>
              m.messageId === messageId ? { ...m, hidden: true } : m,
            ),
          }
        : current,
    );
  };

  return (
    <Screen
      testID="admin-report-chat-screen"
      header={
        <AppBar
          title="Reported messages"
          subtitle={`Report about ${reportedUserName}`}
          onBack={navigation.goBack}
        />
      }
    >
      <InfoPanel
        title="Staff only"
        message="Opening these messages is recorded in the audit log. Hide a message only when it breaks the ride chat rules; everyone in the chat then sees “hidden by VROAM staff” instead."
      />
      {done ? (
        <InfoPanel
          tone="success"
          live
          title="Message hidden"
          message="People in the chat no longer see its text."
        />
      ) : null}
      {state.phase === 'loading' ? (
        <SkeletonArea label="Loading messages…" testID="admin-report-chat-loading">
          <ListSkeleton row="message" count={5} dividers="none" />
        </SkeletonArea>
      ) : state.phase === 'error' ? (
        <ErrorState
          status="Couldn’t load"
          title={
            state.error.kind === 'notFound'
              ? 'This report has no chat messages'
              : 'The messages didn’t load'
          }
          description={
            state.error.kind === 'notFound'
              ? 'It isn’t about a ride chat message, or its messages have been deleted.'
              : state.error.message
          }
          onRetry={
            state.error.kind === 'notFound'
              ? undefined
              : () => {
                  setState({ phase: 'loading' });
                  setTick((n) => n + 1);
                }
          }
        />
      ) : state.messages.length === 0 ? (
        <AppText variant="body" color="secondary" testID="admin-report-chat-empty">
          No messages are kept for this report. They may have been deleted after the chat’s
          retention period.
        </AppText>
      ) : (
        <View style={styles.list} testID="admin-report-chat-list">
          {state.messages.map((message) =>
            message.kind !== 'text' ? (
              <AppText key={message.messageId} variant="caption" color="secondary">
                {`${message.senderName} ${systemText[message.kind]}`}
              </AppText>
            ) : (
              <View
                key={message.messageId}
                style={[styles.message, message.isReported && styles.reported]}
                testID={
                  message.isReported ? 'admin-report-chat-reported' : 'admin-report-chat-message'
                }
              >
                <View style={styles.meta}>
                  <AppText variant="label">{message.senderName}</AppText>
                  <AppText variant="micro" color="secondary">
                    {formatMessageTime(message.createdAt)}
                  </AppText>
                  {message.isReported ? <StatusPill label="Reported" tone="danger" /> : null}
                  {message.hidden ? <StatusPill label="Hidden" tone="brand" /> : null}
                </View>
                <AppText variant="body" color={message.body === null ? 'secondary' : undefined}>
                  {message.body ?? 'Text removed: the sender deleted their account.'}
                </AppText>
                {message.hidden || message.body === null ? null : hiding === message.messageId ? (
                  <ReasonPrompt
                    title="Hide this message?"
                    message="Everyone in the chat will see “This message was hidden by VROAM staff.” instead. Staff can still read it while it is kept."
                    confirmLabel="Hide message"
                    confirmVariant="destructive"
                    busy={busy}
                    error={hideError}
                    onConfirm={(reason) => void hide(message.messageId, reason)}
                    onCancel={() => setHiding(null)}
                  />
                ) : (
                  <Button
                    label="Hide message"
                    variant="secondary"
                    onPress={() => {
                      setHiding(message.messageId);
                      setHideError(null);
                      setDone(false);
                    }}
                  />
                )}
              </View>
            ),
          )}
        </View>
      )}
    </Screen>
  );
}

const styles = StyleSheet.create({
  list: { gap: spacing.xl },
  message: { gap: spacing.sm },
  reported: { paddingLeft: spacing.lg, borderLeftWidth: 3, borderLeftColor: colors.danger },
  meta: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: spacing.md },
});
