import { Modal, Pressable, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { colors, elevation, radius, spacing } from '../theme';
import { Button, type ButtonVariant } from './Button';
import { StateMessage } from './StateMessage';
import type { StatusTone } from './StatusPill';

export interface ConfirmationSheetProps {
  visible: boolean;
  title: string;
  message: string;
  confirmLabel: string;
  cancelLabel?: string;
  /** Use `destructive` for leave/remove/cancel actions, matching the Figma red action. */
  confirmVariant?: Extract<ButtonVariant, 'primary' | 'destructive' | 'success'>;
  pill?: { label: string; tone?: StatusTone };
  /** True while the confirmed action runs; prevents double submission. */
  busy?: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}

/**
 * Bottom-sheet confirmation. It reuses the Figma confirmation content pattern (pill,
 * title, copy, confirm + secondary action). Android back and backdrop taps cancel.
 */
export function ConfirmationSheet({
  visible,
  title,
  message,
  confirmLabel,
  cancelLabel = 'Cancel',
  confirmVariant = 'primary',
  pill,
  busy = false,
  onConfirm,
  onCancel,
}: ConfirmationSheetProps) {
  const insets = useSafeAreaInsets();
  const cancel = () => {
    if (!busy) onCancel();
  };

  return (
    <Modal
      visible={visible}
      transparent
      animationType="slide"
      onRequestClose={cancel}
      statusBarTranslucent
      navigationBarTranslucent
    >
      <View style={styles.root}>
        <Pressable
          style={StyleSheet.absoluteFill}
          onPress={cancel}
          accessibilityRole="button"
          accessibilityLabel={cancelLabel}
        />
        <View
          style={[styles.sheet, { paddingBottom: Math.max(insets.bottom, spacing.xxxl) }]}
          accessibilityViewIsModal
        >
          <StateMessage title={title} description={message} pill={pill} />
          <View style={styles.actions}>
            <Button
              label={confirmLabel}
              variant={confirmVariant}
              onPress={onConfirm}
              loading={busy}
            />
            <Button label={cancelLabel} variant="secondary" onPress={cancel} disabled={busy} />
          </View>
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
    gap: spacing.xxxl,
    ...elevation.sheet,
  },
  actions: { gap: spacing.lg },
});
