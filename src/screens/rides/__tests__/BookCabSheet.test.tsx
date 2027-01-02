import { act, render, screen, userEvent, waitFor, within } from '@testing-library/react-native';
import * as Clipboard from 'expo-clipboard';
import { AccessibilityInfo, Linking } from 'react-native';

import { cabLocations, fakeLocationRepository } from '../../../../jest/locationFixtures';
import { rideDetail } from '../../../../jest/rideFixtures';
import { LocationRepositoryProvider } from '../../../features/location/LocationProvider';
import type { LocationRepository } from '../../../features/location/locationRepository';
import type { RideDetail, RideStatus } from '../../../features/rides/ridesRepository';
import { BookCabEntry, canBookCab } from '../BookCabSheet';

const setString = jest.mocked(Clipboard.setStringAsync);
const creatorRide = (overrides: Partial<RideDetail> = {}) =>
  rideDetail({
    id: 'ride-1',
    isCreator: true,
    viewerRole: 'creator',
    joinable: false,
    ...overrides,
  });

async function renderEntry(
  repository: LocationRepository | null,
  ride: RideDetail = creatorRide(),
) {
  const user = userEvent.setup();
  const view = await render(
    <LocationRepositoryProvider repository={repository}>
      <BookCabEntry ride={ride} />
    </LocationRepositoryProvider>,
  );
  return { user, ...view };
}

async function openSheet(repository: LocationRepository) {
  const result = await renderEntry(repository);
  await result.user.press(screen.getByRole('button', { name: 'Book a cab' }));
  return result;
}

const ready = (data = cabLocations()) =>
  fakeLocationRepository({ getCabLocations: jest.fn().mockResolvedValue({ ok: true, data }) });

beforeEach(() => {
  setString.mockClear();
  setString.mockResolvedValue(true);
});
afterEach(() => jest.restoreAllMocks());

describe('who sees "Book a cab"', () => {
  it('shows it to the creator while the ride is open, locked or in progress', () => {
    const statuses: RideStatus[] = [
      'open',
      'locked',
      'in_progress',
      'awaiting_settlement',
      'completed',
      'cancelled',
    ];
    expect(statuses.filter((status) => canBookCab({ viewerRole: 'creator', status }))).toEqual([
      'open',
      'locked',
      'in_progress',
    ]);
    for (const viewerRole of ['rider', 'community'] as const) {
      expect(statuses.some((status) => canBookCab({ viewerRole, status }))).toBe(false);
    }
  });

  it.each([
    ['an accepted rider', rideDetail({ viewerRole: 'rider' })],
    ['a community member', rideDetail({ viewerRole: 'community' })],
    ['the creator while settling up', creatorRide({ status: 'awaiting_settlement' })],
    ['the creator after cancelling', creatorRide({ status: 'cancelled' })],
  ])('hides it from %s', async (_who, ride) => {
    const repository = ready();
    await renderEntry(repository, ride);
    expect(screen.queryByTestId('book-cab-button')).toBeNull();
    expect(repository.getCabLocations).not.toHaveBeenCalled();
  });

  it('hides it without maps', async () => {
    await renderEntry(null);
    expect(screen.queryByTestId('book-cab-button')).toBeNull();
  });

  it('shows it to the creator of an open ride', async () => {
    await renderEntry(ready());
    expect(screen.getByRole('button', { name: 'Book a cab' })).toBeOnTheScreen();
  });
});

