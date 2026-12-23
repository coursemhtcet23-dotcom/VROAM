import { riderLocation } from '../../../../jest/locationFixtures';
import { groupPins } from '../../../components/LocationsMap';
import type { RideLocations } from '../locationRepository';
import { ridePinModel, riderRowDescription } from '../riderPins';

const ride = { origin: 'Borivali East', destination: 'VJTI Campus' };
const START = { lat: 19.2289, lng: 72.857208 };
const END = { lat: 19.022978, lng: 72.856978 };
const PICKUP = { lat: 19.2041, lng: 72.8514 };
const noLocations: RideLocations = { start: null, end: null, myPickup: null, myDropoff: null };

describe('ridePinModel', () => {
  it('numbers other people, marks the viewer “You”, and draws only returned coordinates', () => {
    const { pins, rows } = ridePinModel(
      ride,
      { start: START, end: END, myPickup: PICKUP, myDropoff: null },
      [
        riderLocation({ entryId: 'me', name: 'Alice', isMe: true }),
        riderLocation({ entryId: 's2', name: 'Amy', dropoffPoint: { lat: 19.04, lng: 72.86 } }),
        riderLocation({ entryId: 's3', name: 'Ravi', pickupPoint: null }),
      ],
      null,
    );
    expect(rows.map((r) => [r.badge, r.name, r.pickupOnMap, r.dropoffOnMap])).toEqual([
      ['You', 'Alice', true, false],
      ['1', 'Amy', true, true],
      ['2', 'Ravi', false, false],
    ]);
    expect(pins.map((p) => [p.kind, p.badge ?? null, p.key ?? p.kind])).toEqual([
      ['start', null, 'start'],
      ['end', null, 'end'],
      ['pickup', 'You', 'pickup:me'],
      ['pickup', '1', 'pickup:s2'],
      ['dropoff', '1', 'dropoff:s2'],
    ]);
    // The viewer is in the list, so their own pins aren't added twice.
    expect(pins.filter((p) => p.badge === 'You')).toHaveLength(1);
  });

  it('falls back to the viewer’s own pins while riders load or after they left', () => {
    const own = { origin: 'Kandivali', destination: 'Dadar' };
    const locations = { ...noLocations, myPickup: PICKUP, myDropoff: END };
    for (const riders of [null, []]) {
      const { pins, rows } = ridePinModel(ride, locations, riders, own);
      expect(rows).toEqual([]);
      expect(pins.map((p) => [p.kind, p.label, p.badge])).toEqual([
        ['pickup', 'Kandivali', 'You'],
        ['dropoff', 'Dadar', 'You'],
      ]);
    }
  });

  it('draws nothing for people without shareable pins', () => {
    const { pins, rows } = ridePinModel(
      ride,
      noLocations,
      [riderLocation({ pickupPoint: null, dropoffPoint: null })],
      null,
    );
    expect(pins).toEqual([]);
    expect(rows).toHaveLength(1);
  });
});

describe('groupPins', () => {
  it('shares one marker between riders at the same pickup, but not across kinds', () => {
    const groups = groupPins([
      { kind: 'pickup', label: 'A', point: PICKUP, badge: '1', key: 'pickup:a' },
      { kind: 'pickup', label: 'B', point: { ...PICKUP }, badge: '2', key: 'pickup:b' },
      { kind: 'dropoff', label: 'B', point: PICKUP, badge: '2', key: 'dropoff:b' },
      { kind: 'start', label: 'S', point: START },
    ]);
    expect(groups.map((g) => [g.kind, g.badge])).toEqual([
      ['pickup', '1, 2'],
      ['dropoff', '2'],
      ['start', undefined],
    ]);
  });

  it('keeps four riders at four places apart', () => {
    const pins = [1, 2, 3, 4].map((n) => ({
      kind: 'pickup' as const,
      label: `P${n}`,
      point: { lat: 19 + n / 100, lng: 72.85 },
      badge: String(n),
      key: `pickup:${n}`,
    }));
    expect(groupPins(pins).map((g) => g.badge)).toEqual(['1', '2', '3', '4']);
  });
});

describe('riderRowDescription', () => {
  it('tells screen readers what the map shows, and what is place name only', () => {
    const [row] = ridePinModel(
      ride,
      noLocations,
      [riderLocation({ status: 'pending' })],
      null,
    ).rows;
    expect(riderRowDescription(row!, true)).toBe(
      'Rider 1, Alice Iyer, requested to join. Pickup Kandivali, shown on the map. Drop-off Dadar, place name only.',
    );
    expect(riderRowDescription({ ...row!, isMe: true }, false)).toBe(
      'You. Pickup Kandivali, shown on the map. Drop-off Dadar, place name only.',
    );
  });
});
