import * as MapLibre from '@maplibre/maplibre-react-native';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import * as Location from 'expo-location';

import { fakeLocationRepository, POPULAR, searchPlace } from '../../../../jest/locationFixtures';
import { LocationRepositoryProvider } from '../../../features/location/LocationProvider';
import type { LocationRepository } from '../../../features/location/locationRepository';
import { registerPicker } from '../../../features/location/pickLocation';
import type { PickedLocation } from '../../../features/location/places';
import { SEARCH_DEBOUNCE_MS } from '../../../features/location/useLocationSearch';
import type { RootStackScreenProps } from '../../../navigation/types';
import { ALL_FAILED, CHECK_PIN_SEARCH, LocationPickerScreen } from '../LocationPickerScreen';

const camera = (MapLibre as unknown as { __mockCamera: { flyTo: jest.Mock } }).__mockCamera;
const locationMock = Location as jest.Mocked<typeof Location>;

async function renderPicker(
  repository: LocationRepository = fakeLocationRepository(),
  initial: PickedLocation | null = null,
  extra: Partial<RootStackScreenProps<'LocationPicker'>['route']['params']> = {},
) {
  const onPicked = jest.fn();
  const requestId = registerPicker(onPicked);
  const navigation = { goBack: jest.fn() };
  const props = {
    navigation,
    route: {
      key: 'k',
      name: 'LocationPicker',
      params: { requestId, title: 'From', initial, near: null, ...extra },
    },
  } as unknown as RootStackScreenProps<'LocationPicker'>;
  const view = await render(
    <LocationRepositoryProvider repository={repository}>
      <LocationPickerScreen {...props} />
    </LocationRepositoryProvider>,
  );
  return { ...view, onPicked, navigation, repository };
}

/** Simulates the user (or the app) finishing a map move. */
const moveMap = async (lat: number, lng: number, userInteraction = true) => {
  await act(async () => {
    const map = screen.getByTestId('location-map', { includeHiddenElements: true });
    (map.props as { onRegionDidChange: (e: unknown) => void }).onRegionDidChange({
      nativeEvent: {
        center: [lng, lat],
        zoom: 16,
        bearing: 0,
        pitch: 0,
        bounds: [0, 0, 0, 0],
        animated: false,
        userInteraction,
      },
    });
  });
};

