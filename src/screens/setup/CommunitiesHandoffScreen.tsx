import { AppBar, Button, Screen, StateMessage } from '../../components';
import type { SetupScreenProps } from '../../navigation/types';

/**
 * Hand-off point for community selection (Figma 2:18), which Task 03 implements.
 * No sample communities are shown.
 */
export function CommunitiesHandoffScreen({ navigation }: SetupScreenProps<'CommunitiesHandoff'>) {
  return (
    <Screen
      testID="communities-handoff-screen"
      header={
        <AppBar
          title="Join communities"
          subtitle="Choose communities to join or apply to"
          onBack={navigation.goBack}
        />
      }
      footer={<Button label="Continue" onPress={() => navigation.navigate('SetupComplete')} />}
    >
      <StateMessage
        pill={{ label: 'Next update', tone: 'brand' }}
        title="Communities are coming soon"
        description="Joining NMIMS and other communities will be available in an upcoming update. You can finish setting up now."
      />
    </Screen>
  );
}
