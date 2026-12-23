import { Modal, Pressable, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { colors, elevation, radius, spacing } from '../theme';
import { AppText } from './AppText';
import { Button } from './Button';
import { LocationsMap, type MapPin } from './LocationsMap';

/**
 * A bottom sheet with one pin on a small map (VROAM-18), e.g. a requester's pickup in the
 * creator's Requests screen. Android back and backdrop taps close it.
 */
export function PinPreviewSheet({
  pin,
  title,
  onClose,
}: {
  /** The pin to show; null hides the sheet. */
  pin: MapPin | null;
  title: string;
  onClose: () => void;
}) {
  const insets = useSafeAreaInsets();
  return (
    <Modal
      visible={pin !== null}
      transparent
      animationType="slide"
      onRequestClose={onClose}
      statusBarTranslucent
      navigationBarTranslucent
    >
      <View style={styles.root}>
        <Pressable
          style={StyleSheet.absoluteFill}
          onPress={onClose}
          accessibilityRole="button"
          accessibilityLabel="Close map"
        />
        <View
          style={[styles.sheet, { paddingBottom: Math.max(insets.bottom, spacing.xxxl) }]}
          accessibilityViewIsModal
          testID="pin-preview-sheet"
        >
          <AppText variant="subtitleStrong" accessibilityRole="header">
            {title}
          </AppText>
          {pin ? <LocationsMap pins={[pin]} /> : null}
          <Button label="Close" variant="secondary" onPress={onClose} />
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, justifyContent: 'flex-end', backgroundColor: colors.overlay },
  sheet: {
    backgroundColor: colors.surface,
    borderTopLeftRadius: radius.sheet,
    borderTopRightRadius: radius.sheet,
    paddingHorizontal: spacing.gutter,
    paddingTop: spacing.xxxl,
    gap: spacing.xl,
    ...elevation.sheet,
  },
});