describe('LocationPickerScreen', () => {
  beforeEach(() => {
    camera.flyTo.mockClear();
    locationMock.requestForegroundPermissionsAsync.mockResolvedValue({ status: 'denied' } as never);
  });

  it('can’t confirm until a place is chosen', async () => {
    const { onPicked } = await renderPicker();
    expect(screen.getByTestId('confirm-location')).toBeDisabled();
    expect(onPicked).not.toHaveBeenCalled();
  });

  it('confirms a popular place with its name and pin, without calling the address search', async () => {
    const { onPicked, navigation, repository } = await renderPicker();
    await act(async () => {
      fireEvent(screen.getByTestId('location-search'), 'focus');
    });
    await waitFor(() => expect(screen.getByText('VJTI Campus')).toBeOnTheScreen());
    await act(async () => {
      fireEvent.press(screen.getByTestId('suggestion-popular:VJTI Campus'));
    });
    expect(camera.flyTo).toHaveBeenCalledWith(
      expect.objectContaining({ center: [72.856978, 19.022978] }),
    );
    expect(screen.getByTestId('place-name').props.value).toBe('VJTI Campus');
    await act(async () => {
      fireEvent.press(screen.getByTestId('confirm-location'));
    });
    expect(onPicked).toHaveBeenCalledWith({ name: 'VJTI Campus', point: POPULAR[0]?.point });
    expect(navigation.goBack).toHaveBeenCalled();
    expect(repository.search).not.toHaveBeenCalled();
    expect(repository.reverse).not.toHaveBeenCalled();
  });

  it('confirms a search result', async () => {
    jest.useFakeTimers();
    try {
      const station = searchPlace('Bandra Station', 19.0544, 72.8406);
      const repository = fakeLocationRepository({
        search: jest.fn(async () => ({ ok: true as const, data: [station] })),
      });
      const { onPicked } = await renderPicker(repository);
      await act(async () => {
        fireEvent.changeText(screen.getByTestId('location-search'), 'Bandra');
      });
      await act(async () => {
        jest.advanceTimersByTime(SEARCH_DEBOUNCE_MS);
      });
      await act(async () => {
        fireEvent.press(screen.getByTestId('suggestion-search:Bandra Station'));
      });
      await act(async () => {
        fireEvent.press(screen.getByTestId('confirm-location'));
      });
      expect(onPicked).toHaveBeenCalledWith({ name: 'Bandra Station', point: station.point });
    } finally {
      jest.useRealTimers();
    }
  });

  it('moves the pin with the map, looks up the address once it stops, and keeps the user’s name', async () => {
    const repository = fakeLocationRepository({
      reverse: jest.fn(async () => ({
        ok: true as const,
        data: { name: 'Lakhamsi Nappu Road', address: 'Lakhamsi Nappu Road, Matunga East' },
      })),
    });
    const { onPicked } = await renderPicker(repository);
    await moveMap(19.0181394, 72.8445191);
    expect(repository.reverse).toHaveBeenCalledWith({ lat: 19.018139, lng: 72.844519 });
    await waitFor(() =>
      expect(screen.getByTestId('pin-address')).toHaveTextContent(
        'Lakhamsi Nappu Road, Matunga East',
      ),
    );
    expect(screen.getByTestId('place-name').props.value).toBe('Lakhamsi Nappu Road');

    await act(async () => {
      fireEvent.changeText(screen.getByTestId('place-name'), 'Matunga East gate');
    });
    await moveMap(19.0182, 72.8446);
    await waitFor(() => expect(repository.reverse).toHaveBeenCalledTimes(2));
    expect(screen.getByTestId('place-name').props.value).toBe('Matunga East gate');

    await act(async () => {
      fireEvent.press(screen.getByTestId('confirm-location'));
    });
    expect(onPicked).toHaveBeenCalledWith({
      name: 'Matunga East gate',
      point: { lat: 19.0182, lng: 72.8446 },
    });
  });

  it('ignores camera moves the app made itself', async () => {
    const { repository } = await renderPicker();
    await moveMap(19.1, 72.9, false);
    expect(repository.reverse).not.toHaveBeenCalled();
    expect(screen.getByTestId('confirm-location')).toBeDisabled();
  });

  it('falls back to a typed name when the address lookup fails or finds nothing', async () => {
    const repository = fakeLocationRepository({
      reverse: jest.fn(async () => ({
        ok: false as const,
        error: { kind: 'dailyLimit' as const, message: 'Address search is paused for today.' },
      })),
    });
    const { onPicked } = await renderPicker(repository);
    await moveMap(19.2, 72.85);
    await waitFor(() =>
      expect(screen.getByTestId('pin-address')).toHaveTextContent(/paused for today/),
    );
    await act(async () => {
      fireEvent.press(screen.getByTestId('confirm-location'));
    });
    expect(screen.getByText('Enter a name for this place.')).toBeOnTheScreen();
    expect(onPicked).not.toHaveBeenCalled();
    await act(async () => {
      fireEvent.changeText(screen.getByTestId('place-name'), 'Dattapada corner');
    });
    await act(async () => {
      fireEvent.press(screen.getByTestId('confirm-location'));
    });
    expect(onPicked).toHaveBeenCalledWith({
      name: 'Dattapada corner',
      point: { lat: 19.2, lng: 72.85 },
    });
  });

  it('asks for location permission only when tapped, and still works when it’s denied', async () => {
    const { onPicked } = await renderPicker();
    expect(locationMock.requestForegroundPermissionsAsync).not.toHaveBeenCalled();
    await act(async () => {
      fireEvent.press(screen.getByTestId('use-current-location'));
    });
    expect(locationMock.requestForegroundPermissionsAsync).toHaveBeenCalledTimes(1);
    expect(screen.getByText(/Location permission is off/)).toBeOnTheScreen();
    expect(onPicked).not.toHaveBeenCalled();
    expect(screen.getByTestId('location-search')).toBeOnTheScreen();
  });

  it('uses the current location once permission is granted', async () => {
    locationMock.requestForegroundPermissionsAsync.mockResolvedValue({
      status: 'granted',
    } as never);
    locationMock.getCurrentPositionAsync.mockResolvedValue({
      coords: { latitude: 19.11967412, longitude: 72.84635088 },
    } as never);
    const repository = fakeLocationRepository({
      reverse: jest.fn(async () => ({
        ok: true as const,
        data: { name: 'Andheri West', address: null },
      })),
    });
    const { onPicked } = await renderPicker(repository);
    await act(async () => {
      fireEvent.press(screen.getByTestId('use-current-location'));
    });
    expect(camera.flyTo).toHaveBeenCalledWith(
      expect.objectContaining({ center: [72.846351, 19.119674] }),
    );
    await waitFor(() => expect(screen.getByTestId('place-name').props.value).toBe('Andheri West'));
    await act(async () => {
      fireEvent.press(screen.getByTestId('confirm-location'));
    });
    expect(onPicked).toHaveBeenCalledWith({
      name: 'Andheri West',
      point: { lat: 19.119674, lng: 72.846351 },
    });
  });

  it('starts from an earlier choice, and hands back nothing when the user leaves', async () => {
    const initial = { name: 'VJTI Campus', point: { lat: 19.022978, lng: 72.856978 } };
    const { onPicked, unmount } = await renderPicker(fakeLocationRepository(), initial);
    expect(screen.getByTestId('confirm-location')).not.toBeDisabled();
    expect(screen.getByTestId('place-name').props.value).toBe('VJTI Campus');
    await act(async () => unmount());
    expect(onPicked).toHaveBeenCalledWith(null);
  });

  it('hides the map from screen readers and shows the required credits', async () => {
    await renderPicker();
    expect(screen.queryByTestId('location-map')).toBeNull();
    expect(screen.getByTestId('location-map', { includeHiddenElements: true })).toBeTruthy();
    expect(screen.getByText('Powered by Geoapify')).toBeOnTheScreen();
    expect(screen.getByText(/© OpenStreetMap contributors/)).toBeOnTheScreen();
  });
  describe('exact places (VROAM-23)', () => {
    it('never enables Use this place for typed text alone', async () => {
      const { onPicked } = await renderPicker();
      await act(async () => {
        fireEvent.changeText(screen.getByTestId('location-search'), 'Borivali West');
      });
      await act(async () => {
        fireEvent(screen.getByTestId('location-search'), 'blur');
        fireEvent.changeText(screen.getByTestId('location-search'), '');
      });
      await act(async () => {
        fireEvent.changeText(screen.getByTestId('place-name'), 'Borivali West');
      });
      expect(screen.getByTestId('confirm-location')).toBeDisabled();
      await act(async () => {
        fireEvent.press(screen.getByTestId('confirm-location'));
      });
      expect(onPicked).not.toHaveBeenCalled();
    });

    it('asks to check the pin after a search result, not after a popular place, and stops once the user moves it', async () => {
      jest.useFakeTimers();
      try {
        const station = searchPlace('Bandra Station', 19.0544, 72.8406);
        const repository = fakeLocationRepository({
          search: jest.fn(async () => ({ ok: true as const, data: [station] })),
        });
        await renderPicker(repository);
        await act(async () => {
          fireEvent(screen.getByTestId('location-search'), 'focus');
        });
        await act(async () => {
          fireEvent.press(screen.getByTestId('suggestion-popular:VJTI Campus'));
        });
        expect(screen.queryByTestId('check-pin')).toBeNull();
        await act(async () => {
          fireEvent.changeText(screen.getByTestId('location-search'), 'Bandra');
        });
        await act(async () => {
          jest.advanceTimersByTime(SEARCH_DEBOUNCE_MS);
        });
        await act(async () => {
          fireEvent.press(screen.getByTestId('suggestion-search:Bandra Station'));
        });
        expect(screen.getByTestId('check-pin')).toHaveTextContent(CHECK_PIN_SEARCH);
        await moveMap(19.0545, 72.8407);
        expect(screen.queryByTestId('check-pin')).toBeNull();
        // Adjusting the pin keeps the chosen name.
        expect(screen.getByTestId('place-name').props.value).toBe('Bandra Station');
      } finally {
        jest.useRealTimers();
      }
    });

    it('asks to check the pin after using the current location, with its accuracy', async () => {
      locationMock.requestForegroundPermissionsAsync.mockResolvedValue({
        status: 'granted',
      } as never);
      locationMock.getCurrentPositionAsync.mockResolvedValue({
        coords: { latitude: 19.1196, longitude: 72.8463, accuracy: 24.6 },
      } as never);
      await renderPicker();
      await act(async () => {
        fireEvent.press(screen.getByTestId('use-current-location'));
      });
      expect(screen.getByTestId('check-pin')).toHaveTextContent(/off by about 25 m/);
    });

    it('warns, without blocking, when the pin is almost on the other place', async () => {
      const other = { label: 'From', point: { lat: 19.022978, lng: 72.856978 } };
      const { onPicked } = await renderPicker(fakeLocationRepository(), null, { other });
      await moveMap(19.0231, 72.857); // about 15 m away
      expect(screen.getByTestId('same-spot')).toHaveTextContent(
        'This is almost the same spot as From. Check you chose the right places.',
      );
      await act(async () => {
        fireEvent.changeText(screen.getByTestId('place-name'), 'Gate 2');
      });
      await act(async () => {
        fireEvent.press(screen.getByTestId('confirm-location'));
      });
      expect(onPicked).toHaveBeenCalledWith({
        name: 'Gate 2',
        point: { lat: 19.0231, lng: 72.857 },
      });
    });

    it('does not warn when the places are apart', async () => {
      const other = { label: 'From', point: { lat: 19.022978, lng: 72.856978 } };
      await renderPicker(fakeLocationRepository(), null, { other });
      await moveMap(19.03, 72.857); // about 780 m away
      expect(screen.queryByTestId('same-spot')).toBeNull();
    });

    it('offers to load the map again when it fails, while search and current location still work', async () => {
      await renderPicker();
      await act(async () => {
        const map = screen.getByTestId('location-map', { includeHiddenElements: true });
        (map.props as { onDidFailLoadingMap: () => void }).onDidFailLoadingMap();
      });
      expect(screen.getByText(/The map couldn’t load/)).toBeOnTheScreen();
      expect(screen.getByTestId('location-search')).toBeOnTheScreen();
      expect(screen.getByTestId('use-current-location')).toBeOnTheScreen();
      await act(async () => {
        fireEvent.press(screen.getByTestId('retry-map'));
      });
      expect(screen.queryByText(/The map couldn’t load/)).toBeNull();
    });

    it('explains when the map, search and location all fail, and tries them all again', async () => {
      const repository = fakeLocationRepository({
        listPopularPlaces: jest.fn(async () => ({
          ok: false as const,
          error: { kind: 'offline' as const, message: 'You seem to be offline.' },
        })),
      });
      await renderPicker(repository);
      await act(async () => {
        const map = screen.getByTestId('location-map', { includeHiddenElements: true });
        (map.props as { onDidFailLoadingMap: () => void }).onDidFailLoadingMap();
      });
      await act(async () => {
        fireEvent.press(screen.getByTestId('use-current-location'));
      });
      expect(screen.getByText(ALL_FAILED)).toBeOnTheScreen();
      expect(screen.getByTestId('all-failed')).toBeOnTheScreen();
      expect(screen.getByTestId('confirm-location')).toBeDisabled();
      await act(async () => {
        fireEvent.press(screen.getByTestId('retry-all'));
      });
      expect(screen.queryByTestId('all-failed')).toBeNull();
      expect(repository.listPopularPlaces).toHaveBeenCalledTimes(2);
    });

    it('still lets the user place the pin and type a name when search is at its limit', async () => {
      jest.useFakeTimers();
      try {
        const repository = fakeLocationRepository({
          search: jest.fn(async () => ({
            ok: false as const,
            error: {
              kind: 'userLimit' as const,
              message:
                'You’ve searched a lot in a short time. Wait a little, or move the map to place the pin and type a name.',
            },
          })),
          reverse: jest.fn(async () => ({ ok: true as const, data: null })),
        });
        const { onPicked } = await renderPicker(repository);
        await act(async () => {
          fireEvent.changeText(screen.getByTestId('location-search'), 'Dadar');
        });
        await act(async () => {
          jest.advanceTimersByTime(SEARCH_DEBOUNCE_MS);
        });
        expect(screen.getByText(/searched a lot/)).toBeOnTheScreen();
        await act(async () => {
          fireEvent.changeText(screen.getByTestId('location-search'), '');
          fireEvent(screen.getByTestId('location-search'), 'blur');
        });
        await moveMap(19.0176, 72.8562);
        await act(async () => {
          fireEvent.changeText(screen.getByTestId('place-name'), 'Dadar east exit');
        });
        await act(async () => {
          fireEvent.press(screen.getByTestId('confirm-location'));
        });
        expect(onPicked).toHaveBeenCalledWith({
          name: 'Dadar east exit',
          point: { lat: 19.0176, lng: 72.8562 },
        });
      } finally {
        jest.useRealTimers();
      }
    });

    it('says when a search finds nothing', async () => {
      jest.useFakeTimers();
      try {
        const repository = fakeLocationRepository({
          listPopularPlaces: jest.fn(async () => ({ ok: true as const, data: [] })),
        });
        await renderPicker(repository);
        await act(async () => {
          fireEvent.changeText(screen.getByTestId('location-search'), 'Nowhere');
        });
        await act(async () => {
          jest.advanceTimersByTime(SEARCH_DEBOUNCE_MS);
        });
        expect(screen.getByText(/No places found/)).toBeOnTheScreen();
        expect(screen.queryByTestId('confirm-location')).toBeNull();
      } finally {
        jest.useRealTimers();
      }
    });
  });
});
