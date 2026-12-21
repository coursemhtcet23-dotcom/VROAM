import Ionicons from '@expo/vector-icons/Ionicons';
import { Pressable, StyleSheet, View } from 'react-native';

import { colors, sizes, spacing } from '../theme';
import { AppText } from './AppText';

export interface AppBarProps {
  title: string;
  /** When provided, a back button is shown. Android hardware back is handled by navigation. */
  onBack?: () => void;
}

/** Centred-title app bar used by the state/detail frames (e.g. 14:13, 14:17). */
export function AppBar({ title, onBack }: AppBarProps) {
  return (
    <View style={styles.bar}>
      {onBack ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Go back"
          onPress={onBack}
          hitSlop={spacing.md}
          style={styles.side}
        >
          <Ionicons name="arrow-back" size={18} color={colors.textPrimary} />
        </Pressable>
      ) : (
        <View style={styles.side} />
      )}
      <AppText variant="label" align="center" accessibilityRole="header" style={styles.title}>
        {title}
      </AppText>
      <View style={styles.side} />
    </View>
  );
}

const styles = StyleSheet.create({
  bar: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: spacing.gutter - (sizes.minTouchTarget - 18) / 2,
    paddingTop: spacing.md,
    minHeight: sizes.minTouchTarget,
  },
  side: {
    width: sizes.minTouchTarget,
    height: sizes.minTouchTarget,
    alignItems: 'center',
    justifyContent: 'center',
  },
  title: { flex: 1 },
});
