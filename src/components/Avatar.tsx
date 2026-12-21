import Ionicons from '@expo/vector-icons/Ionicons';
import { Image, StyleSheet, View, type ImageSourcePropType } from 'react-native';

import { colors } from '../theme';
import { AppText } from './AppText';

export interface AvatarProps {
  size: number;
  /** Remote or bundled image. When absent, initials or a generic person icon are shown. */
  source?: ImageSourcePropType;
  name?: string;
}

const initialsOf = (name: string): string =>
  name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part[0]?.toUpperCase() ?? '')
    .join('');

/** Decorative circular avatar; the adjacent name text carries the accessible label. */
export function Avatar({ size, source, name }: AvatarProps) {
  const frame = { width: size, height: size, borderRadius: size / 2 };
  if (source) {
    return <Image source={source} style={frame} accessibilityIgnoresInvertColors />;
  }
  const initials = name ? initialsOf(name) : '';
  return (
    <View
      style={[styles.placeholder, frame]}
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
    >
      {initials ? (
        <AppText variant="label" color="brand" style={{ fontSize: Math.round(size * 0.36) }}>
          {initials}
        </AppText>
      ) : (
        <Ionicons name="person" size={Math.round(size * 0.5)} color={colors.primary} />
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  placeholder: {
    backgroundColor: colors.primarySoft,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
