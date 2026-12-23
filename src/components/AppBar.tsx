import Ionicons from '@expo/vector-icons/Ionicons';
import { Pressable, StyleSheet, View } from 'react-native';

import { colors, sizes, spacing } from '../theme';
import { AppText } from './AppText';
import type { IconName } from './ListRow';

export interface AppBarProps {
  title: string;
  /**
   * Optional second line. With a subtitle the bar uses the larger setup-step title style
   * (Figma 2:10 / 2:14); without one it uses the compact state-screen style (14:13).
   */
  subtitle?: string;
  /** When provided, a back button is shown. Android hardware back is handled by navigation. */
  onBack?: () => void;
  /** An optional icon button on the right (for example a screen's options). */
  action?: { icon: IconName; label: string; onPress: () => void; testID?: string };
}

export function AppBar({ title, subtitle, onBack, action }: AppBarProps) {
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
      <View style={styles.titles} accessible accessibilityRole="header">
        <AppText variant={subtitle ? 'appBarTitle' : 'label'} align="center">
          {title}
        </AppText>
        {subtitle ? (
          <AppText variant="subtitle" color="secondary" align="center">
            {subtitle}
          </AppText>
        ) : null}
      </View>
      {action ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={action.label}
          onPress={action.onPress}
          hitSlop={spacing.md}
          style={styles.side}
          testID={action.testID}
        >
          <Ionicons name={action.icon} size={18} color={colors.textPrimary} />
        </Pressable>
      ) : (
        <View style={styles.side} />
      )}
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
  titles: { flex: 1, gap: spacing.xxs },
});