describe('the sheet', () => {
  it('reminds the creator to start the ride in VROAM and explains what is shared', async () => {
    await openSheet(ready());
    expect(await screen.findByTestId('book-cab-stops')).toBeOnTheScreen();
    expect(screen.getByTestId('book-cab-reminder')).toHaveProp(
      'accessibilityLabel',
      expect.stringContaining('start the ride here as usual'),
    );
    // One Uber button since VROAM-25.
    expect(screen.getAllByText(/Opening Uber shares these places with\s+Uber/)).toHaveLength(1);
    expect(
      screen.getByText(
        /Check the pin there before\s+booking. Use copied locations only to book this ride./,
      ),
    ).toBeOnTheScreen();
    expect(screen.queryByText(/partner|official/i)).toBeNull();
  });

  it('shows loading, then an offline error with Try again, then the places', async () => {
    let resolve: (value: Awaited<ReturnType<LocationRepository['getCabLocations']>>) => void = () =>
      undefined;
    const repository = fakeLocationRepository({
      getCabLocations: jest
        .fn()
        .mockResolvedValueOnce({ ok: false, error: { kind: 'offline', message: 'Offline' } })
        .mockReturnValueOnce(new Promise((r) => (resolve = r))),
    });
    const { user } = await openSheet(repository);
    expect(await screen.findByText('No internet')).toBeOnTheScreen();
    expect(
      screen.getByText('You seem to be offline. Connect to the internet and try again.'),
    ).toBeOnTheScreen();

    await user.press(screen.getByRole('button', { name: 'Try again' }));
    expect(screen.getByLabelText('Loading places…')).toBeOnTheScreen();
    await act(async () => resolve({ ok: true, data: cabLocations() }));
    expect(await screen.findByTestId('book-cab-copy')).toBeOnTheScreen();
  });

  it('says it is not available when the database returns nothing', async () => {
    await openSheet(fakeLocationRepository());
    expect(await screen.findByTestId('book-cab-unavailable')).toBeOnTheScreen();
    expect(screen.queryByRole('button', { name: 'Open in Uber' })).toBeNull();
  });

  it('reads the places again each time it opens, so a rider who left is gone', async () => {
    const both = cabLocations();
    const repository = fakeLocationRepository({
      getCabLocations: jest
        .fn()
        .mockResolvedValueOnce({ ok: true, data: both })
        .mockResolvedValueOnce({ ok: true, data: { ...both, riders: both.riders.slice(0, 1) } }),
    });
    const { user } = await openSheet(repository);
    expect(await screen.findByTestId('book-cab-rider-seat-amy')).toBeOnTheScreen();

    // The backdrop (also Android back) closes the sheet.
    await user.press(screen.getByLabelText('Close', { includeHiddenElements: true }));
    expect(screen.queryByTestId('book-cab-copy')).toBeNull();
    await user.press(screen.getByRole('button', { name: 'Book a cab' }));
    await waitFor(() => expect(repository.getCabLocations).toHaveBeenCalledTimes(2));
    expect(await screen.findByTestId('book-cab-rider-seat-alice')).toBeOnTheScreen();
    expect(screen.queryByTestId('book-cab-rider-seat-amy')).toBeNull();
    expect(screen.queryByText('Amy Das')).toBeNull();
  });
});

