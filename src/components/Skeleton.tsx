import { createContext, useContext } from 'react';
import {
  Animated,
  StyleSheet,
  useWindowDimensions,
  View,
  type DimensionValue,
  type StyleProp,
  type ViewStyle,
} from 'react-native';

import { colors, radius as radii, typography, type TypographyVariant } from '../theme';

/**
 * The opacity a SkeletonArea pulses (VROAM-19). One value per area, so every block on a
 * screen pulses together; null when the pulse is off (reduce motion).
 */
export const SkeletonPulseContext = createContext<Animated.Value | null>(null);

/** Share of a text line's font size that the grey bar fills, so lines read as text. */
const LINE_BAR_RATIO = 0.75;

export type SkeletonProps =
  | {
      /** A text line: as tall as the text style's line, so placeholders don't jump. */
      shape: 'line';
      variant?: TypographyVariant;
      width?: DimensionValue;
      style?: StyleProp<ViewStyle>;
    }
  | {
      shape: 'box';
      /** Omit to let the parent's layout size it (e.g. a stretched accent bar). */
      height?: number;
      width?: DimensionValue;
      radius?: number;
      style?: StyleProp<ViewStyle>;
    }
  | { shape: 'circle'; size: number; style?: StyleProp<ViewStyle> };

/**
 * One grey placeholder block. Never tappable, focusable or read by screen readers; the
 * SkeletonArea around it carries the loading label.
 */
export function Skeleton(props: SkeletonProps) {
  const pulse = useContext(SkeletonPulseContext);
  const { fontScale } = useWindowDimensions();
  const opacity = pulse ?? 1;

  if (props.shape === 'line') {
    const type = typography[props.variant ?? 'body'];
    // Text grows with the phone's font size, so its placeholder line does too.
    const lineHeight = type.lineHeight * fontScale;
    return (
      <View
        style={[styles.line, { height: lineHeight, width: props.width ?? '100%' }, props.style]}
        pointerEvents="none"
        accessibilityElementsHidden
        importantForAccessibility="no-hide-descendants"
      >
        <Animated.View
          style={[
            styles.block,
            styles.lineBar,
            { height: Math.round(type.fontSize * LINE_BAR_RATIO * fontScale), opacity },
          ]}
        />
      </View>
    );
  }

  const shapeStyle: ViewStyle =
    props.shape === 'circle'
      ? { width: props.size, height: props.size, borderRadius: radii.pill }
      : {
          width: props.width ?? '100%',
          height: props.height,
          borderRadius: props.radius ?? radii.sm,
        };
  return (
    <Animated.View
      style={[styles.block, shapeStyle, { opacity }, props.style]}
      pointerEvents="none"
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
    />
  );
}

const styles = StyleSheet.create({
  block: { backgroundColor: colors.border },
  line: { justifyContent: 'center' },
  lineBar: { width: '100%', borderRadius: radii.sm / 2 },
});
