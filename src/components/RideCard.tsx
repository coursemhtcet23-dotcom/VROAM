import { Pressable, StyleSheet, View, type ImageSourcePropType } from 'react-native';

import { colors, radius, sizes, spacing } from '../theme';
import { AppText } from './AppText';
import { Avatar } from './Avatar';

/** Accent shown on the card's leading edge; Figma uses green for open and orange when nearly full. */
export type RideCardAccent = 'open' | 'attention';

const accentColors: Record<RideCardAccent, string> = {
  open: colors.success,
  attention: colors.attention,
};

export interface RideCardProps {
  origin: string;
  destination: string;
  /** Pre-formatted departure, e.g. "Today, 7:45 AM". Formatting belongs to the caller. */
  departureLabel: string;
  /** Pre-formatted capacity copy, e.g. "1 of 4 filled · 3 left". */
  capacityLabel: string;
  /** Optional extra line, e.g. "Equal split · Cab · NMIMS" (split, type and audience). */
  detailLabel?: string;
  hostName: string;
  hostAvatar?: ImageSourcePropType;
  /** Optional suffix after the host name, e.g. a ride reference. */
  hostDetail?: string;
  accent?: RideCardAccent;
  onPress?: () => void;
}

/** Ride summary row from the community feed (2:30). Presentational only. */
export function RideCard({
  origin,
  destination,
  departureLabel,
  capacityLabel,
  detailLabel,
  hostName,
  hostAvatar,
  hostDetail,
  accent = 'open',
  onPress,
}: RideCardProps) {
  const host = hostDetail ? `${hostName} · ${hostDetail}` : hostName;
  const detail = detailLabel ? `, ${detailLabel}` : '';
  const label = `Ride from ${origin} to ${destination}, ${departureLabel}, ${capacityLabel}${detail}, hosted by ${hostName}`;

  return (
    <Pressable
      accessibilityRole={onPress ? 'button' : undefined}
      accessible
      accessibilityLabel={label}
      disabled={!onPress}
      onPress={onPress}
      style={({ pressed }) => [styles.card, pressed && styles.pressed]}
    >
      <View style={[styles.accent, { backgroundColor: accentColors[accent] }]} />
      <View style={styles.body}>
        <View style={styles.routeRow}>
          <AppText variant="routeTitle" style={styles.route}>
            {`${origin}   →   ${destination}`}
          </AppText>
          <AppText variant="microStrong" color="brand">
            {capacityLabel}
          </AppText>
        </View>
        <AppText variant="subtitle" color="secondary">
          {departureLabel}
        </AppText>
        {detailLabel ? (
          <AppText variant="caption" color="secondary" numberOfLines={2}>
            {detailLabel}
          </AppText>
        ) : null}
        <View style={styles.hostRow}>
          <Avatar size={sizes.hostAvatar} source={hostAvatar} name={hostName} />
          <AppText variant="caption" color="secondary" style={styles.route} numberOfLines={1}>
            {host}
          </AppText>
        </View>
      </View>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  card: { flexDirection: 'row', gap: spacing.lg, alignSelf: 'stretch' },
  accent: { width: sizes.routeAccentWidth, borderRadius: radius.sm / 4 },
  body: { flex: 1, gap: 5, paddingVertical: spacing.xs },
  routeRow: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: spacing.lg },
  route: { flexShrink: 1, flexGrow: 1 },
  hostRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.lg },
  pressed: { backgroundColor: colors.surfaceMuted },
});
