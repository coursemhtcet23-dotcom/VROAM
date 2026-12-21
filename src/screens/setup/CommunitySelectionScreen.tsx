import type { SetupScreenProps } from '../../navigation/types';
import { CommunitiesScreen } from '../communities/CommunitiesScreen';

/** Onboarding step (Figma 2:18): join or request communities, then finish setup. */
export function CommunitySelectionScreen({ navigation }: SetupScreenProps<'CommunitySelection'>) {
  return (
    <CommunitiesScreen
      testID="community-selection-screen"
      mode="onboarding"
      onBack={navigation.goBack}
      onContinue={() => navigation.navigate('SetupComplete')}
    />
  );
}
