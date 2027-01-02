import type { NavigationProp } from '@react-navigation/native';

import type { NotificationTarget } from '../features/rides/notifications';
import type { RootStackParamList } from './types';

/**
 * Opens the screen a notification is about, from the inbox or a tapped push. The screen
 * reloads the ride and applies its normal access checks, so a ride the user can no longer
 * see shows its "not available" state.
 */
export function openNotificationTarget(
  navigation: NavigationProp<RootStackParamList>,
  target: NotificationTarget,
): void {
  if (target.screen === 'Communities') {
    navigation.navigate('Communities');
    return;
  }
  const params = { rideId: target.rideId };
  switch (target.screen) {
    case 'RideRequests':
      navigation.navigate('RideRequests', params);
      return;
    case 'JoinRequest':
      navigation.navigate('JoinRequest', params);
      return;
    case 'RideLobby':
      navigation.navigate('RideLobby', params);
      return;
    case 'FareSplit':
      navigation.navigate('FareSplit', params);
      return;
    case 'RidePayment':
      navigation.navigate('RidePayment', params);
      return;
    case 'Settlement':
      navigation.navigate('Settlement', params);
      return;
    case 'MeterRide':
      navigation.navigate('MeterRide', params);
      return;
    case 'RideDetail':
      navigation.navigate('RideDetail', params);
      return;
  }
}
