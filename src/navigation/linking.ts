import type { LinkingOptions } from '@react-navigation/native';
import * as Linking from 'expo-linking';

import { APP_SCHEME, linkingConfig } from './linkingConfig';
import type { RootStackParamList } from './types';

export const linking: LinkingOptions<RootStackParamList> = {
  // createURL covers Expo Go (exp://…/--/) and development builds.
  prefixes: [Linking.createURL('/'), `${APP_SCHEME}://`],
  config: linkingConfig,
};
