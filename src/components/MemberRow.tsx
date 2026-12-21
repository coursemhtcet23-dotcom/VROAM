import { Pressable, StyleSheet, View, type ImageSourcePropType } from 'react-native';

import { colors, radius, sizes, spacing } from '../theme';
import { AppText } from './AppText';
import { Avatar } from './Avatar';

export interface MemberRowProps {
  name: string;
  photo?: ImageSourcePropType;
  /** Shows the green "Creator" label instead of an action. */
  isCreator?: boolean;
  /** Outlined "Remove" action (creator lobby, before the ride starts). */
  onRemove?: () => void;
  disabled?: boolean;
}

/** One accepted member in the creator's lobby (Figma 2:46). */
export function MemberRow({ name, photo, isCreator = false, onRemove, disabled }: MemberRowProps) {
  return (
    <View style={styles.row}>
      <View
        style={styles.member}
        accessible
        accessibilityLabel={isCreator ? `${name}, creator` : name}
      >
        <Avatar size={sizes.selectionAvatar} source={photo} name={name} />
        <AppText variant="label" numberOfLines={2} style={styles.name}>
          {name}
        </AppText>
        {isCreator ? (
          <AppText variant="microStrong" style={styles.creator}>
            Creator
          </AppText>
        ) : null}
      </View>
      {!isCreator && onRemove ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={`Remove ${name}`}
          accessibilityState={{ disabled: Boolean(disabled) }}
          disabled={disabled}
          onPress={onRemove}
          hitSlop={spacing.lg}
          style={({ pressed }) => [
            styles.remove,
            pressed && styles.pressed,
            disabled && styles.disabled,
          ]}
        >
          <AppText
            variant="microStrong"
            style={styles.removeLabel}
            maxFontSizeMultiplier={sizes.maxControlFontScale}
          >
            Remove
          </AppText>
        </Pressable>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.lg,
    minHeight: sizes.minTouchTarget,
    paddingVertical: spacing.md,
  },
  member: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: spacing.lg },
  name: { flex: 1 },
  creator: { color: colors.success },
  remove: {
    paddingHorizontal: spacing.xl,
    paddingVertical: spacing.sm,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.surface,
  },
  removeLabel: { color: colors.primary },
  pressed: { backgroundColor: colors.surfaceMuted },
  disabled: { opacity: 0.5 },
});
