import { useCallback, useRef, useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';

import {
  AppBar,
  AppText,
  Button,
  Divider,
  EmptyState,
  ErrorState,
  InfoPanel,
  LoadingState,
  Screen,
} from '../../components';
import {
  formatNotificationTime,
  notificationTarget,
  type AppNotification,
  type NotificationCursor,
} from '../../features/rides/notifications';
import type { RideError } from '../../features/rides/ridesRepository';
import { useRidesRepository } from '../../features/rides/RidesProvider';
import { usePagedList } from '../../features/rides/usePagedList';
import type { RootStackScreenProps } from '../../navigation/types';
import { colors, radius, spacing } from '../../theme';

/**
 * In-app notification inbox (Task 10), opened from the Home bell (Figma 2:26). Shows only the
 * signed-in user's notifications, newest first. Opening one marks it read and goes to the
 * ride screen it is about; that screen checks access again, so a link to a ride the user can
 * no longer see shows its "not available" state. No push delivery.
 */
export function NotificationsScreen({ navigation }: RootStackScreenProps<'Notifications'>) {
  const repository = useRidesRepository();
  const load = useCallback(
    (cursor: NotificationCursor | null) => repository.listNotifications(cursor),
    [repository],
  );
  const { state, retry, loadMore, update } = usePagedList(load);
  const [actionError, setActionError] = useState<RideError | null>(null);
  const [markingAll, setMarkingAll] = useState(false);
  const inFlight = useRef(false);

  const items = state.status === 'ready' ? state.items : [];
  const hasUnread = items.some((n) => n.readAt === null);

  const open = async (notification: AppNotification) => {
    setActionError(null);
    if (notification.readAt === null) {
      const result = await repository.markNotificationRead(notification.id);
      if (result.ok) {
        update((list) =>
          list.map((n) => (n.id === notification.id ? { ...n, readAt: result.data } : n)),
        );
      } else {
        setActionError(result.error);
      }
    }
    const target = notificationTarget(notification);
    if (!target) return;
    if (target.screen === 'Communities') {
      navigation.navigate('Communities');
      return;
    }
    const params = { rideId: target.rideId };
    switch (target.screen) {
      case 'RideRequests':
        navigation.navigate('RideRequests', params);
        return;
      case 'JoinRequest':
        navigation.navigate('JoinRequest', params);
        return;
      case 'RideLobby':
        navigation.navigate('RideLobby', params);
        return;
      case 'FareSplit':
        navigation.navigate('FareSplit', params);
        return;
      case 'RidePayment':
        navigation.navigate('RidePayment', params);
        return;
      case 'Settlement':
        navigation.navigate('Settlement', params);
        return;
      case 'RideDetail':
        navigation.navigate('RideDetail', params);
        return;
    }
  };

  const markAll = async () => {
    if (inFlight.current) return;
    inFlight.current = true;
    setMarkingAll(true);
    setActionError(null);
    const result = await repository.markAllNotificationsRead();
    inFlight.current = false;
    setMarkingAll(false);
    if (!result.ok) {
      setActionError(result.error);
      return;
    }
    const now = new Date();
    update((list) => list.map((n) => (n.readAt ? n : { ...n, readAt: now })));
  };

  return (
    <Screen
      testID="notifications-screen"
      header={<AppBar title="Notifications" onBack={navigation.goBack} />}
    >
      {state.status === 'loading' ? (
        <LoadingState label="Loading notifications…" />
      ) : state.status === 'error' ? (
        <ErrorState
          status="Couldn’t load"
          title="Notifications didn’t load"
          description={state.error.message}
          onRetry={retry}
        />
      ) : state.items.length === 0 ? (
        <EmptyState
          testID="notifications-empty"
          title="No notifications yet"
          description="Updates about your rides, requests and payments will appear here."
        />
      ) : (
        <>
          {hasUnread ? (
            <Button
              label="Mark all as read"
              variant="tertiary"
              loading={markingAll}
              onPress={() => void markAll()}
            />
          ) : null}
          <View testID="notifications-list">
            {state.items.map((notification, index) => (
              <View key={notification.id}>
                {index > 0 ? <Divider /> : null}
                <NotificationRow
                  notification={notification}
                  onPress={() => void open(notification)}
                />
              </View>
            ))}
          </View>
          {state.notice ? (
            <InfoPanel
              tone="danger"
              live
              title="Couldn’t load more"
              message={state.notice.message}
            />
          ) : null}
          {state.nextCursor ? (
            <Button
              label="Load more"
              variant="secondary"
              loading={state.loadingMore}
              onPress={() => void loadMore()}
            />
          ) : null}
        </>
      )}
      {actionError ? (
        <InfoPanel tone="danger" live title="Not updated" message={actionError.message} />
      ) : null}
    </Screen>
  );
}

function NotificationRow({
  notification,
  onPress,
}: {
  notification: AppNotification;
  onPress: () => void;
}) {
  const unread = notification.readAt === null;
  const time = formatNotificationTime(notification.createdAt);
  const linked = notificationTarget(notification) !== null;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`${unread ? 'Unread. ' : ''}${notification.title}. ${notification.message} ${time}`}
      accessibilityHint={linked ? 'Opens the ride' : undefined}
      onPress={onPress}
      style={({ pressed }) => [styles.row, pressed && styles.pressed]}
      testID={`notification-${notification.id}`}
    >
      <View style={[styles.dot, unread ? styles.dotUnread : null]} />
      <View style={styles.text}>
        <AppText variant={unread ? 'subtitleStrong' : 'subtitle'}>{notification.title}</AppText>
        <AppText variant="caption" color="secondary">
          {notification.message}
        </AppText>
        <AppText variant="micro" color="secondary">
          {time}
        </AppText>
      </View>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  row: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: spacing.lg,
    paddingVertical: spacing.xl,
    minHeight: 44,
  },
  pressed: { backgroundColor: colors.surfaceMuted },
  dot: { width: 8, height: 8, borderRadius: radius.pill, marginTop: 5 },
  dotUnread: { backgroundColor: colors.primary },
  text: { flex: 1, gap: spacing.xs },
});
