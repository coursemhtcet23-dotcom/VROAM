// Safe-area insets are provided by the library's test double so screens render off-device.
jest.mock(
  'react-native-safe-area-context',
  () => jest.requireActual('react-native-safe-area-context/jest/mock').default,
);

// expo-linking reads the app manifest, which doesn't exist under Jest.
jest.mock('expo-linking', () => ({
  createURL: (path: string) => `vroam://${path}`,
}));

// The native date/time picker has no renderer under Jest; screens drive it through their
// own controls (e.g. the iOS sheet's Done button keeps the initial value).
jest.mock('@react-native-community/datetimepicker', () => ({
  __esModule: true,
  default: () => null,
  DateTimePickerAndroid: { open: jest.fn(), dismiss: jest.fn() },
}));

// expo-clipboard needs the native module; tests read what was copied from this mock.
jest.mock('expo-clipboard', () => ({
  setStringAsync: jest.fn().mockResolvedValue(true),
}));

// expo-notifications needs the native module; push code is tested through its own mocks of
// src/features/push/pushDevice. Android-only features stay off under the default iOS preset.
jest.mock('expo-notifications', () => ({
  AndroidImportance: { HIGH: 6 },
  DEFAULT_ACTION_IDENTIFIER: 'expo.modules.notifications.actions.DEFAULT',
  setNotificationChannelAsync: jest.fn().mockResolvedValue(null),
  getPermissionsAsync: jest.fn().mockResolvedValue({ granted: false, canAskAgain: true }),
  requestPermissionsAsync: jest.fn().mockResolvedValue({ granted: false, canAskAgain: true }),
  getExpoPushTokenAsync: jest.fn().mockRejectedValue(new Error('No push in tests')),
  setNotificationHandler: jest.fn(),
  addPushTokenListener: jest.fn(() => ({ remove: jest.fn() })),
  addNotificationReceivedListener: jest.fn(() => ({ remove: jest.fn() })),
  addNotificationResponseReceivedListener: jest.fn(() => ({ remove: jest.fn() })),
  getLastNotificationResponseAsync: jest.fn().mockResolvedValue(null),
  clearLastNotificationResponseAsync: jest.fn().mockResolvedValue(undefined),
}));

// MapLibre is native-only. The mock renders plain Views that keep the props, so tests can
// fire onRegionDidChange themselves; the camera's methods are spies on a shared object.
jest.mock('@maplibre/maplibre-react-native', () => {
  const { createElement, useImperativeHandle } =
    jest.requireActual<typeof import('react')>('react');
  const { View } = jest.requireActual<typeof import('react-native')>('react-native');
  const camera = {
    jumpTo: jest.fn(),
    easeTo: jest.fn(),
    flyTo: jest.fn(),
    fitBounds: jest.fn(),
    zoomTo: jest.fn(),
    setStop: jest.fn().mockResolvedValue(undefined),
  };
  type MockProps = Record<string, unknown> & {
    children?: import('react').ReactNode;
    ref?: unknown;
  };
  return {
    __mockCamera: camera,
    Map: ({ children, ref: _ref, ...props }: MockProps) =>
      createElement(View, { testID: 'maplibre-map', ...props }, children),
    Camera: ({ ref }: MockProps) => {
      useImperativeHandle(ref as never, () => camera);
      return null;
    },
    Marker: ({ children, id }: MockProps) =>
      createElement(View, { testID: `marker-${String(id)}` }, children),
  };
});

// expo-location: permission denied by default; tests override per case.
jest.mock('expo-location', () => ({
  PermissionStatus: { GRANTED: 'granted', DENIED: 'denied', UNDETERMINED: 'undetermined' },
  Accuracy: { Lowest: 1, Low: 2, Balanced: 3, High: 4, Highest: 5, BestForNavigation: 6 },
  requestForegroundPermissionsAsync: jest.fn().mockResolvedValue({ status: 'denied' }),
  hasServicesEnabledAsync: jest.fn().mockResolvedValue(true),
  getCurrentPositionAsync: jest.fn(),
}));
