import { useEffect, useState, type ReactNode } from 'react';
import {
  AccessibilityInfo,
  Animated,
  Easing,
  StyleSheet,
  View,
  type StyleProp,
  type ViewStyle,
} from 'react-native';

import { spacing } from '../theme';
import { SkeletonPulseContext } from './Skeleton';

/** Loads faster than this show no placeholder at all, so they don't flicker. */
export const SKELETON_DELAY_MS = 200;
/** One half of the pulse (bright → dim or back). */
export const SKELETON_PULSE_MS = 800;
const PULSE_MIN_OPACITY = 0.45;

/** Whether the phone's reduce motion setting is on; follows changes while mounted. */
export function useReduceMotion(): boolean {
  const [reduceMotion, setReduceMotion] = useState(false);
  useEffect(() => {
    let active = true;
    AccessibilityInfo.isReduceMotionEnabled().then(
      (enabled) => active && setReduceMotion(enabled),
      // Unknown: keep the gentle pulse, which is the default.
      () => undefined,
    );
    const subscription = AccessibilityInfo.addEventListener('reduceMotionChanged', (enabled) =>
      setReduceMotion(enabled),
    );
    return () => {
      active = false;
      subscription.remove();
    };
  }, []);
  return reduceMotion;
}

export interface SkeletonAreaProps {
  /** Today's loading copy, e.g. "Loading ride…": read by screen readers, never shown. */
  label: string;
  /** The grey placeholder layout. */
  children: ReactNode;
  testID?: string;
  style?: StyleProp<ViewStyle>;
}

/**
 * The loading area for unknown content (VROAM-19). Screen readers get the label at once, as
 * one busy element, and never the grey shapes. The shapes appear after SKELETON_DELAY_MS
 * and pulse together through one native-driven animation, which stops when the area is
 * removed and stays off while reduce motion is on. Replace the area with the content, empty
 * or error state as soon as it's known; nothing here delays it.
 */
export function SkeletonArea({ label, children, testID, style }: SkeletonAreaProps) {
  const [shown, setShown] = useState(false);
  const reduceMotion = useReduceMotion();
  const [pulse] = useState(() => new Animated.Value(1));

  useEffect(() => {
    const timer = setTimeout(() => setShown(true), SKELETON_DELAY_MS);
    return () => clearTimeout(timer);
  }, []);

  useEffect(() => {
    if (!shown || reduceMotion) {
      pulse.setValue(1);
      return undefined;
    }
    const half = (toValue: number) =>
      Animated.timing(pulse, {
        toValue,
        duration: SKELETON_PULSE_MS,
        easing: Easing.inOut(Easing.ease),
        useNativeDriver: true,
      });
    const loop = Animated.loop(Animated.sequence([half(PULSE_MIN_OPACITY), half(1)]));
    loop.start();
    return () => loop.stop();
  }, [shown, reduceMotion, pulse]);

  return (
    <View
      testID={testID}
      style={[styles.area, style]}
      accessible
      accessibilityRole="progressbar"
      accessibilityLabel={label}
      accessibilityState={{ busy: true }}
      accessibilityLiveRegion="polite"
    >
      {shown ? (
        <SkeletonPulseContext.Provider value={reduceMotion ? null : pulse}>
          <View
            testID={testID ? `${testID}-shapes` : undefined}
            style={styles.shapes}
            pointerEvents="none"
            accessibilityElementsHidden
            importantForAccessibility="no-hide-descendants"
          >
            {children}
          </View>
        </SkeletonPulseContext.Provider>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  area: { alignSelf: 'stretch' },
  /** The same gap as Screen's content, so layouts space their groups like the real screen. */
  shapes: { gap: spacing.xxl },
});
