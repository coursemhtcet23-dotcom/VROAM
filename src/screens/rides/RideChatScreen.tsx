import Ionicons from '@expo/vector-icons/Ionicons';
import { useIsFocused } from '@react-navigation/native';
import { useMemo, useState } from 'react';
import { FlatList, Pressable, StyleSheet, TextInput, View } from 'react-native';

import {
  AppBar,
  AppText,
  Avatar,
  Button,
  ConfirmationSheet,
  EmptyState,
  ErrorState,
  InfoPanel,
  ListSkeleton,
  Screen,
  SkeletonArea,
  StatusPill,
} from '../../components';
import { useAuth } from '../../features/auth/AuthProvider';
import type { ChatReportSubject } from '../../features/chat/chatRepository';
import {
  closedNotice,
  formatMessageTime,
  HIDDEN_MESSAGE_TEXT,
  messageLength,
  REMOVED_MESSAGE_TEXT,
  RIDE_MESSAGE_MAX,
  systemLine,
  type RideMessage,
} from '../../features/chat/rideChat';
import {
  useRideChat,
  type OutgoingMessage,
  type RideChatState,
} from '../../features/chat/useRideChat';
import type { RootStackScreenProps } from '../../navigation/types';
import { colors, radius, sizes, spacing, typography } from '../../theme';
import {
  blockMessage,
  ChatOptionsSheet,
  ChatTermsSheet,
  MessageActionsSheet,
  ReportSheet,
} from './RideChatSheets';

/** Shown above the oldest message: who can read the chat and what never to share. */
export const CHAT_SAFETY_NOTICE =
  'Only the ride’s creator and accepted riders can see these messages. Never share your UPI PIN, OTP or passwords: VROAM and other riders never need them. Links are shown as plain text; be careful before opening one.';

/** The counter appears once a message is this long. */
const COUNTER_FROM = RIDE_MESSAGE_MAX - 100;

type Sheet =
  | { type: 'none' }
  | { type: 'terms' }
  | { type: 'options' }
  | { type: 'actions'; message: RideMessage }
  | { type: 'report'; subject: ChatReportSubject; title: string }
  | { type: 'block'; userId: string; name: string };

type Item =
  | { key: string; type: 'message'; message: RideMessage }
  | { key: string; type: 'outgoing'; message: OutgoingMessage };

/**
 * The ride's group chat (VROAM-21). No Figma frame exists, so it reuses the design system:
 * app bar, skeleton rows, info panels and status pills. The database decides who can read
 * and send; messages live only in memory while this screen is open, and the live-update
 * connection closes when it loses focus or closes.
 */
