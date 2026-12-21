// Safe-area insets are provided by the library's test double so screens render off-device.
jest.mock(
  'react-native-safe-area-context',
  () => jest.requireActual('react-native-safe-area-context/jest/mock').default,
);
