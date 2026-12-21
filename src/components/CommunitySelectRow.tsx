import { Pressable, StyleSheet, View, type ImageSourcePropType } from 'react-native';

import { colors, sizes, spacing } from '../theme';
import { AppText } from './AppText';
import { Avatar } from './Avatar';
import { Checkbox } from './Checkbox';
import { StatusPill, type StatusTone } from './StatusPill';

export interface CommunitySelectRowProps {
  name: string;
  /** Access line, e.g. "Open · Join instantly". */
  subtitle: string;
  /** Type and optional description. */
  detail?: string;
  crest?: ImageSourcePropType;
  /**
   * `select`: a checkbox the user toggles. `status`: a membership pill instead of a checkbox;
   * pass `onPress` when the status has an action (e.g. leave).
   */
  trailing:
    | { kind: 'select'; checked: boolean; onToggle: () => void }
    | { kind: 'status'; label: string; tone: StatusTone; onPress?: () => void; hint?: string };
  disabled?: boolean;
}

/** Community selection row (2:18): 34pt crest, name, access copy, and checkbox or status. */
export function CommunitySelectRow({
  name,
  subtitle,
  detail,
  crest,
  trailing,
  disabled = false,
}: CommunitySelectRowProps) {
  const content = (
    <>
      <Avatar size={sizes.selectionAvatar} source={crest} name={name} />
      <View style={styles.labels}>
        <AppText variant="label" numberOfLines={2}>
          {name}
        </AppText>
        <AppText variant="caption" color="secondary">
          {subtitle}
        </AppText>
        {detail ? (
          <AppText variant="caption" color="secondary" numberOfLines={2}>
            {detail}
          </AppText>
        ) : null}
      </View>
      {trailing.kind === 'select' ? (
        <Checkbox checked={trailing.checked} />
      ) : (
        <StatusPill label={trailing.label} tone={trailing.tone} />
      )}
    </>
  );

  const description = [name, subtitle, detail].filter(Boolean).join(', ');

  if (trailing.kind === 'select') {
    return (
      <Pressable
        accessibilityRole="checkbox"
        accessibilityLabel={description}
        accessibilityState={{ checked: trailing.checked, disabled }}
        disabled={disabled}
        onPress={trailing.onToggle}
        style={({ pressed }) => [styles.row, pressed && styles.pressed]}
      >
        {content}
      </Pressable>
    );
  }

  const label = `${description}, ${trailing.label}`;
  if (!trailing.onPress) {
    return (
      <View style={styles.row} accessible accessibilityLabel={label}>
        {content}
      </View>
    );
  }
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityHint={trailing.hint}
      accessibilityState={{ disabled }}
      disabled={disabled}
      onPress={trailing.onPress}
      style={({ pressed }) => [styles.row, pressed && styles.pressed]}
    >
      {content}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.lg,
    paddingVertical: 11,
    paddingHorizontal: 2,
    minHeight: sizes.minTouchTarget,
  },
  labels: { flex: 1, gap: spacing.xxs },
  pressed: { backgroundColor: colors.surfaceMuted },
});
