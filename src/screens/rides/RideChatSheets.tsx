import { useEffect, useState } from 'react';
import { StyleSheet, View } from 'react-native';

import {
  AppText,
  BottomSheet,
  Button,
  ChoiceChip,
  ChoiceChipGroup,
  InfoPanel,
  TextField,
} from '../../components';
import { useChatRepository } from '../../features/chat/ChatProvider';
import type {
  ChatError,
  ChatReportSubject,
  ChatReportTarget,
} from '../../features/chat/chatRepository';
import {
  CHAT_RULES,
  REPORT_DETAILS_MAX,
  REPORT_REASONS,
  type BlockedUser,
  type ReportReason,
} from '../../features/chat/rideChat';
import { spacing } from '../../theme';

/** The chat rules, accepted once before the viewer's first message (VROAM-21). */
export function ChatTermsSheet({
  visible,
  onAccept,
  onCancel,
}: {
  visible: boolean;
  onAccept: () => Promise<ChatError | null>;
  onCancel: () => void;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const accept = async () => {
    setBusy(true);
    const problem = await onAccept();
    setBusy(false);
    setError(problem ? problem.message : null);
  };
  return (
    <BottomSheet
      visible={visible}
      title="Ride chat rules"
      onClose={onCancel}
      busy={busy}
      testID="ride-chat-terms"
    >
      <AppText variant="body" color="secondary">
        Before your first message, please agree to these rules.
      </AppText>
      <View style={styles.rules}>
        {CHAT_RULES.map((rule) => (
          <AppText key={rule} variant="body">{`•  ${rule}`}</AppText>
        ))}
      </View>
      {error ? (
        <AppText variant="caption" color="danger" accessibilityLiveRegion="polite">
          {error}
        </AppText>
      ) : null}
      <View style={styles.actions}>
        <Button label="Agree and send" onPress={() => void accept()} loading={busy} />
        <Button label="Cancel" variant="secondary" onPress={onCancel} disabled={busy} />
      </View>
    </BottomSheet>
  );
}

/** Report and block options for someone else's message. */
export function MessageActionsSheet({
  senderName,
  canReportMessage,
  onReportMessage,
  onReportPerson,
  onBlock,
  onClose,
}: {
  senderName: string | null;
  canReportMessage: boolean;
  onReportMessage: () => void;
  onReportPerson: () => void;
  onBlock: () => void;
  onClose: () => void;
}) {
  return (
    <BottomSheet
      visible={senderName !== null}
      title={senderName ?? ''}
      onClose={onClose}
      testID="ride-chat-message-actions"
    >
      <View style={styles.actions}>
        {canReportMessage ? (
          <Button label="Report message" variant="secondary" onPress={onReportMessage} />
        ) : null}
        <Button label={`Report ${senderName ?? ''}`} variant="secondary" onPress={onReportPerson} />
        <Button label={`Block ${senderName ?? ''}`} variant="destructive" onPress={onBlock} />
        <Button label="Cancel" variant="tertiary" onPress={onClose} />
      </View>
    </BottomSheet>
  );
}

/** Reporting a message or a person: a reason and optional details. */
export function ReportSheet({
  target,
  title,
  onSubmit,
  onClose,
}: {
  /** What is being reported, without the reason and details; null when closed. */
  target: ChatReportSubject | null;
  title: string;
  onSubmit: (target: ChatReportTarget) => Promise<ChatError | null>;
  onClose: () => void;
}) {
  const [reason, setReason] = useState<ReportReason | null>(null);
  const [details, setDetails] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [sent, setSent] = useState(false);
  const detailsLength = [...details.trim()].length;
  const tooLong = detailsLength > REPORT_DETAILS_MAX;

  const close = () => {
    setReason(null);
    setDetails('');
    setError(null);
    setSent(false);
    onClose();
  };

  const submit = async () => {
    if (!target) return;
    if (!reason) {
      setError('Choose a reason.');
      return;
    }
    if (tooLong) return;
    setBusy(true);
    const problem = await onSubmit({ ...target, reason, details });
    setBusy(false);
    if (problem) setError(problem.message);
    else setSent(true);
  };

  return (
    <BottomSheet
      visible={target !== null}
      title={sent ? 'Report sent' : title}
      onClose={close}
      busy={busy}
      testID="ride-chat-report"
    >
      {sent ? (
        <>
          <InfoPanel
            tone="success"
            live
            title="Thanks for telling us"
            message="VROAM staff will review this report. The person isn’t told who reported them. If you feel unsafe, you can block them or leave the ride."
            testID="ride-chat-report-sent"
          />
          <Button label="Done" onPress={close} />
        </>
      ) : (
        <>
          <AppText variant="caption" color="secondary">
            VROAM staff will see the reported message and the messages around it.
          </AppText>
          <ChoiceChipGroup label="Reason">
            {REPORT_REASONS.map((r) => (
              <ChoiceChip
                key={r.value}
                label={r.label}
                selected={reason === r.value}
                onPress={() => {
                  setReason(r.value);
                  setError(null);
                }}
              />
            ))}
          </ChoiceChipGroup>
          <TextField
            label="Details (optional)"
            value={details}
            onChangeText={setDetails}
            multiline
            error={tooLong ? `Details can be up to ${REPORT_DETAILS_MAX} characters.` : undefined}
            helperText={`${detailsLength} / ${REPORT_DETAILS_MAX}`}
            testID="ride-chat-report-details"
          />
          {error ? (
            <AppText variant="caption" color="danger" accessibilityLiveRegion="polite">
              {error}
            </AppText>
          ) : null}
          <View style={styles.actions}>
            <Button label="Send report" onPress={() => void submit()} loading={busy} />
            <Button label="Cancel" variant="secondary" onPress={close} disabled={busy} />
          </View>
        </>
      )}
    </BottomSheet>
  );
}

/** Chat options: mute pushes for this chat, and the people the viewer blocked. */
export function ChatOptionsSheet({
  visible,
  muted,
  onSetMuted,
  onUnblock,
  onClose,
}: {
  visible: boolean;
  muted: boolean;
  onSetMuted: (muted: boolean) => Promise<ChatError | null>;
  onUnblock: (userId: string) => Promise<ChatError | null>;
  onClose: () => void;
}) {
  const repository = useChatRepository();
  const [blocked, setBlocked] = useState<BlockedUser[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!visible || !repository) return undefined;
    let live = true;
    void repository.listBlocked().then((response) => {
      if (!live) return;
      if (response.ok) setBlocked(response.data);
      else setError(response.error.message);
    });
    return () => {
      live = false;
      setBlocked(null);
      setError(null);
    };
  }, [visible, repository]);

  const run = async (action: () => Promise<ChatError | null>, after?: () => void) => {
    setBusy(true);
    const problem = await action();
    setBusy(false);
    setError(problem ? problem.message : null);
    if (!problem) after?.();
  };

  return (
    <BottomSheet
      visible={visible}
      title="Chat options"
      onClose={onClose}
      busy={busy}
      testID="ride-chat-options"
    >
      <View style={styles.section}>
        <AppText variant="label">Notifications</AppText>
        <AppText variant="caption" color="secondary">
          {muted
            ? 'This chat is muted: you won’t get notifications for its messages.'
            : 'You get a notification when someone writes here (at most one every 5 minutes).'}
        </AppText>
        <Button
          label={muted ? 'Unmute this chat' : 'Mute this chat'}
          variant="secondary"
          onPress={() => void run(() => onSetMuted(!muted))}
          disabled={busy}
          testID="ride-chat-mute"
        />
      </View>
      <View style={styles.section}>
        <AppText variant="label">Blocked people</AppText>
        {blocked === null && !error ? (
          <AppText variant="caption" color="secondary">
            Loading…
          </AppText>
        ) : blocked && blocked.length === 0 ? (
          <AppText variant="caption" color="secondary">
            You haven’t blocked anyone.
          </AppText>
        ) : (
          (blocked ?? []).map((person) => (
            <View key={person.userId} style={styles.blockedRow}>
              <AppText variant="body" style={styles.blockedName}>
                {person.displayName}
              </AppText>
              <Button
                label="Unblock"
                variant="tertiary"
                disabled={busy}
                onPress={() =>
                  void run(
                    () => onUnblock(person.userId),
                    () =>
                      setBlocked((list) => (list ?? []).filter((p) => p.userId !== person.userId)),
                  )
                }
              />
            </View>
          ))
        )}
      </View>
      {error ? (
        <AppText variant="caption" color="danger" accessibilityLiveRegion="polite">
          {error}
        </AppText>
      ) : null}
      <Button label="Close" variant="secondary" onPress={onClose} disabled={busy} />
    </BottomSheet>
  );
}

/** What blocking does, shown before blocking someone. */
export const blockMessage = (name: string) =>
  `You won’t see ${name}’s messages in any ride chat or get chat notifications from them. Blocking doesn’t remove them from this ride, and they can still read the chat. If you don’t want to ride with them, you can leave the ride. You can unblock them in Chat options.`;

const styles = StyleSheet.create({
  rules: { gap: spacing.md },
  actions: { gap: spacing.lg },
  section: { gap: spacing.md },
  blockedRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.md },
  blockedName: { flex: 1 },
});
