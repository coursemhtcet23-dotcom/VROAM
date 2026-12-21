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
