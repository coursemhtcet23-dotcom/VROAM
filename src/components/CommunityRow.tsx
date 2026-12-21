import { Pressable, StyleSheet, View, type ImageSourcePropType } from 'react-native';

import { colors, sizes, spacing } from '../theme';
import { AppText } from './AppText';
import { Avatar } from './Avatar';

export interface CommunityRowProps {
  name: string;
  /** Secondary line, e.g. a formatted member count supplied by the caller. */
  subtitle?: string;
  crest?: ImageSourcePropType;
  onPress?: () => void;
}

/** Community list row (Home 2:26): 48pt crest, name, and secondary line. */
export function CommunityRow({ name, subtitle, crest, onPress }: CommunityRowProps) {
  const content = (
    <>
      <Avatar size={sizes.communityAvatar} source={crest} name={name} />
      <View style={styles.labels}>
        <AppText variant="label" numberOfLines={2}>
          {name}
        </AppText>
        {subtitle ? (
          <AppText variant="caption" color="secondary">
            {subtitle}
          </AppText>
        ) : null}
      </View>
    </>
  );

  const label = subtitle ? `${name}, ${subtitle}` : name;

  if (!onPress) {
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
      onPress={onPress}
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
    paddingVertical: 13,
    paddingHorizontal: 2,
  },
  labels: { flex: 1, gap: spacing.xxs },
  pressed: { backgroundColor: colors.surfaceMuted },
});
