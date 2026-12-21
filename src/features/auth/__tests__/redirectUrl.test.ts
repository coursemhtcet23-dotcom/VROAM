import { getAppBaseUrl, getAuthRedirectUrl } from '../redirectUrl';

const mockEnv: { expoGo: boolean; hostUri: string | undefined } = {
  expoGo: false,
  hostUri: undefined,
};

// Factories run before module variables initialise, so read mockEnv lazily.
jest.mock('expo', () => ({ isRunningInExpoGo: () => mockEnv.expoGo }));
jest.mock('expo-constants', () => ({
  __esModule: true,
  default: {
    get expoConfig() {
      return { hostUri: mockEnv.hostUri };
    },
  },
}));

describe('getAuthRedirectUrl', () => {
  it('uses an exp:// URL on the dev server when running in Expo Go (tunnel)', () => {
    Object.assign(mockEnv, { expoGo: true, hostUri: 'abc-123.exp.direct' });
    expect(getAuthRedirectUrl()).toBe('exp://abc-123.exp.direct/--/auth/callback');
    expect(getAppBaseUrl()).toBe('exp://abc-123.exp.direct/--/');
  });

  it('uses an exp:// URL on the LAN address in Expo Go', () => {
    Object.assign(mockEnv, { expoGo: true, hostUri: '192.168.0.5:8081' });
    expect(getAuthRedirectUrl()).toBe('exp://192.168.0.5:8081/--/auth/callback');
  });

  it('uses the vroam:// scheme in development and production builds', () => {
    Object.assign(mockEnv, { expoGo: false, hostUri: '192.168.0.5:8081' });
    expect(getAuthRedirectUrl()).toBe('vroam://auth/callback');
  });
});
