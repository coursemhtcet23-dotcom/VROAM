import Ionicons from '@expo/vector-icons/Ionicons';
import { useIsFocused, useNavigation } from '@react-navigation/native';
import { Pressable, StyleSheet, View } from 'react-native';

import { AppText } from '../../components';
import { unreadLabel } from '../../features/chat/rideChat';
import { useRideChatSummary } from '../../features/chat/useRideChatSummary';
import { colors, radius, sizes, spacing } from '../../theme';

/**
 * "Ride chat" with the unread count (VROAM-21), on ride details and the lobby. Shown only
 * while the database lets the viewer read the chat: not to requesters or other members, and
 * gone once the chat's messages are deleted. `refreshKey` re-reads it when the ride or the
 * viewer's seat changes.
 */
export function RideChatLink({
  rideId,
  route,
  refreshKey,
}: {
  rideId: string;
  /** The ride's "From → To" line, shown under the chat's title. */
  route?: string;
  refreshKey: string;
}) {
  const navigation = useNavigation();
  const focused = useIsFocused();
  const summary = useRideChatSummary(rideId, refreshKey, focused);
  if (!summary?.canRead) return null;
  const unread = unreadLabel(summary.unreadCount);
  const state = !summary.canSend
    ? 'closed'
    : summary.unreadCount === 1
      ? '1 unread message'
      : summary.unreadCount > 1
        ? `${summary.unreadCount} unread messages`
        : null;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={state ? `Ride chat, ${state}` : 'Ride chat'}
      onPress={() => navigation.navigate('RideChat', { rideId, route })}
      style={({ pressed }) => [styles.link, pressed && styles.pressed]}
      testID="ride-chat-link"
    >
      <Ionicons name="chatbubbles-outline" size={sizes.listIcon} color={colors.primary} />
      <View style={styles.text}>
        <AppText variant="subtitleStrong" style={styles.label}>
          Ride chat
        </AppText>
        {!summary.canSend ? (
          <AppText variant="micro" color="secondary">
            Closed · read only
          </AppText>
        ) : null}
      </View>
      {unread ? (
        <View style={styles.badge} testID="ride-chat-unread">
          <AppText variant="microStrong" style={styles.badgeText}>
            {unread}
          </AppText>
        </View>
      ) : null}
      <Ionicons name="chevron-forward" size={sizes.listIcon} color={colors.textSecondary} />
    </Pressable>
  );
}

const styles = StyleSheet.create({
  link: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
    minHeight: sizes.minTouchTarget,
    paddingHorizontal: spacing.xl,
    paddingVertical: spacing.md,
    borderRadius: radius.lg,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.surface,
  },
  pressed: { backgroundColor: colors.surfaceMuted },
  text: { flex: 1, gap: spacing.xxs },
  label: { color: colors.primary },
  badge: {
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.xxs,
    borderRadius: radius.pill,
    backgroundColor: colors.primary,
  },
  badgeText: { color: colors.textOnPrimary },
});
