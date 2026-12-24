import { cabLocations } from '../../../../jest/locationFixtures';
import { cabStopRole, defaultCabStops, MAX_CAB_PLACES, moveCabStop } from '../cabStops';

describe('defaultCabStops', () => {
  it('starts with the ride’s start, then pickups and drop-offs in joining order, then the end', () => {
    const { stops } = defaultCabStops(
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
        ],
      }),
    );
    expect(stops.map((s) => [s.key, s.who, s.place.name])).toEqual([
      ['ride:start', 'Ride start', 'Borivali East'],
      ['seat-alice:pickup', 'Alice Iyer’s pickup', 'Kandivali'],
      ['seat-bob:pickup', 'Bob Rao’s pickup', 'Malad'],
      ['seat-alice:dropoff', 'Alice Iyer’s drop-off', 'Dadar'],
      ['seat-bob:dropoff', 'Bob Rao’s drop-off', 'Bandra West'],
      ['ride:end', 'Ride end', 'VJTI Campus'],
    ]);
    // Exact points are kept with their own place, never swapped.
    expect(stops[1]?.place.point).toEqual({ lat: 19.2041, lng: 72.8514 });
    expect(stops[3]?.place.point).toEqual({ lat: 19.0176, lng: 72.8562 });
  });

  it('keeps places without an exact pin out of the link and lists them separately', () => {
    const { stops, unpinned } = defaultCabStops(
      cabLocations({ start: { name: 'Borivali East', point: null } }),
    );
    expect(stops.map((s) => s.key)).toEqual([
      'seat-alice:pickup',
      'seat-alice:dropoff',
      'ride:end',
    ]);
    expect(unpinned).toEqual([
      { key: 'ride:start', who: 'Ride start', name: 'Borivali East' },
      { key: 'seat-amy:pickup', who: 'Amy Das’s pickup', name: 'Malad' },
      { key: 'seat-amy:dropoff', who: 'Amy Das’s drop-off', name: 'Matunga' },
    ]);
  });

  it('fits the largest ride (the start, three riders and the end) in one link', () => {
    const point = { lat: 19.0544, lng: 72.8406 };
    const riders = ['a', 'b', 'c'].map((id) => ({
      entryId: id,
      name: id,
      pickup: { name: `${id} pickup`, point },
      dropoff: { name: `${id} drop-off`, point },
    }));
    expect(defaultCabStops(cabLocations({ riders })).stops).toHaveLength(MAX_CAB_PLACES);
  });

  it('has just the ride’s start and end when there are no riders', () => {
    expect(defaultCabStops(cabLocations({ riders: [] })).stops.map((s) => s.key)).toEqual([
      'ride:start',
      'ride:end',
    ]);
  });
});

describe('moveCabStop', () => {
  it('moves one item and keeps the rest in order', () => {
    expect(moveCabStop(['a', 'b', 'c', 'd'], 0, 2)).toEqual(['b', 'c', 'a', 'd']);
    expect(moveCabStop(['a', 'b', 'c', 'd'], 3, 1)).toEqual(['a', 'd', 'b', 'c']);
  });

  it('changes nothing for out-of-range moves and never changes the original', () => {
    const list = ['a', 'b'];
    expect(moveCabStop(list, 0, -1)).toEqual(['a', 'b']);
    expect(moveCabStop(list, 1, 2)).toEqual(['a', 'b']);
    expect(moveCabStop(list, 0, 1)).toEqual(['b', 'a']);
    expect(list).toEqual(['a', 'b']);
  });
});

describe('cabStopRole', () => {
  it('names the first place the pickup, the last the final drop-off and the rest stops', () => {
    expect([0, 1, 2, 3].map((i) => cabStopRole(i, 4))).toEqual([
      'Pickup',
      'Stop 1',
      'Stop 2',
      'Final drop-off',
    ]);
  });
});
