import Ionicons from '@expo/vector-icons/Ionicons';
import { Pressable, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { colors, elevation, radius, sizes, spacing } from '../theme';
import { AppText } from './AppText';

export interface LiveBannerProps {
  title: string;
  message: string;
  onOpen: () => void;
  onDismiss: () => void;
}

/**
 * The in-app banner for a new notification or chat message while the app is open (VROAM-25).
 * It sits below the status bar over the current screen, grows with the text size, and opens
 * the screen it is about when tapped.
 */
export function LiveBanner({ title, message, onOpen, onDismiss }: LiveBannerProps) {
  const insets = useSafeAreaInsets();
  return (
    <View
      pointerEvents="box-none"
      style={[styles.wrap, { top: insets.top + spacing.md }]}
      testID="live-banner"
    >
      <View style={styles.card}>
        <Pressable
          onPress={onOpen}
          accessibilityRole="button"
          accessibilityLabel={`${title}. ${message}`}
          accessibilityHint="Opens it"
          style={({ pressed }) => [styles.body, pressed && styles.pressed]}
          testID="live-banner-open"
        >
          <View style={styles.icon}>
            <Ionicons name="notifications-outline" size={18} color={colors.primary} />
          </View>
          <View style={styles.text}>
            <AppText variant="subtitleStrong" numberOfLines={2}>
              {title}
            </AppText>
            <AppText variant="subtitle" color="secondary" numberOfLines={3}>
              {message}
            </AppText>
          </View>
        </Pressable>
        <Pressable
          onPress={onDismiss}
          accessibilityRole="button"
          accessibilityLabel="Dismiss"
          hitSlop={spacing.xs}
          style={styles.close}
          testID="live-banner-dismiss"
        >
          <Ionicons name="close" size={18} color={colors.textSecondary} />
        </Pressable>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: {
    position: 'absolute',
    left: spacing.gutter / 2,
    right: spacing.gutter / 2,
  },
  card: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    backgroundColor: colors.surface,
    borderRadius: radius.lg,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.border,
    ...elevation.banner,
  },
  body: {
    flex: 1,
    flexDirection: 'row',
    gap: spacing.lg,
    paddingVertical: spacing.xl,
    paddingLeft: spacing.xl,
    minHeight: sizes.minTouchTarget,
  },
  pressed: { opacity: 0.7 },
  icon: {
    width: 32,
    height: 32,
    borderRadius: radius.pill,
    backgroundColor: colors.primarySoft,
    alignItems: 'center',
    justifyContent: 'center',
  },
  text: { flex: 1, gap: spacing.xxs },
  close: {
    width: sizes.minTouchTarget,
    height: sizes.minTouchTarget,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
