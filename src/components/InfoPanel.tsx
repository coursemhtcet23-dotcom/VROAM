import { StyleSheet, View } from 'react-native';

import { colors, radius, spacing } from '../theme';
import { AppText } from './AppText';

export type InfoPanelTone = 'brand' | 'danger' | 'success';

const tones: Record<InfoPanelTone, { background: string; title: 'brand' | 'danger' | 'success' }> =
  {
    brand: { background: colors.primarySoft, title: 'brand' },
    danger: { background: colors.dangerSoft, title: 'danger' },
    /** "All set" panel from Payment completed (2:74). */
    success: { background: colors.successSoft, title: 'success' },
  };

export interface InfoPanelProps {
  title: string;
  message: string;
  tone?: InfoPanelTone;
  /** Announce changes (e.g. a new error) to screen readers. */
  live?: boolean;
  testID?: string;
}

/** Tinted callout from the state frames (e.g. "Account access", Figma 14:13). */
export function InfoPanel({
  title,
  message,
  tone = 'brand',
  live = false,
  testID,
}: InfoPanelProps) {
  const palette = tones[tone];
  return (
    <View
      style={[styles.panel, { backgroundColor: palette.background }]}
      accessible
      accessibilityLabel={`${title}. ${message}`}
      accessibilityLiveRegion={live ? 'polite' : 'none'}
      testID={testID}
    >
      <AppText variant="subtitleStrong" color={palette.title}>
        {title}
      </AppText>
      <AppText variant="subtitle">{message}</AppText>
    </View>
  );
}

const styles = StyleSheet.create({
  panel: {
    borderRadius: radius.md,
    paddingVertical: spacing.xl,
    paddingHorizontal: 14,
    gap: 5,
  },
});
