import type { RootStackScreenProps } from '../../navigation/types';
import { CommunitiesScreen } from '../communities/CommunitiesScreen';

/** Join, request, or leave communities after onboarding, reusing the selection list (2:18). */
export function MyCommunitiesScreen({ navigation }: RootStackScreenProps<'Communities'>) {
  return <CommunitiesScreen testID="communities-screen" mode="manage" onBack={navigation.goBack} />;
}
