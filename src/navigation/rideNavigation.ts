import type { NavigationProp } from '@react-navigation/native';

import type { RootStackParamList } from './types';

type RootNavigation = NavigationProp<RootStackParamList>;

/**
 * "Back to rides" / "Find another ride": returns to the community feed the user came from,
 * or Home when the ride was opened some other way (a deep link or a notification).
 */
export function backToRides(navigation: RootNavigation) {
  const routes = navigation.getState()?.routes ?? [];
  for (let i = routes.length - 1; i >= 0; i -= 1) {
    const route = routes[i];
    if (route?.name === 'CommunityRides' && route.params) {
      navigation.dispatch({ type: 'POP_TO', payload: { name: route.name, params: route.params } });
      return;
    }
  }
  navigation.navigate('Main', { screen: 'Home' });
}

/** "Back to ride details": returns to the ride's detail screen, opening it if needed. */
export function backToRideDetails(navigation: RootNavigation, rideId: string) {
  navigation.dispatch({ type: 'POP_TO', payload: { name: 'RideDetail', params: { rideId } } });
}

/** Returns to the creator's lobby for the ride, opening it if needed. */
export function backToLobby(navigation: RootNavigation, rideId: string) {
  navigation.dispatch({ type: 'POP_TO', payload: { name: 'RideLobby', params: { rideId } } });
}
