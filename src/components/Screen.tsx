import type { ReactNode } from 'react';
import {
  KeyboardAvoidingView,
  Platform,
  ScrollView,
  StyleSheet,
  View,
  type ViewStyle,
} from 'react-native';
import { useSafeAreaInsets, type Edge } from 'react-native-safe-area-context';

import { colors, spacing } from '../theme';

export interface ScreenProps {
  children: ReactNode;
  /** Pinned below scrollable content (e.g. primary actions); stays above the keyboard. */
  footer?: ReactNode;
  /** Rendered above the scroll area, outside it (e.g. an app bar). */
  header?: ReactNode;
  /** Defaults to true so long content and small screens remain reachable. */
  scroll?: boolean;
  /**
   * Safe-area edges this screen pads itself. Tab screens omit `bottom` because the tab bar
   * already applies the bottom inset.
   */
  edges?: readonly Edge[];
  contentStyle?: ViewStyle;
  testID?: string;
}

/**
 * Standard screen container: safe-area padding, the 22pt Figma gutter, keyboard avoidance,
 * and scrolling with taps passed through while the keyboard is open.
 */
export function Screen({
  children,
  footer,
  header,
  scroll = true,
  edges = ['top', 'bottom'],
  contentStyle,
  testID,
}: ScreenProps) {
  const insets = useSafeAreaInsets();
  const padTop = edges.includes('top') ? insets.top : 0;
  const padBottom = edges.includes('bottom') ? insets.bottom : 0;

  const content = scroll ? (
    <ScrollView
      style={styles.flex}
      contentContainerStyle={[styles.content, contentStyle]}
      keyboardShouldPersistTaps="handled"
      keyboardDismissMode="interactive"
      showsVerticalScrollIndicator={false}
    >
      {children}
    </ScrollView>
  ) : (
    <View style={[styles.flex, styles.content, contentStyle]}>{children}</View>
  );

  return (
    <View
      style={[styles.root, { paddingTop: padTop, paddingBottom: footer ? 0 : padBottom }]}
      testID={testID}
    >
      <KeyboardAvoidingView
        style={styles.flex}
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
      >
        {header}
        {content}
        {footer ? (
          <View style={[styles.footer, { paddingBottom: Math.max(padBottom, spacing.xxxl) }]}>
            {footer}
          </View>
        ) : null}
      </KeyboardAvoidingView>
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: colors.surface },
  flex: { flex: 1 },
  content: {
    flexGrow: 1,
    paddingHorizontal: spacing.gutter,
    paddingTop: spacing.xl,
    paddingBottom: spacing.xxxl,
    gap: spacing.xxl,
  },
  footer: {
    paddingHorizontal: spacing.gutter,
    paddingTop: spacing.lg,
    gap: spacing.lg,
  },
});
