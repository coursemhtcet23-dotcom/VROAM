import type { LinkingOptions } from '@react-navigation/native';

import { getAppBaseUrl } from '../features/auth/redirectUrl';
import { APP_SCHEME, linkingConfig } from './linkingConfig';
import type { RootStackParamList } from './types';

export const linking: LinkingOptions<RootStackParamList> = {
  // Expo Go (exp://…/--/) and builds (vroam://).
  prefixes: [getAppBaseUrl(), `${APP_SCHEME}://`],
  config: linkingConfig,
};
