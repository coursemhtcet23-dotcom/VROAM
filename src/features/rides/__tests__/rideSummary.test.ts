import { newRequestKey } from '../requestKey';
import {
  audienceTitle,
  capacityLine,
  fareSplitLine,
  joinNames,
  rideReference,
  routeLine,
  seatsLine,
} from '../rideSummary';

describe('review summary copy', () => {
  it('matches the Figma summary rows', () => {
    expect(routeLine(' Borivali West ', 'NMIMS (Via Park)')).toBe(
      'Borivali West → NMIMS (Via Park)',
    );
    expect(capacityLine(4)).toBe('4 total · 1 filled · 3 left');
    expect(seatsLine(4, 1)).toBe('1 of 4 filled · 3 left');
    expect(seatsLine(1, 1)).toBe('1 of 1 filled · 0 left');
    expect(fareSplitLine('equal', 'cab')).toBe('Equal split · Cab');
  });

  it('lists audience names naturally', () => {
    expect(joinNames(['NMIMS'])).toBe('NMIMS');
    expect(joinNames(['NMIMS', 'Western Line'])).toBe('NMIMS and Western Line');
    expect(joinNames(['NMIMS', 'NMIMS MBA 2026', 'Western Line'])).toBe(
      'NMIMS, NMIMS MBA 2026, and Western Line',
    );
    expect(audienceTitle(1)).toBe('Visible to 1 community');
    expect(audienceTitle(3)).toBe('Visible to 3 communities');
  });

  it('derives a short ride reference from the id', () => {
    expect(rideReference('3f2a9c10-0000-4000-8000-000000000000')).toBe('Ride #R3F2A9C');
  });
});

describe('newRequestKey', () => {
  it('produces RFC 4122 version-4 UUIDs', () => {
    const key = newRequestKey();
    expect(key).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
  });

  it('produces distinct keys', () => {
    const keys = new Set(Array.from({ length: 1000 }, () => newRequestKey()));
    expect(keys.size).toBe(1000);
  });
});
