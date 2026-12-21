import { formatDayHeading } from '../departureTime';
import {
  dayWindow,
  hasActiveFilters,
  noFilters,
  normalizedSearch,
  SEARCH_MAX,
  searchSummaryRows,
} from '../rideFilters';
import { seatsLeft, storedRideTypeLabel } from '../rideSummary';

const now = new Date(2026, 11, 21, 22, 30); // 21 Dec 2026, 10:30 PM local

describe('dayWindow', () => {
  it('is unbounded for any day', () => {
    expect(dayWindow('any', now)).toBeNull();
  });

  it('covers local midnight to midnight for today and tomorrow', () => {
    expect(dayWindow('today', now)).toEqual({
      from: new Date(2026, 11, 21),
      before: new Date(2026, 11, 22),
    });
    expect(dayWindow('tomorrow', now)).toEqual({
      from: new Date(2026, 11, 22),
      before: new Date(2026, 11, 23),
    });
  });

  it('rolls over month and year ends', () => {
    expect(dayWindow('tomorrow', new Date(2026, 11, 31, 9))).toEqual({
      from: new Date(2027, 0, 1),
      before: new Date(2027, 0, 2),
    });
  });
});

describe('filters', () => {
  it('treats whitespace-only search as no filter', () => {
    expect(hasActiveFilters({ ...noFilters, search: '   ' })).toBe(false);
    expect(hasActiveFilters(noFilters)).toBe(false);
    expect(hasActiveFilters({ ...noFilters, day: 'today' })).toBe(true);
    expect(hasActiveFilters({ ...noFilters, rideType: 'bike' })).toBe(true);
    expect(hasActiveFilters({ ...noFilters, minSeats: 1 })).toBe(true);
  });

  it('trims and bounds the search text', () => {
    expect(normalizedSearch('  Andheri  ')).toBe('Andheri');
    expect(normalizedSearch('x'.repeat(SEARCH_MAX + 20))).toHaveLength(SEARCH_MAX);
  });

  it('summarises the search for the no-results card', () => {
    expect(searchSummaryRows(noFilters)).toEqual([
      { label: 'Route', value: 'Any route' },
      { label: 'Departure', value: 'Any day' },
    ]);
    expect(
      searchSummaryRows({ search: ' Borivali ', day: 'today', rideType: 'cab', minSeats: 2 }),
    ).toEqual([
      { label: 'Route', value: 'Contains “Borivali”' },
      { label: 'Departure', value: 'Today' },
      { label: 'Ride type', value: 'Cab' },
      { label: 'Seats', value: '2+ seats' },
    ]);
  });
});

describe('feed copy', () => {
  it('labels day sections', () => {
    expect(formatDayHeading(new Date(2026, 11, 21, 23, 59), now)).toBe('Today');
    expect(formatDayHeading(new Date(2026, 11, 22, 0, 5), now)).toBe('Tomorrow');
    expect(formatDayHeading(new Date(2026, 11, 23, 7), now)).toBe('Wed 23 Dec');
    expect(formatDayHeading(new Date(2027, 0, 2, 7), now)).toBe('Sat 2 Jan 2027');
  });

  it('never reports negative seats and labels the legacy ride type', () => {
    expect(seatsLeft(4, 1)).toBe(3);
    expect(seatsLeft(2, 3)).toBe(0);
    expect(storedRideTypeLabel('other')).toBe('Other');
    expect(storedRideTypeLabel('auto')).toBe('Auto');
  });
});
