import { StyleSheet, View } from 'react-native';

import { colors, radius, sizes } from '../theme';
import { AppText } from './AppText';

/** Tones observed in Figma: brand (pending/info), success (posted), danger (failed/declined). */
export type StatusTone = 'brand' | 'success' | 'danger';

const tones: Record<StatusTone, { background: string; text: string }> = {
  brand: { background: colors.primarySoft, text: colors.primary },
  success: { background: colors.successSoft, text: colors.success },
  danger: { background: colors.dangerSoft, text: colors.danger },
};

export interface StatusPillProps {
  label: string;
  tone?: StatusTone;
}

export function StatusPill({ label, tone = 'brand' }: StatusPillProps) {
  const palette = tones[tone];
  return (
    <View
      style={[styles.pill, { backgroundColor: palette.background }]}
      accessible
      accessibilityLabel={`Status: ${label}`}
    >
      <AppText
        variant="microStrong"
        style={{ color: palette.text }}
        maxFontSizeMultiplier={sizes.maxControlFontScale}
      >
        {label}
      </AppText>
    </View>
  );
}

const styles = StyleSheet.create({
  pill: {
    alignSelf: 'flex-start',
    borderRadius: radius.sm,
    paddingVertical: 5,
    paddingHorizontal: 10,
  },
});
