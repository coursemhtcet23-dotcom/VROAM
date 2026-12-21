import { StyleSheet, View } from 'react-native';

import { colors, radius, spacing } from '../theme';
import { AppText } from './AppText';

export interface SummaryCardProps {
  title: string;
  rows: readonly { label: string; value: string }[];
  testID?: string;
}

/** Label/value summary card from Review & post (14:21) and Posted (14:25). */
export function SummaryCard({ title, rows, testID }: SummaryCardProps) {
  return (
    <View style={styles.card} testID={testID}>
      <AppText variant="subtitleStrong" accessibilityRole="header">
        {title}
      </AppText>
      {rows.map((row) => (
        <View
          key={row.label}
          style={styles.row}
          accessible
          accessibilityLabel={`${row.label}: ${row.value}`}
        >
          <AppText variant="captionMedium" color="secondary" style={styles.label}>
            {row.label}
          </AppText>
          <AppText variant="subtitleStrong" align="right" style={styles.value}>
            {row.value}
          </AppText>
        </View>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
    backgroundColor: colors.surfaceMuted,
    borderColor: colors.border,
    borderWidth: 1,
    borderRadius: radius.lg,
    padding: 14,
    gap: 11,
  },
  row: { flexDirection: 'row', alignItems: 'flex-start', gap: spacing.xl },
  label: { width: 103 },
  value: { flex: 1 },
});
