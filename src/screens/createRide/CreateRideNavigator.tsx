import { createNativeStackNavigator } from '@react-navigation/native-stack';

import { CreateRideProvider } from '../../features/rides/RidesProvider';
import type { CreateRideStackParamList } from '../../navigation/types';
import { colors } from '../../theme';
import { AudienceStepScreen } from './AudienceStepScreen';
import { ReviewStepScreen } from './ReviewStepScreen';
import { RideDetailsStepScreen } from './RideDetailsStepScreen';

const Stack = createNativeStackNavigator<CreateRideStackParamList>();

/** The three create-ride steps sharing one draft; leaving the flow discards the draft. */
export function CreateRideNavigator() {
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
