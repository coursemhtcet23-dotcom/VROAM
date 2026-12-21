import { StyleSheet, View } from 'react-native';

import { colors } from '../theme';

export function Divider() {
  return <View style={styles.divider} accessibilityElementsHidden importantForAccessibility="no" />;
}

const styles = StyleSheet.create({
  divider: { height: 1, backgroundColor: colors.border, alignSelf: 'stretch' },
});
