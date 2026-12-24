import * as Clipboard from 'expo-clipboard';

import { copyLocation, formatCoordinates } from '../cabCopy';

const setString = jest.mocked(Clipboard.setStringAsync);

describe('formatCoordinates', () => {
  it('writes "lat, lng" with six decimals, the format Uber accepts when pasted', () => {
    expect(formatCoordinates({ lat: 19.018139, lng: 72.844519 })).toBe('19.018139, 72.844519');
    expect(formatCoordinates({ lat: 19.2, lng: 72.85 })).toBe('19.200000, 72.850000');
    expect(formatCoordinates({ lat: 19.0181394999, lng: 72.8445186 })).toBe('19.018139, 72.844519');
  });
});

describe('copyLocation', () => {
  beforeEach(() => setString.mockClear());

  it('marks an exact location sensitive on Android', async () => {
    expect(await copyLocation('19.018139, 72.844519', true)).toBe(true);
    expect(setString).toHaveBeenCalledWith('19.018139, 72.844519', {
      android: { isSensitive: true },
    });
  });

  it('copies a place name as it is', async () => {
    expect(await copyLocation('Matunga East', false)).toBe(true);
    expect(setString).toHaveBeenCalledWith('Matunga East', undefined);
  });

  it('reports a failed copy instead of claiming it worked', async () => {
    setString.mockRejectedValueOnce(new Error('denied'));
    expect(await copyLocation('19.018139, 72.844519', true)).toBe(false);
    setString.mockResolvedValueOnce(false);
    expect(await copyLocation('Matunga East', false)).toBe(false);
  });
});