export function RideChatScreen({ navigation, route }: RootStackScreenProps<'RideChat'>) {
  const { rideId, route: routeLabel } = route.params;
  const { state: auth } = useAuth();
  const userId = auth.status === 'signedIn' ? auth.session.user.id : null;
  const focused = useIsFocused();
  const chat = useRideChat(rideId, userId, focused);
  const { state } = chat;
  const [text, setText] = useState('');
  const [sheet, setSheet] = useState<Sheet>({ type: 'none' });
  const [blocking, setBlocking] = useState(false);
  const [blockError, setBlockError] = useState<string | null>(null);
  const closeSheet = () => setSheet({ type: 'none' });

  /** Sends the composer text, asking for the chat rules first if they aren't accepted. */
  const submit = (): string | null => {
    if (state.phase === 'ready' && !state.summary.termsAccepted) {
      setSheet({ type: 'terms' });
      return null;
    }
    const problem = chat.send(text);
    if (!problem) setText('');
    return problem;
  };

  const acceptTerms = async () => {
    const problem = await chat.acceptTerms();
    if (problem) return problem;
    closeSheet();
    if (!chat.send(text)) setText('');
    return null;
  };

  const block = async (otherId: string) => {
    setBlocking(true);
    const problem = await chat.setBlocked(otherId, true);
    setBlocking(false);
    setBlockError(problem ? problem.message : null);
    if (!problem) closeSheet();
  };

  const actionsFor = sheet.type === 'actions' ? sheet.message : null;
  const blockTarget = sheet.type === 'block' ? sheet : null;
  const reportTarget = sheet.type === 'report' ? sheet : null;

  return (
    <Screen
      testID="ride-chat-screen"
      scroll={state.phase !== 'ready'}
      contentStyle={state.phase === 'ready' ? styles.chatContent : undefined}
      header={
        <AppBar
          title="Ride chat"
          subtitle={routeLabel}
          onBack={navigation.goBack}
          action={
            state.phase === 'ready'
              ? {
                  icon: 'ellipsis-vertical',
                  label: 'Chat options',
                  onPress: () => setSheet({ type: 'options' }),
                  testID: 'ride-chat-options-button',
                }
              : undefined
          }
        />
      }
      footer={
        state.phase === 'ready' ? (
          <ChatFooter state={state} text={text} onChangeText={setText} onSend={submit} />
        ) : undefined
      }
    >
      {state.phase === 'loading' ? (
        <SkeletonArea label="Loading messages…" testID="ride-chat-loading">
          <ListSkeleton row="message" count={5} dividers="none" />
        </SkeletonArea>
      ) : state.phase === 'error' ? (
        <ErrorState
          status="Couldn’t load"
          title="The chat didn’t load"
          description={state.error.message}
          onRetry={chat.reload}
        />
      ) : state.phase === 'noAccess' ? (
        <ErrorState
          testID="ride-chat-no-access"
          status="Not available"
          title="You’re not in this chat"
          description="Only the ride’s creator and accepted riders can read and send messages. If you left the ride or were removed, its messages aren’t available to you."
        />
      ) : (
        <ChatBody
          state={state}
          viewerId={userId ?? ''}
          onRetry={chat.retry}
          onDiscard={chat.discard}
          onLoadOlder={chat.loadOlder}
          onMessageActions={(message) => setSheet({ type: 'actions', message })}
        />
      )}
      {state.phase === 'ready' ? (
        <>
          <ChatTermsSheet
            visible={sheet.type === 'terms'}
            onAccept={acceptTerms}
            onCancel={closeSheet}
          />
          <ChatOptionsSheet
            visible={sheet.type === 'options'}
            muted={state.summary.muted}
            onSetMuted={chat.setMuted}
            onUnblock={(otherId) => chat.setBlocked(otherId, false)}
            onClose={closeSheet}
          />
          <MessageActionsSheet
            senderName={actionsFor?.senderName ?? null}
            canReportMessage={actionsFor?.state === 'visible'}
            onReportMessage={() => {
              if (actionsFor) {
                setSheet({
                  type: 'report',
                  subject: { messageId: actionsFor.id },
                  title: 'Report message',
                });
              }
            }}
            onReportPerson={() => {
              if (actionsFor) {
                setSheet({
                  type: 'report',
                  subject: { userId: actionsFor.senderId },
                  title: `Report ${actionsFor.senderName}`,
                });
              }
            }}
            onBlock={() => {
              if (actionsFor) {
                setSheet({
                  type: 'block',
                  userId: actionsFor.senderId,
                  name: actionsFor.senderName,
                });
              }
            }}
            onClose={closeSheet}
          />
          <ReportSheet
            target={reportTarget?.subject ?? null}
            title={reportTarget?.title ?? ''}
            onSubmit={chat.report}
            onClose={closeSheet}
          />
          <ConfirmationSheet
            visible={blockTarget !== null}
            title={blockTarget ? `Block ${blockTarget.name}?` : ''}
            message={
              blockTarget
                ? [blockMessage(blockTarget.name), blockError].filter(Boolean).join('\n\n')
                : ''
            }
            confirmLabel="Block"
            confirmVariant="destructive"
            busy={blocking}
            onConfirm={() => {
              if (blockTarget) void block(blockTarget.userId);
            }}
            onCancel={() => {
              setBlockError(null);
              closeSheet();
            }}
          />
        </>
      ) : null}
    </Screen>
  );
}

type Ready = Extract<RideChatState, { phase: 'ready' }>;

