import Ionicons from '@expo/vector-icons/Ionicons';
import { StyleSheet, View } from 'react-native';

import { colors, sizes } from '../theme';

/**
 * Visual checkbox from Community selection (2:18). It is decorative: the surrounding row is
 * the touch target and carries the checkbox role and checked state.
 */
export function Checkbox({ checked }: { checked: boolean }) {
  return (
    <View
      style={[styles.box, checked ? styles.checked : styles.unchecked]}
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
    >
      {checked ? <Ionicons name="checkmark" size={13} color={colors.textOnPrimary} /> : null}
    </View>
  );
}

const styles = StyleSheet.create({
  box: {
    width: sizes.checkbox,
    height: sizes.checkbox,
    borderRadius: 4,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  checked: { backgroundColor: colors.primary, borderColor: colors.primary },
  unchecked: { backgroundColor: colors.surface, borderColor: colors.controlBorder },
});
