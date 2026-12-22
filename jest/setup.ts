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
