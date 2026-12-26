import { createNativeStackNavigator } from '@react-navigation/native-stack';

import { AppBar, Screen, StateMessage } from '../../components';
import { useOnboarding } from '../../features/onboarding/OnboardingProvider';
import { hasContactDetails } from '../../features/onboarding/onboardingStage';
import { CreateRideProvider } from '../../features/rides/RidesProvider';
import type { CreateRideStackParamList, RootStackScreenProps } from '../../navigation/types';
import { colors } from '../../theme';
import { AudienceStepScreen } from './AudienceStepScreen';
import { ReviewStepScreen } from './ReviewStepScreen';
import { RideDetailsStepScreen } from './RideDetailsStepScreen';

const Stack = createNativeStackNavigator<CreateRideStackParamList>();

/**
 * The three create-ride steps sharing one draft; leaving the flow discards the draft. An
 * account set up before VROAM-25 without a phone number or UPI ID is asked for them first,
 * whichever button opened this; the database refuses the post without them anyway.
 */
export function CreateRideNavigator({ navigation }: RootStackScreenProps<'CreateRide'>) {
  const { state } = useOnboarding();
  if (state.status === 'ready' && !hasContactDetails(state.snapshot)) {
    return (
      <Screen
        testID="create-ride-contact-needed"
        header={<AppBar title="Create ride" onBack={navigation.goBack} />}
      >
        <StateMessage
          title="Add your phone number and UPI ID first"
          description="They’re required to post a ride, so riders can coordinate with you and pay you. Your rides, payments and chats keep working without them."
          action={{
            label: 'Add phone number and UPI ID',
            onPress: () => navigation.navigate('ContactDetails', { reason: 'ride' }),
          }}
        />
      </Screen>
    );
  }
  return (
    <CreateRideProvider>
      <Stack.Navigator
        screenOptions={{ headerShown: false, contentStyle: { backgroundColor: colors.surface } }}
      >
        <Stack.Screen name="Audience" component={AudienceStepScreen} />
        <Stack.Screen name="Details" component={RideDetailsStepScreen} />
        <Stack.Screen name="Review" component={ReviewStepScreen} />
      </Stack.Navigator>
    </CreateRideProvider>
  );
}
