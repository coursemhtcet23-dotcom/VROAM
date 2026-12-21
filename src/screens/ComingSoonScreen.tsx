import { AppBar, Screen, StateMessage } from '../components';
import type { ComingSoonFeature, RootStackScreenProps } from '../navigation/types';

export const comingSoonTitles: Record<ComingSoonFeature, string> = {
  createRide: 'Create ride',
  myRides: 'My rides',
  paymentHistory: 'Payment history',
  savedPlaces: 'Saved places',
  myCommunities: 'My communities',
  settings: 'Settings',
};

/** Placeholder destination for features scheduled in later tasks. Shows no sample data. */
export function ComingSoonScreen({ navigation, route }: RootStackScreenProps<'ComingSoon'>) {
  const title = comingSoonTitles[route.params.feature];

  return (
    <Screen
      testID="coming-soon-screen"
      header={<AppBar title={title} onBack={navigation.goBack} />}
    >
      <StateMessage
        pill={{ label: 'Coming soon', tone: 'brand' }}
        title={title}
        description="This part of VROAM isn’t available yet. It will arrive in an upcoming update."
      />
    </Screen>
  );
}