describe('Open in Uber (decision log #27; the only Uber button since VROAM-25)', () => {
  type Stop = { latitude: number; longitude: number; addressLine1: string };
  /** The pickup and stops sent to Uber, in order. */
  const sent = (open: jest.SpyInstance) => {
    const link = String(open.mock.lastCall?.[0]);
    expect(link.startsWith('uber://?action=setPickup&pickup=')).toBe(true);
    return link
      .slice('uber://?'.length)
      .split('&')
      .map((pair) => pair.split('=').map(decodeURIComponent) as [string, string])
      .filter(([key]) => key !== 'action')
      .map(([key, value]) => [key, JSON.parse(value) as Stop] as const);
  };
  const order = () =>
    within(screen.getByTestId('book-cab-stops'))
      .queryAllByRole('button', { name: /^Remove / })
      .map((b) => String(b.props.accessibilityLabel).replace(/^Remove | from the link$/g, ''));
  const threeRiders = () =>
    cabLocations({
      riders: [
        {
          entryId: 'seat-alice',
          name: 'Alice Iyer',
          pickup: { name: 'Kandivali', point: { lat: 19.2041, lng: 72.8514 } },
          dropoff: { name: 'Dadar', point: { lat: 19.0176, lng: 72.8562 } },
        },
        {
          entryId: 'seat-bob',
          name: 'Bob Rao',
          pickup: { name: 'Malad', point: { lat: 19.1868, lng: 72.8486 } },
          dropoff: { name: 'Bandra West', point: { lat: 19.0544, lng: 72.8406 } },
        },
        {
          entryId: 'seat-cara',
          name: 'Cara Shah',
          pickup: { name: 'Goregaon', point: { lat: 19.1702, lng: 72.8491 } },
          dropoff: { name: 'Matunga East', point: { lat: 19.018139, lng: 72.844519 } },
        },
      ],
    });

  it('starts in joining order and sends every pinned place, the ride’s end last', async () => {
    const open = jest.spyOn(Linking, 'openURL').mockResolvedValue(undefined);
    const { user } = await openSheet(ready(threeRiders()));
    await screen.findByTestId('book-cab-stops');
    expect(order()).toEqual([
      'Ride start',
      'Alice Iyer’s pickup',
      'Bob Rao’s pickup',
      'Cara Shah’s pickup',
      'Alice Iyer’s drop-off',
      'Bob Rao’s drop-off',
      'Cara Shah’s drop-off',
      'Ride end',
    ]);
    expect(screen.getByTestId('book-cab-stop-ride:start')).toHaveTextContent(/^Pickup/);
    expect(screen.getByTestId('book-cab-stop-seat-alice:pickup')).toHaveTextContent(/^Stop 1/);
    expect(screen.getByTestId('book-cab-stop-ride:end')).toHaveTextContent(/^Final drop-off/);
    await user.press(screen.getByRole('button', { name: 'Open in Uber' }));
    const places = sent(open);
    expect(places.map(([key]) => key)).toEqual([
      'pickup',
      'drop[0]',
      'drop[1]',
      'drop[2]',
      'drop[3]',
      'drop[4]',
      'drop[5]',
      'drop[6]',
    ]);
    expect(places[0]?.[1]).toEqual({
      latitude: 19.2289,
      longitude: 72.857208,
      addressLine1: 'Borivali East',
    });
    expect(places[1]?.[1]).toEqual({
      latitude: 19.2041,
      longitude: 72.8514,
      addressLine1: 'Kandivali',
    });
    expect(places[4]?.[1]).toEqual({
      latitude: 19.0176,
      longitude: 72.8562,
      addressLine1: 'Dadar',
    });
    expect(places[7]?.[1]).toEqual({
      latitude: 19.022978,
      longitude: 72.856978,
      addressLine1: 'VJTI Campus',
    });
    expect(String(open.mock.lastCall?.[0])).not.toMatch(/Alice|Bob|Cara|ride-1|seat-/);
  });

  it('lets the creator move places up and down and sends them in that order', async () => {
    const open = jest.spyOn(Linking, 'openURL').mockResolvedValue(undefined);
    const announce = jest.spyOn(AccessibilityInfo, 'announceForAccessibility');
    const { user } = await openSheet(ready());
    await screen.findByTestId('book-cab-stops');
    expect(order()).toEqual([
      'Ride start',
      'Alice Iyer’s pickup',
      'Alice Iyer’s drop-off',
      'Ride end',
    ]);
    expect(screen.getByRole('button', { name: 'Move Ride start up' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Move Ride end down' })).toBeDisabled();
    await user.press(screen.getByRole('button', { name: 'Move Alice Iyer’s pickup up' }));
    expect(announce).toHaveBeenCalledWith('Alice Iyer’s pickup is now pickup');
    await user.press(screen.getByRole('button', { name: 'Move Ride end up' }));
    expect(order()).toEqual([
      'Alice Iyer’s pickup',
      'Ride start',
      'Ride end',
      'Alice Iyer’s drop-off',
    ]);
    await user.press(screen.getByRole('button', { name: 'Open in Uber' }));
    expect(sent(open).map(([, place]) => place.addressLine1)).toEqual([
      'Kandivali',
      'Borivali East',
      'VJTI Campus',
      'Dadar',
    ]);
  });

  it('reports that Uber opened, and not when it couldn’t', async () => {
    const open = jest.spyOn(Linking, 'openURL').mockRejectedValue(new Error('no Uber'));
    open.mockClear();
    const onCabOpened = jest.fn();
    const user = userEvent.setup();
    await render(
      <LocationRepositoryProvider repository={ready()}>
        <BookCabEntry ride={rideDetail({ viewerRole: 'creator' })} onCabOpened={onCabOpened} />
      </LocationRepositoryProvider>,
    );
    await user.press(screen.getByRole('button', { name: /Book a cab/ }));
    const button = await screen.findByRole('button', { name: 'Open in Uber' });
    await user.press(button);
    expect(open).toHaveBeenCalledTimes(1);
    expect(onCabOpened).not.toHaveBeenCalled();
    open.mockResolvedValue(undefined);
    await user.press(button);
    expect(onCabOpened).toHaveBeenCalledTimes(1);
  });

  it('lets the creator remove a place and add it back as a stop, keeping the final drop-off', async () => {
    const open = jest.spyOn(Linking, 'openURL').mockResolvedValue(undefined);
    const { user } = await openSheet(ready());
    await screen.findByTestId('book-cab-stops');
    await user.press(
      screen.getByRole('button', { name: 'Remove Alice Iyer’s pickup from the link' }),
    );
    expect(order()).toEqual(['Ride start', 'Alice Iyer’s drop-off', 'Ride end']);
    expect(screen.getByTestId('book-cab-stops-removed')).toHaveTextContent(
      /Alice Iyer’s pickup: Kandivali/,
    );
    await user.press(screen.getByRole('button', { name: 'Open in Uber' }));
    expect(sent(open).map(([, place]) => place.addressLine1)).toEqual([
      'Borivali East',
      'Dadar',
      'VJTI Campus',
    ]);
    await user.press(screen.getByTestId('book-cab-add-back-seat-alice:pickup'));
    expect(order()).toEqual([
      'Ride start',
      'Alice Iyer’s drop-off',
      'Alice Iyer’s pickup',
      'Ride end',
    ]);
    expect(screen.queryByTestId('book-cab-stops-removed')).toBeNull();
  });

  it('needs at least two places', async () => {
    const open = jest.spyOn(Linking, 'openURL').mockResolvedValue(undefined);
    open.mockClear();
    const { user } = await openSheet(ready(cabLocations({ riders: [] })));
    await screen.findByTestId('book-cab-stops');
    await user.press(screen.getByRole('button', { name: 'Remove Ride end from the link' }));
    expect(screen.getByTestId('book-cab-stops-too-few')).toBeOnTheScreen();
    expect(screen.getByRole('button', { name: 'Open in Uber' })).toBeDisabled();
    await user.press(screen.getByRole('button', { name: 'Open in Uber' }));
    expect(open).not.toHaveBeenCalled();
  });

  it('leaves places without an exact pin out and asks the creator to add them by hand', async () => {
    const open = jest.spyOn(Linking, 'openURL').mockResolvedValue(undefined);
    const { user } = await openSheet(ready());
    expect(await screen.findByTestId('book-cab-stops-unpinned')).toHaveTextContent(
      /No exact pin, so not in the link: Amy Das’s pickup \(Malad\), Amy Das’s drop-off \(Matunga\)\. Add them in Uber with Add stop/,
    );
    await user.press(screen.getByRole('button', { name: 'Open in Uber' }));
    const link = decodeURIComponent(String(open.mock.lastCall?.[0]));
    expect(link).not.toMatch(/Malad|Matunga|Amy/);
  });

  it('asks the creator to check every stop in Uber', async () => {
    await openSheet(ready());
    expect(await screen.findByTestId('book-cab-stops-check')).toHaveProp(
      'accessibilityLabel',
      expect.stringContaining('Uber may limit the number of stops or charge for waiting at them'),
    );
  });

  it('points out a place at almost the same spot as the one before', async () => {
    await openSheet(
      ready(
        cabLocations({
          riders: [
            {
              entryId: 'seat-alice',
              name: 'Alice Iyer',
              pickup: { name: 'Borivali station', point: { lat: 19.229, lng: 72.857208 } },
              dropoff: { name: 'Dadar', point: { lat: 19.0176, lng: 72.8562 } },
            },
          ],
        }),
      ),
    );
    expect(await screen.findByTestId('book-cab-stop-seat-alice:pickup')).toHaveTextContent(
      /Almost the same spot as the place before/,
    );
    expect(screen.getByTestId('book-cab-stop-seat-alice:dropoff')).not.toHaveTextContent(
      /Almost the same spot/,
    );
  });

  it('explains when Uber doesn’t open, and stays in VROAM', async () => {
    jest.spyOn(Linking, 'openURL').mockRejectedValue(new Error('No app'));
    const announce = jest.spyOn(AccessibilityInfo, 'announceForAccessibility');
    const { user } = await openSheet(ready());
    await user.press(await screen.findByRole('button', { name: 'Open in Uber' }));
    expect(await screen.findByTestId('book-cab-stops-failed')).toBeOnTheScreen();
    expect(announce).toHaveBeenCalledWith('Couldn’t open Uber');
  });

  it('starts again from joining order each time the sheet opens', async () => {
    const { user } = await openSheet(ready());
    await screen.findByTestId('book-cab-stops');
    await user.press(
      screen.getByRole('button', { name: 'Remove Alice Iyer’s pickup from the link' }),
    );
    await user.press(screen.getByLabelText('Close', { includeHiddenElements: true }));
    await user.press(screen.getByRole('button', { name: 'Book a cab' }));
    await screen.findByTestId('book-cab-stops');
    expect(order()).toEqual([
      'Ride start',
      'Alice Iyer’s pickup',
      'Alice Iyer’s drop-off',
      'Ride end',
    ]);
  });
});

describe('one Uber button (VROAM-25)', () => {
  it('has no separate one pickup, one drop-off option', async () => {
    await openSheet(ready());
    await screen.findByTestId('book-cab-stops');
    expect(screen.getAllByRole('button', { name: /^Open in Uber/ })).toHaveLength(1);
    expect(screen.queryByTestId('book-cab-open')).toBeNull();
    expect(screen.queryAllByRole('radio')).toHaveLength(0);
    expect(screen.queryByText(/one pickup and one drop-off/)).toBeNull();
  });

  it('sends just the pickup and drop-off, in Uber’s documented form, when there are no stops', async () => {
    const open = jest.spyOn(Linking, 'openURL').mockResolvedValue(undefined);
    const { user } = await openSheet(ready(cabLocations({ riders: [] })));
    await screen.findByTestId('book-cab-stops');
    await user.press(screen.getByRole('button', { name: 'Open in Uber' }));
    const link = decodeURIComponent(String(open.mock.lastCall?.[0]));
    expect(link).toBe(
      'uber://?action=setPickup' +
        '&pickup[latitude]=19.228900&pickup[longitude]=72.857208&pickup[nickname]=Borivali East' +
        '&dropoff[latitude]=19.022978&dropoff[longitude]=72.856978&dropoff[nickname]=VJTI Campus',
    );
  });

  it('sends just the pickup and drop-off when the creator removes every stop in between', async () => {
    const open = jest.spyOn(Linking, 'openURL').mockResolvedValue(undefined);
    const { user } = await openSheet(ready());
    await screen.findByTestId('book-cab-stops');
    await user.press(
      screen.getByRole('button', { name: 'Remove Alice Iyer’s pickup from the link' }),
    );
    await user.press(
      screen.getByRole('button', { name: 'Remove Alice Iyer’s drop-off from the link' }),
    );
    await user.press(screen.getByRole('button', { name: 'Open in Uber' }));
    const link = decodeURIComponent(String(open.mock.lastCall?.[0]));
    expect(link).toContain('pickup[nickname]=Borivali East');
    expect(link).toContain('dropoff[nickname]=VJTI Campus');
    expect(link).not.toMatch(/drop\[|Kandivali|Dadar/);
  });

  it('refuses more than a pickup and 7 stops until the creator removes some', async () => {
    const open = jest.spyOn(Linking, 'openURL').mockResolvedValue(undefined);
    open.mockClear();
    const rider = (n: number) => ({
      entryId: `seat-${n}`,
      name: `Rider ${n}`,
      pickup: { name: `Pickup ${n}`, point: { lat: 19.1 + n / 100, lng: 72.84 } },
      dropoff: { name: `Drop-off ${n}`, point: { lat: 19.0 + n / 100, lng: 72.85 } },
    });
    const { user } = await openSheet(ready(cabLocations({ riders: [1, 2, 3, 4].map(rider) })));
    expect(await screen.findByTestId('book-cab-stops-too-many')).toHaveTextContent(
      'Uber takes a pickup and up to 7 stops. Remove 2 places.',
    );
    expect(screen.getByRole('button', { name: 'Open in Uber' })).toBeDisabled();
    await user.press(screen.getByRole('button', { name: 'Remove Rider 4’s pickup from the link' }));
    await user.press(
      screen.getByRole('button', { name: 'Remove Rider 4’s drop-off from the link' }),
    );
    expect(screen.queryByTestId('book-cab-stops-too-many')).toBeNull();
    await user.press(screen.getByRole('button', { name: 'Open in Uber' }));
    expect(open).toHaveBeenCalledTimes(1);
  });

  it('explains when Uber isn’t installed, keeps the copy buttons and stays in VROAM', async () => {
    jest.spyOn(Linking, 'openURL').mockRejectedValue(new Error('No app'));
    const { user } = await openSheet(ready());
    await user.press(await screen.findByRole('button', { name: 'Open in Uber' }));
    expect(await screen.findByTestId('book-cab-stops-failed')).toHaveProp(
      'accessibilityLabel',
      expect.stringContaining('Uber may not be installed on this phone'),
    );
    expect(screen.getByTestId('book-cab-copy')).toBeOnTheScreen();
  });
});

describe('Copy exact locations', () => {
  it('lists the ride and every accepted rider with pickup and drop-off names', async () => {
    await openSheet(ready());
    const alice = await screen.findByTestId('book-cab-rider-seat-alice');
    expect(within(alice).getByText('Kandivali')).toBeOnTheScreen();
    expect(within(alice).getByText('Dadar')).toBeOnTheScreen();
    const amy = screen.getByTestId('book-cab-rider-seat-amy');
    expect(within(amy).getAllByText('No exact pin')).toHaveLength(2);
    expect(within(amy).queryByRole('button', { name: 'Copy exact location' })).toBeNull();
    expect(within(amy).getAllByRole('button', { name: 'Copy place name' })).toHaveLength(2);
  });

  it('copies one exact location, marked sensitive, and says and announces what was copied', async () => {
    const announce = jest.spyOn(AccessibilityInfo, 'announceForAccessibility');
    const { user } = await openSheet(ready());
    const alice = await screen.findByTestId('book-cab-rider-seat-alice');
    const [pickupExact, dropoffExact] = within(alice).getAllByRole('button', {
      name: 'Copy exact location',
    });

    await user.press(pickupExact!);
    expect(setString).toHaveBeenLastCalledWith('19.204100, 72.851400', {
      android: { isSensitive: true },
    });
    expect(await within(alice).findByText('Alice Iyer’s pickup copied')).toBeOnTheScreen();
    expect(announce).toHaveBeenLastCalledWith('Alice Iyer’s pickup copied');

    await user.press(dropoffExact!);
    expect(setString).toHaveBeenLastCalledWith('19.017600, 72.856200', {
      android: { isSensitive: true },
    });
    expect(await within(alice).findByText('Alice Iyer’s drop-off copied')).toBeOnTheScreen();
  });

  it('copies only the place name, with nothing else', async () => {
    const { user } = await openSheet(ready());
    const amy = await screen.findByTestId('book-cab-rider-seat-amy');
    await user.press(within(amy).getAllByRole('button', { name: 'Copy place name' })[1]!);
    expect(setString).toHaveBeenLastCalledWith('Matunga', undefined);
    expect(await within(amy).findByText('Amy Das’s drop-off name copied')).toBeOnTheScreen();
  });

  it('copies the ride’s own start', async () => {
    const { user } = await openSheet(ready());
    await screen.findByTestId('book-cab-copy');
    await user.press(screen.getAllByRole('button', { name: 'Copy exact location' })[0]!);
    expect(setString).toHaveBeenLastCalledWith('19.228900, 72.857208', {
      android: { isSensitive: true },
    });
    expect(await screen.findByText('Ride start copied')).toBeOnTheScreen();
  });

  it('never copies a name, ride id or seat id with a location', async () => {
    const { user } = await openSheet(ready());
    await screen.findByTestId('book-cab-copy');
    for (const button of [
      ...screen.getAllByRole('button', { name: 'Copy exact location' }),
      ...screen.getAllByRole('button', { name: 'Copy place name' }),
    ]) {
      await user.press(button);
    }
    const copied = setString.mock.calls.map(([text]) => text);
    expect(copied).toHaveLength(10);
    for (const text of copied) expect(text).not.toMatch(/Alice|Amy|ride-1|seat-|\n/);
  });

  it('says when copying failed', async () => {
    setString.mockResolvedValueOnce(false);
    const { user } = await openSheet(ready());
    await screen.findByTestId('book-cab-copy');
    await user.press(screen.getAllByRole('button', { name: 'Copy place name' })[0]!);
    expect(await screen.findByText('Couldn’t copy. Try again.')).toBeOnTheScreen();
  });

  it('says when no rider has been accepted yet', async () => {
    await openSheet(ready(cabLocations({ riders: [] })));
    expect(await screen.findByTestId('book-cab-no-riders')).toHaveTextContent(
      'No accepted riders yet.',
    );
  });

  it('lists four riders, each with labelled places for screen readers', async () => {
    const base = cabLocations().riders[0]!;
    const riders = ['Riya', 'Sam', 'Tara', 'Uma'].map((name, i) => ({
      ...base,
      entryId: `seat-${i}`,
      name,
    }));
    await openSheet(ready(cabLocations({ riders })));
    for (const name of ['Riya', 'Sam', 'Tara', 'Uma']) {
      expect(
        await screen.findByLabelText(`${name}’s pickup: Kandivali. Exact pin.`),
      ).toBeOnTheScreen();
    }
    expect(screen.getAllByRole('button', { name: 'Copy exact location' })).toHaveLength(10);
  });
});
