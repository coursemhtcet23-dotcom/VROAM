import { useMemo } from 'react';
import { PixelRatio, StyleSheet, View } from 'react-native';

import { qrMatrix } from '../../features/rides/qrMatrix';
import { colors } from '../../theme';

/** Light modules around the symbol, as the QR standard asks, so scanners find its edges. */
const QUIET_ZONE = 4;

/**
 * Draws a QR code with plain views: black runs on a white square, whatever the app's theme,
 * because scanners need dark modules on a light background. Each module is a whole number of
 * device pixels, so no seams appear between rows. The text is never logged.
 */
export function QrCodeView({
  value,
  size,
  accessibilityLabel,
  testID,
}: {
  value: string;
  /** Wanted width in points; the drawn code may be a little smaller to keep modules whole. */
  size: number;
  accessibilityLabel: string;
  testID?: string;
}) {
  const matrix = useMemo(() => qrMatrix(value), [value]);
  const modules = matrix.size + QUIET_ZONE * 2;
  const pixelsPerModule = Math.max(
    1,
    Math.floor(PixelRatio.getPixelSizeForLayoutSize(size) / modules),
  );
  const cell = pixelsPerModule / PixelRatio.get();
  const side = cell * modules;
  return (
    <View
      accessible
      accessibilityRole="image"
      accessibilityLabel={accessibilityLabel}
      testID={testID}
      style={[styles.square, { width: side, height: side }]}
    >
      {matrix.runs.map((run) => (
        <View
          key={`${run.row}-${run.col}`}
          style={[
            styles.dark,
            {
              left: (run.col + QUIET_ZONE) * cell,
              top: (run.row + QUIET_ZONE) * cell,
              width: run.length * cell,
              height: cell,
            },
          ]}
        />
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  square: { backgroundColor: colors.qrLight, alignSelf: 'center' },
  dark: { position: 'absolute', backgroundColor: colors.qrDark },
});
