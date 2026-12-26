import {
  Inter_400Regular,
  Inter_500Medium,
  Inter_600SemiBold,
  Inter_700Bold,
  useFonts,
} from '@expo-google-fonts/inter';
import { DefaultTheme, NavigationContainer, type Theme } from '@react-navigation/native';
import * as SplashScreen from 'expo-splash-screen';
import { StatusBar } from 'expo-status-bar';
import { useEffect, useMemo, type ReactNode } from 'react';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import { createAdminRepository } from './features/admin/adminRepository';
import { AdminRepositoryProvider } from './features/admin/AdminProvider';
import { AuthProvider, useAuth } from './features/auth/AuthProvider';
import { createChatRepository } from './features/chat/chatRepository';
import { ChatRepositoryProvider } from './features/chat/ChatProvider';
import { createCommunitiesRepository } from './features/communities/communitiesRepository';
import { CommunitiesRepositoryProvider } from './features/communities/CommunitiesProvider';
import { createLiveRepository } from './features/live/liveRepository';
import { LiveProvider } from './features/live/LiveProvider';
import { createOnboardingRepository } from './features/onboarding/onboardingRepository';
import { OnboardingProvider } from './features/onboarding/OnboardingProvider';
import { createLocationRepository } from './features/location/locationRepository';
import { LocationRepositoryProvider } from './features/location/LocationProvider';
import { createPushRepository } from './features/push/pushRepository';
import { PushProvider } from './features/push/PushProvider';
import { createRidesRepository } from './features/rides/ridesRepository';
import { RidesRepositoryProvider } from './features/rides/RidesProvider';
import { getSupabaseClient } from './lib/supabase';
import { linking } from './navigation/linking';
import { RootNavigator } from './navigation/RootNavigator';
import { colors } from './theme';

void SplashScreen.preventAutoHideAsync();

const navigationTheme: Theme = {
  ...DefaultTheme,
  colors: {
    ...DefaultTheme.colors,
    primary: colors.primary,
    background: colors.surface,
    card: colors.surface,
    text: colors.textPrimary,
    border: colors.border,
  },
};

/** Connects onboarding, community, ride, admin, push, location, chat and live-update data to the current Supabase user. */
function SessionScopedData({ children }: { children: ReactNode }) {
  const { state } = useAuth();
  const userId = state.status === 'signedIn' ? state.session.user.id : null;
  const signedIn = state.status === 'signedIn';
  // A session only exists when the client was created successfully, so this cannot throw here.
  const repositories = useMemo(() => {
    if (!signedIn) return null;
    const client = getSupabaseClient();
    return {
      onboarding: createOnboardingRepository(client),
      communities: createCommunitiesRepository(client),
      rides: createRidesRepository(client),
      admin: createAdminRepository(client),
      push: createPushRepository(client),
      location: createLocationRepository(client),
      chat: createChatRepository(client),
      live: createLiveRepository(client),
    };
  }, [signedIn]);

  return (
    <OnboardingProvider
      userId={repositories ? userId : null}
      repository={repositories?.onboarding ?? null}
    >
      <CommunitiesRepositoryProvider repository={repositories?.communities ?? null}>
        <RidesRepositoryProvider repository={repositories?.rides ?? null}>
          <AdminRepositoryProvider repository={repositories?.admin ?? null}>
            <PushProvider
              repository={repositories?.push ?? null}
              userId={repositories ? userId : null}
            >
              <LocationRepositoryProvider repository={repositories?.location ?? null}>
                <ChatRepositoryProvider repository={repositories?.chat ?? null}>
                  <LiveProvider
                    repository={repositories?.live ?? null}
                    userId={repositories ? userId : null}
                  >
                    {children}
                  </LiveProvider>
                </ChatRepositoryProvider>
              </LocationRepositoryProvider>
            </PushProvider>
          </AdminRepositoryProvider>
        </RidesRepositoryProvider>
      </CommunitiesRepositoryProvider>
    </OnboardingProvider>
  );
}

export default function App() {
  const [fontsLoaded, fontError] = useFonts({
    Inter_400Regular,
    Inter_500Medium,
    Inter_600SemiBold,
    Inter_700Bold,
  });
  const ready = fontsLoaded || fontError !== null;

  useEffect(() => {
    if (fontError && __DEV__) {
      // Falls back to the platform font; the UI stays usable.
      console.warn('Inter font failed to load; using the system font.', fontError);
    }
    if (ready) {
      void SplashScreen.hideAsync();
    }
  }, [ready, fontError]);

  if (!ready) {
    return null;
  }

  return (
    <SafeAreaProvider>
      <AuthProvider getClient={getSupabaseClient}>
        <SessionScopedData>
          <NavigationContainer linking={linking} theme={navigationTheme}>
            <RootNavigator />
          </NavigationContainer>
        </SessionScopedData>
      </AuthProvider>
      <StatusBar style="dark" />
    </SafeAreaProvider>
  );
}
