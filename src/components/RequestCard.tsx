import Ionicons from '@expo/vector-icons/Ionicons';
import { Pressable, StyleSheet, View, type ImageSourcePropType } from 'react-native';

import { colors, radius, sizes, spacing } from '../theme';
import { AppText } from './AppText';
import { Avatar } from './Avatar';

export interface RequestCardProps {
  name: string;
  photo?: ImageSourcePropType;
  /** The requester's own pickup and drop-off labels. */
  pickup: string;
  destination: string;
  onAccept: () => void;
  onReject: () => void;
  /** Disables both actions, e.g. while any decision on the ride is being saved. */
  disabled?: boolean;
  /** Opens the requester's shared pickup / drop-off pin on a map (VROAM-18); no button when absent. */
  onViewPickup?: () => void;
  onViewDropoff?: () => void;
}

/** Pending join request in the creator's inbox: requester, route, outlined Accept/Reject. */
export function RequestCard({
  name,
  photo,
  pickup,
  destination,
  onAccept,
  onReject,
  disabled = false,
  onViewPickup,
  onViewDropoff,
}: RequestCardProps) {
  return (
    <View style={styles.card}>
      <View
        style={styles.requester}
        accessible
        accessibilityLabel={`${name}, requested pickup ${pickup}, destination ${destination}`}
      >
        <Avatar size={sizes.selectionAvatar} source={photo} name={name} />
        <View style={styles.labels}>
          <AppText variant="label" numberOfLines={2}>
            {name}
          </AppText>
          <AppText variant="caption" color="secondary">
            {`Requested pickup: ${pickup}`}
          </AppText>
          <AppText variant="caption" color="secondary">
            {`Destination: ${destination}`}
          </AppText>
        </View>
      </View>
      {onViewPickup || onViewDropoff ? (
        <View style={styles.pinLinks}>
          {onViewPickup ? (
            <PinLink
              label="View pickup on map"
              accessibilityLabel={`View ${name}’s pickup on a map`}
              onPress={onViewPickup}
            />
          ) : null}
          {onViewDropoff ? (
            <PinLink
              label="View drop-off on map"
              accessibilityLabel={`View ${name}’s drop-off on a map`}
              onPress={onViewDropoff}
            />
          ) : null}
        </View>
      ) : null}
      <View style={styles.actions}>
        <DecisionButton
          label="Accept"
          accessibilityLabel={`Accept ${name}`}
          color={colors.success}
          onPress={onAccept}
          disabled={disabled}
        />
        <DecisionButton
          label="Reject"
          accessibilityLabel={`Reject ${name}`}
          color={colors.danger}
          onPress={onReject}
          disabled={disabled}
        />
      </View>
    </View>
  );
}

function PinLink({
  label,
  accessibilityLabel,
  onPress,
}: {
  label: string;
  accessibilityLabel: string;
  onPress: () => void;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel}
      onPress={onPress}
      hitSlop={spacing.md}
      style={({ pressed }) => [styles.pinLink, pressed && styles.pressed]}
    >
      <Ionicons name="map-outline" size={16} color={colors.primary} />
      <AppText variant="caption" color="brand">
        {label}
      </AppText>
    </Pressable>
  );
}

function DecisionButton({
  label,
  accessibilityLabel,
  color,
  onPress,
  disabled,
}: {
  label: string;
  accessibilityLabel: string;
  color: string;
  onPress: () => void;
  disabled: boolean;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel}
      accessibilityState={{ disabled }}
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => [
        styles.decision,
        { borderColor: color },
        pressed && styles.pressed,
        disabled && styles.disabled,
      ]}
    >
      <AppText
        variant="subtitleStrong"
        style={{ color }}
        maxFontSizeMultiplier={sizes.maxControlFontScale}
      >
        {label}
      </AppText>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  card: { gap: spacing.xl, paddingVertical: spacing.xl },
  requester: { flexDirection: 'row', alignItems: 'flex-start', gap: spacing.lg },
  labels: { flex: 1, gap: spacing.xxs },
  actions: { flexDirection: 'row', gap: spacing.lg },
  pinLinks: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.xl },
  pinLink: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xs,
    minHeight: sizes.minTouchTarget,
    borderRadius: radius.md,
  },
  decision: {
    flex: 1,
    minHeight: sizes.minTouchTarget,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: radius.lg,
    borderWidth: 1,
    backgroundColor: colors.surface,
  },
  pressed: { backgroundColor: colors.surfaceMuted },
  disabled: { opacity: 0.5 },
});
