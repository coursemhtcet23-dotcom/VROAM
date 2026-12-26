import {
  NavigationContainerRefContext,
  useNavigation,
  type NavigationProp,
} from '@react-navigation/native';
import { useCallback, useContext, useEffect, useRef, useState } from 'react';
import { AccessibilityInfo } from 'react-native';

import { LiveBanner } from '../../components';
import { openNotificationTarget } from '../../navigation/openNotificationTarget';
import type { RootStackParamList } from '../../navigation/types';
import { useChatRepository } from '../chat/ChatProvider';
import { usePush } from '../push/PushProvider';
import { isPushSupported, onPushReceived } from '../push/pushDevice';
import { parsePushTap, RIDE_CHAT_PUSH_TYPE } from '../push/pushTap';
import { notificationTarget, type AppNotification } from '../rides/notifications';
import { useRidesRepository } from '../rides/RidesProvider';
import { useLive } from './LiveProvider';

/** How long a banner stays before it goes by itself. */
export const LIVE_BANNER_MS = 8_000;
/** Chat messages arriving within this time for one ride show one banner. */
export const CHAT_BANNER_DELAY_MS = 1_500;

interface Banner {
  key: string;
  title: string;
  message: string;
  open: () => void;
}

/**
 * Shows a banner for each new notification and chat message while the app is open (VROAM-25),
 * from a live signal or a push, whichever comes first: the same notification or chat message
 * shows one banner. Content is loaded through the usual functions, so a push meant for another
 * account that used this phone shows nothing. A chat banner never contains message text, and
 * nothing is shown for the ride screen or chat being viewed or for a muted chat.
 */
export function LiveBannerHost() {
  const { addListener } = useLive();
  const rides = useRidesRepository();
  const chat = useChatRepository();
  const { noteInboxChanged } = usePush();
  const navigation = useNavigation<NavigationProp<RootStackParamList>>();
  const container = useContext(NavigationContainerRefContext);
  const [banner, setBanner] = useState<Banner | null>(null);
  const seenNotifications = useRef(new Set<string>());
  const shownChatSeq = useRef(new Map<string, number>());
  const chatTimers = useRef(new Map<string, ReturnType<typeof setTimeout>>());
  const mounted = useRef(true);

  useEffect(() => {
    mounted.current = true;
    const timers = chatTimers.current;
    return () => {
      mounted.current = false;
      for (const timer of timers.values()) clearTimeout(timer);
      timers.clear();
    };
  }, []);

  const currentRide = useCallback((): { name: string; rideId: string | null } => {
    const route = container?.getCurrentRoute();
    const params: unknown = route?.params;
    const rideId =
      typeof params === 'object' && params !== null && 'rideId' in params
        ? (params as { rideId: unknown }).rideId
        : null;
    return { name: route?.name ?? '', rideId: typeof rideId === 'string' ? rideId : null };
  }, [container]);

  const show = useCallback((next: Banner) => {
    if (!mounted.current) return;
    setBanner(next);
    AccessibilityInfo.announceForAccessibility(`${next.title}. ${next.message}`);
  }, []);

  const openNotification = useCallback(
    async (notification: AppNotification) => {
      const marked = await rides.markNotificationRead(notification.id);
      if (!marked.ok && marked.error.kind === 'notificationNotFound') return;
      noteInboxChanged();
      const target = notificationTarget(notification);
      if (target) openNotificationTarget(navigation, target);
      else navigation.navigate('Notifications');
    },
    [rides, noteInboxChanged, navigation],
  );

  const showNotification = useCallback(
    async (id: string) => {
      if (seenNotifications.current.has(id)) return;
      seenNotifications.current.add(id);
      const page = await rides.listNotifications(null);
      if (!page.ok) return;
      const notification = page.data.items.find((item) => item.id === id);
      if (!notification || notification.readAt) return;
      // The ride's own screen updates by itself instead.
      if (notification.rideId && currentRide().rideId === notification.rideId) return;
      show({
        key: `notification:${id}`,
        title: notification.title,
        message: notification.message,
        open: () => void openNotification(notification),
      });
    },
    [rides, currentRide, show, openNotification],
  );

  const showChat = useCallback(
    (rideId: string) => {
      if (!chat || chatTimers.current.has(rideId)) return;
      const viewingChat = () => {
        const route = currentRide();
        return route.name === 'RideChat' && route.rideId === rideId;
      };
      if (viewingChat()) return;
      const timer = setTimeout(() => {
        chatTimers.current.delete(rideId);
        void (async () => {
          if (viewingChat()) return;
          const summary = await chat.getSummary(rideId);
          if (!summary.ok || !summary.data.canRead) return;
          const { muted, unreadCount, lastSeq } = summary.data;
          if (muted || unreadCount === 0 || lastSeq <= (shownChatSeq.current.get(rideId) ?? 0)) {
            return;
          }
          shownChatSeq.current.set(rideId, lastSeq);
          const ride = await rides.getRide(rideId);
          if (viewingChat()) return;
          show({
            key: `chat:${rideId}:${lastSeq}`,
            title: 'New message in your ride chat',
            message: ride.ok
              ? `Your ride to ${ride.data.destination}`
              : 'Open the chat to read it.',
            open: () => navigation.navigate('RideChat', { rideId }),
          });
        })();
      }, CHAT_BANNER_DELAY_MS);
      chatTimers.current.set(rideId, timer);
    },
    [chat, rides, currentRide, show, navigation],
  );

  useEffect(
    () =>
      addListener((event) => {
        if (event.kind === 'notification') void showNotification(event.id);
        if (event.kind === 'chat') showChat(event.rideId);
      }),
    [addListener, showNotification, showChat],
  );

  // A push arriving while open is not shown by the system; it shows the same banner.
  useEffect(() => {
    if (!isPushSupported()) return undefined;
    return onPushReceived((data) => {
      const tap = parsePushTap(data);
      if (!tap) return;
      if (tap.notificationId) void showNotification(tap.notificationId);
      else if (tap.type === RIDE_CHAT_PUSH_TYPE && tap.rideId) showChat(tap.rideId);
    });
  }, [showNotification, showChat]);

  useEffect(() => {
    if (!banner) return undefined;
    const timer = setTimeout(() => setBanner(null), LIVE_BANNER_MS);
    return () => clearTimeout(timer);
  }, [banner]);

  if (!banner) return null;
  return (
    <LiveBanner
      key={banner.key}
      title={banner.title}
      message={banner.message}
      onOpen={() => {
        setBanner(null);
        banner.open();
      }}
      onDismiss={() => setBanner(null)}
    />
  );
}
