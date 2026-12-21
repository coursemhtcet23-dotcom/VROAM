import Ionicons from '@expo/vector-icons/Ionicons';
import type { BottomTabBarProps } from '@react-navigation/bottom-tabs';
import { Pressable, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { AppText, type IconName } from '../components';
import { colors, sizes, spacing } from '../theme';
import type { MainTabParamList } from './types';

const tabIcons: Record<keyof MainTabParamList, { active: IconName; inactive: IconName }> = {
  Home: { active: 'home', inactive: 'home-outline' },
  Rides: { active: 'car', inactive: 'car-outline' },
  Profile: { active: 'person', inactive: 'person-outline' },
};

const isMainTab = (name: string): name is keyof MainTabParamList => name in tabIcons;

/** Bottom navigation from the Home (2:26) and Profile (2:82) frames, safe-area aware. */
export function BottomTabBar({ state, descriptors, navigation }: BottomTabBarProps) {
  const insets = useSafeAreaInsets();

  return (
    <View
      style={[styles.bar, { paddingBottom: Math.max(insets.bottom, spacing.xl) }]}
      accessibilityRole="tablist"
    >
      {state.routes.map((route, index) => {
        const focused = state.index === index;
        const options = descriptors[route.key]?.options;
        const label = options?.title ?? route.name;
        const icons = isMainTab(route.name) ? tabIcons[route.name] : null;
        const tint = focused ? colors.primary : colors.textSecondary;

        const onPress = () => {
          const event = navigation.emit({
            type: 'tabPress',
            target: route.key,
            canPreventDefault: true,
          });
          if (!focused && !event.defaultPrevented) {
            navigation.navigate(route.name, route.params);
          }
        };

        return (
          <Pressable
            key={route.key}
            accessibilityRole="tab"
            accessibilityState={{ selected: focused }}
            accessibilityLabel={label}
            onPress={onPress}
            onLongPress={() => navigation.emit({ type: 'tabLongPress', target: route.key })}
            style={styles.tab}
            testID={`tab-${route.name}`}
          >
            {icons ? (
              <Ionicons
                name={focused ? icons.active : icons.inactive}
                size={sizes.tabIcon}
                color={tint}
              />
            ) : null}
            <AppText
              variant={focused ? 'tabActive' : 'tab'}
              style={{ color: tint }}
              align="center"
              numberOfLines={1}
              maxFontSizeMultiplier={sizes.maxControlFontScale}
            >
              {label}
            </AppText>
          </Pressable>
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  bar: {
    flexDirection: 'row',
    gap: spacing.xxs,
    paddingHorizontal: spacing.gutter,
    paddingTop: spacing.lg,
    backgroundColor: colors.surface,
  },
  tab: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 5,
    minHeight: sizes.minTouchTarget,
  },
});