function ChatBody({
  state,
  viewerId,
  onRetry,
  onDiscard,
  onLoadOlder,
  onMessageActions,
}: {
  state: Ready;
  viewerId: string;
  onRetry: (clientId: string) => void;
  onDiscard: (clientId: string) => void;
  onLoadOlder: () => void;
  onMessageActions: (message: RideMessage) => void;
}) {
  // Newest first: the list is inverted so it opens at the latest message and the keyboard
  // pushes it up rather than covering it.
  const items = useMemo<Item[]>(
    () => [
      ...[...state.outgoing]
        .reverse()
        .map((message): Item => ({ key: `out:${message.clientId}`, type: 'outgoing', message })),
      // Messages from people the viewer blocked aren't shown.
      ...state.messages
        .filter((message) => message.state !== 'blocked')
        .reverse()
        .map((message): Item => ({ key: message.id, type: 'message', message })),
    ],
    [state.messages, state.outgoing],
  );
  const banner = state.syncError ? (
    <InfoPanel
      tone="danger"
      live
      title="Not up to date"
      message={state.syncError.message}
      testID="ride-chat-sync-error"
    />
  ) : state.connection === 'down' ? (
    <AppText
      variant="micro"
      color="secondary"
      testID="ride-chat-reconnecting"
      accessibilityLiveRegion="polite"
    >
      Reconnecting… New messages will appear when you’re back online.
    </AppText>
  ) : null;

  const notice = (
    <InfoPanel title="Ride chat" message={CHAT_SAFETY_NOTICE} testID="ride-chat-safety" />
  );

  if (items.length === 0) {
    return (
      <View style={styles.emptyBody}>
        {banner}
        {notice}
        <EmptyState
          testID="ride-chat-empty"
          title="No messages yet"
          description="Say hello and agree where to meet. Everyone on the ride sees what you write here."
        />
      </View>
    );
  }

  return (
    <View style={styles.flex}>
      {banner ? <View style={styles.banner}>{banner}</View> : null}
      <FlatList
        testID="ride-chat-messages"
        inverted
        style={styles.flex}
        contentContainerStyle={styles.list}
        data={items}
        keyExtractor={(item) => item.key}
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode="interactive"
        onEndReached={state.hasOlder ? onLoadOlder : undefined}
        onEndReachedThreshold={0.3}
        // The footer of an inverted list sits above the oldest message.
        ListFooterComponent={
          <View style={styles.listTop}>
            {state.hasOlder ? (
              <Button
                label={state.loadingOlder ? 'Loading earlier messages…' : 'Show earlier messages'}
                variant="tertiary"
                loading={state.loadingOlder}
                onPress={onLoadOlder}
                testID="ride-chat-older"
              />
            ) : (
              notice
            )}
          </View>
        }
        renderItem={({ item }) =>
          item.type === 'outgoing' ? (
            <OutgoingBubble message={item.message} onRetry={onRetry} onDiscard={onDiscard} />
          ) : item.message.kind !== 'text' ? (
            <AppText
              variant="caption"
              color="secondary"
              style={styles.systemLine}
              testID="ride-chat-system-line"
            >
              {systemLine(item.message, viewerId)}
            </AppText>
          ) : item.message.senderId === viewerId ? (
            <OwnBubble message={item.message} />
          ) : (
            <OtherMessage message={item.message} onActions={onMessageActions} />
          )
        }
      />
    </View>
  );
}

/** The text a message shows: its body, or why it isn't shown. */
const shownText = (message: RideMessage): string =>
  message.state === 'hidden'
    ? HIDDEN_MESSAGE_TEXT
    : message.state === 'removed'
      ? REMOVED_MESSAGE_TEXT
      : (message.body ?? '');

