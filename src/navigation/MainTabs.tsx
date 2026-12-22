import { createBottomTabNavigator } from '@react-navigation/bottom-tabs';

import { useOpenPendingPushTap } from '../features/push/useOpenPendingPushTap';
import { HomeScreen } from '../screens/main/HomeScreen';
import { ProfileScreen } from '../screens/main/ProfileScreen';
import { RidesScreen } from '../screens/main/RidesScreen';
import { BottomTabBar } from './BottomTabBar';
import type { MainTabParamList } from './types';

const Tab = createBottomTabNavigator<MainTabParamList>();

export function MainTabs() {
  // Tapped pushes open once the signed-in app is showing (VROAM-16).
  useOpenPendingPushTap();
  return (
    <Tab.Navigator
      // Android back from Rides/Profile returns to Home before leaving the app.
      backBehavior="firstRoute"
      screenOptions={{ headerShown: false }}
      tabBar={(props) => <BottomTabBar {...props} />}
    >
      <Tab.Screen name="Home" component={HomeScreen} options={{ title: 'Home' }} />
      <Tab.Screen name="Rides" component={RidesScreen} options={{ title: 'Rides' }} />
      <Tab.Screen name="Profile" component={ProfileScreen} options={{ title: 'Profile' }} />
    </Tab.Navigator>
  );
}
