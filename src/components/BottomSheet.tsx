import type { ReactNode } from 'react';
import { Modal, Pressable, ScrollView, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { colors, elevation, radius, spacing } from '../theme';
import { AppText } from './AppText';

export interface BottomSheetProps {
  visible: boolean;
  title: string;
  /** Android back and backdrop taps call this (unless `busy`). */
  onClose: () => void;
  closeLabel?: string;
  busy?: boolean;
  children: ReactNode;
  testID?: string;
}

/**
 * A bottom sheet with a title and any content, styled like ConfirmationSheet. Long content
 * scrolls within the sheet, which never covers more than most of the screen.
 */
export function BottomSheet({
  visible,
  title,
  onClose,
  closeLabel = 'Close',
  busy = false,
  children,
  testID,
}: BottomSheetProps) {
  const insets = useSafeAreaInsets();
  const close = () => {
    if (!busy) onClose();
  };
  return (
    <Modal
      visible={visible}
      transparent
      animationType="slide"
      onRequestClose={close}
      statusBarTranslucent
      navigationBarTranslucent
    >
      <View style={styles.root}>
        <Pressable
          style={StyleSheet.absoluteFill}
          onPress={close}
          accessibilityRole="button"
          accessibilityLabel={closeLabel}
        />
        <View
          style={[styles.sheet, { paddingBottom: Math.max(insets.bottom, spacing.xxxl) }]}
          accessibilityViewIsModal
          testID={testID}
        >
          <AppText variant="appBarTitle" accessibilityRole="header">
            {title}
          </AppText>
          <ScrollView
            style={styles.scroll}
            contentContainerStyle={styles.content}
            keyboardShouldPersistTaps="handled"
          >
            {children}
          </ScrollView>
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, justifyContent: 'flex-end', backgroundColor: colors.overlay },
  sheet: {
    maxHeight: '85%',
    backgroundColor: colors.surface,
    borderTopLeftRadius: radius.sheet,
    borderTopRightRadius: radius.sheet,
    paddingHorizontal: spacing.gutter,
    paddingTop: spacing.xxxl,
    gap: spacing.xl,
    ...elevation.sheet,
  },
  scroll: { flexGrow: 0 },
  content: { gap: spacing.xl },
});