function OtherMessage({
  message,
  onActions,
}: {
  message: RideMessage;
  onActions: (message: RideMessage) => void;
}) {
  const time = formatMessageTime(message.createdAt);
  // A deleted account's messages can't be reported or blocked from the chat.
  const actionable = message.state !== 'removed';
  return (
    <Pressable
      style={styles.otherRow}
      accessible
      accessibilityLabel={`${message.senderName}${message.senderIsCreator ? ', creator' : ''}, ${time}: ${shownText(message)}`}
      accessibilityHint={actionable ? 'Long press to report or block' : undefined}
      accessibilityActions={
        actionable ? [{ name: 'longpress', label: 'Report or block' }] : undefined
      }
      onAccessibilityAction={() => onActions(message)}
      onLongPress={actionable ? () => onActions(message) : undefined}
      testID="ride-chat-message"
    >
      <Avatar
        size={sizes.selectionAvatar}
        name={message.senderName}
        source={message.senderPhotoUrl ? { uri: message.senderPhotoUrl } : undefined}
      />
      <View style={styles.otherText}>
        <View style={styles.meta}>
          <AppText variant="label" style={styles.name}>
            {message.senderName}
          </AppText>
          {message.senderIsCreator ? <StatusPill label="Creator" tone="brand" /> : null}
          <AppText variant="micro" color="secondary">
            {time}
          </AppText>
        </View>
        <View style={[styles.bubble, styles.otherBubble]}>
          {message.state === 'visible' ? (
            <AppText variant="body">{message.body}</AppText>
          ) : (
            <AppText variant="body" color="secondary" style={styles.placeholder}>
              {shownText(message)}
            </AppText>
          )}
        </View>
      </View>
    </Pressable>
  );
}

function OwnBubble({ message }: { message: RideMessage }) {
  const time = formatMessageTime(message.createdAt);
  return (
    <View
      style={styles.ownRow}
      accessible
      accessibilityLabel={`You, ${time}: ${shownText(message)}`}
      testID="ride-chat-own-message"
    >
      <AppText variant="micro" color="secondary">
        {`You · ${time}`}
      </AppText>
      <View style={[styles.bubble, styles.ownBubble]}>
        {message.state === 'visible' ? (
          <AppText variant="body" selectable>
            {message.body}
          </AppText>
        ) : (
          <AppText variant="body" color="secondary" style={styles.placeholder}>
            {shownText(message)}
          </AppText>
        )}
      </View>
    </View>
  );
}

function OutgoingBubble({
  message,
  onRetry,
  onDiscard,
}: {
  message: OutgoingMessage;
  onRetry: (clientId: string) => void;
  onDiscard: (clientId: string) => void;
}) {
  const failed = message.status === 'failed';
  const noRetry: readonly string[] = ['closed', 'invalid', 'restricted'];
  const canRetry = failed && !noRetry.includes(message.error?.kind ?? '');
  return (
    <View style={styles.ownRow} testID={failed ? 'ride-chat-failed' : 'ride-chat-sending'}>
      <View style={[styles.bubble, styles.ownBubble, failed && styles.failedBubble]}>
        <AppText variant="body">{message.body}</AppText>
      </View>
      {failed ? (
        <View style={styles.failedActions}>
          <AppText
            variant="micro"
            color="danger"
            accessibilityLiveRegion="polite"
            style={styles.failedText}
          >
            {`Not sent. ${message.error?.message ?? ''}`}
          </AppText>
          {canRetry ? (
            <Button label="Retry" variant="secondary" onPress={() => onRetry(message.clientId)} />
          ) : null}
          <Button label="Remove" variant="tertiary" onPress={() => onDiscard(message.clientId)} />
        </View>
      ) : (
        <AppText variant="micro" color="secondary">
          Sending…
        </AppText>
      )}
    </View>
  );
}

function ChatFooter({
  state,
  text,
  onChangeText,
  onSend,
}: {
  state: Ready;
  text: string;
  onChangeText: (text: string) => void;
  onSend: () => string | null;
}) {
  const { summary } = state;
  if (!summary.canSend) {
    return (
      <InfoPanel
        testID="ride-chat-closed"
        title="Chat closed"
        message={
          summary.closeReason && summary.deleteOn
            ? closedNotice(summary.closeReason, summary.deleteOn)
            : 'This chat is closed.'
        }
      />
    );
  }
  return <Composer text={text} onChangeText={onChangeText} onSend={onSend} />;
}

function Composer({
  text,
  onChangeText,
  onSend,
}: {
  text: string;
  onChangeText: (text: string) => void;
  onSend: () => string | null;
}) {
  const [error, setError] = useState<string | null>(null);
  const length = messageLength(text);
  const submit = () => setError(onSend());
  return (
    <View style={styles.composer}>
      <View style={styles.composerRow}>
        <TextInput
          testID="ride-chat-input"
          accessibilityLabel="Message"
          accessibilityHint={error ? `Error: ${error}` : undefined}
          aria-invalid={Boolean(error)}
          placeholder="Message"
          placeholderTextColor={colors.textSecondary}
          multiline
          value={text}
          onChangeText={(next) => {
            onChangeText(next);
            if (error) setError(null);
          }}
          maxFontSizeMultiplier={sizes.maxControlFontScale}
          style={[styles.input, error ? styles.inputInvalid : null]}
        />
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Send message"
          accessibilityState={{ disabled: length === 0 }}
          disabled={length === 0}
          onPress={submit}
          style={({ pressed }) => [
            styles.send,
            length === 0 && styles.sendDisabled,
            pressed && styles.pressed,
          ]}
          testID="ride-chat-send"
        >
          <Ionicons name="send" size={sizes.listIcon} color={colors.textOnPrimary} />
        </Pressable>
      </View>
      {error ? (
        <AppText variant="micro" color="danger" accessibilityLiveRegion="polite">
          {error}
        </AppText>
      ) : length >= COUNTER_FROM ? (
        <AppText
          variant="micro"
          color={length > RIDE_MESSAGE_MAX ? 'danger' : 'secondary'}
          testID="ride-chat-counter"
        >
          {`${length.toLocaleString('en-IN')} / ${RIDE_MESSAGE_MAX.toLocaleString('en-IN')}`}
        </AppText>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  chatContent: { paddingHorizontal: 0, paddingTop: 0, paddingBottom: 0, gap: 0 },
  emptyBody: {
    flex: 1,
    gap: spacing.xxl,
    paddingHorizontal: spacing.gutter,
    paddingTop: spacing.xl,
  },
  banner: { paddingHorizontal: spacing.gutter, paddingTop: spacing.lg },
  list: { paddingHorizontal: spacing.gutter, paddingVertical: spacing.xl, gap: spacing.xl },
  listTop: { paddingBottom: spacing.md },
  systemLine: { textAlign: 'center', paddingVertical: spacing.xs },
  placeholder: { fontStyle: 'italic' },
  otherRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: spacing.lg,
    paddingRight: spacing.xxxl,
  },
  otherText: { flex: 1, gap: spacing.xs },
  meta: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: spacing.md },
  name: { flexShrink: 1 },
  bubble: {
    alignSelf: 'flex-start',
    maxWidth: '100%',
    paddingHorizontal: spacing.xl,
    paddingVertical: spacing.lg,
    borderRadius: radius.lg,
  },
  otherBubble: { backgroundColor: colors.surfaceMuted, borderWidth: 1, borderColor: colors.border },
  ownRow: { alignItems: 'flex-end', gap: spacing.xs, paddingLeft: spacing.xxxl * 2 },
  ownBubble: {
    alignSelf: 'flex-end',
    backgroundColor: colors.primarySoft,
    borderWidth: 1,
    borderColor: colors.primaryBorder,
  },
  failedBubble: { borderColor: colors.danger },
  failedActions: { alignItems: 'flex-end', gap: spacing.sm, alignSelf: 'stretch' },
  failedText: { textAlign: 'right' },
  composer: { gap: spacing.xs },
  composerRow: { flexDirection: 'row', alignItems: 'flex-end', gap: spacing.md },
  input: {
    ...typography.input,
    flex: 1,
    color: colors.textPrimary,
    minHeight: sizes.minTouchTarget,
    maxHeight: 140,
    paddingHorizontal: 11,
    paddingTop: 11,
    paddingBottom: 11,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radius.sm,
    backgroundColor: colors.surface,
  },
  inputInvalid: { borderColor: colors.danger },
  send: {
    width: sizes.minTouchTarget,
    height: sizes.minTouchTarget,
    borderRadius: sizes.minTouchTarget / 2,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.primary,
  },
  sendDisabled: { backgroundColor: colors.controlBorder },
  pressed: { opacity: 0.85 },
});
