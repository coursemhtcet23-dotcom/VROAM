/**
 * Departure times are picked and shown in the device's local time zone and sent to the
 * database as an absolute instant (ISO 8601, UTC), which PostgreSQL stores as timestamptz.
 */

/** Matches create_ride: departure must be in the future and at most 30 days ahead. */
export const MAX_DEPARTURE_DAYS = 30;
const DAY_MS = 86_400_000;

export function latestDeparture(now: Date): Date {
  return new Date(now.getTime() + MAX_DEPARTURE_DAYS * DAY_MS);
}

/** A new local date-time with the calendar day from `day` and the clock time from `time`. */
export function combineDayAndTime(day: Date, time: Date): Date {
  return new Date(
    day.getFullYear(),
    day.getMonth(),
    day.getDate(),
    time.getHours(),
    time.getMinutes(),
    0,
    0,
  );
}

/** The absolute instant for the API. */
export function toDepartureIso(departure: Date): string {
  return departure.toISOString();
}

const weekdays = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

export const startOfLocalDay = (date: Date) =>
  new Date(date.getFullYear(), date.getMonth(), date.getDate());

/** Local midnight `days` calendar days after `date`'s (DST-safe). */
export const addLocalDays = (date: Date, days: number) =>
  new Date(date.getFullYear(), date.getMonth(), date.getDate() + days);

/** Whole local calendar days from `now` to `date` (DST-safe: compares calendar dates). */
function calendarDaysBetween(now: Date, date: Date): number {
  const a = startOfLocalDay(now);
  const b = startOfLocalDay(date);
  const utcA = Date.UTC(a.getFullYear(), a.getMonth(), a.getDate());
  const utcB = Date.UTC(b.getFullYear(), b.getMonth(), b.getDate());
  return Math.round((utcB - utcA) / DAY_MS);
}

function formatClock(date: Date): string {
  const hours = date.getHours();
  const minutes = String(date.getMinutes()).padStart(2, '0');
  const hour12 = hours % 12 === 0 ? 12 : hours % 12;
  return `${hour12}:${minutes} ${hours < 12 ? 'AM' : 'PM'}`;
}

/**
 * "Today, 7:45 AM", "Tomorrow, 9:00 PM", or "Wed 23 Dec, 7:45 AM" in the device time zone
 * (Figma 2:38 / 14:21 format). The year is added when it differs from `now`'s.
 */
export function formatDeparture(departure: Date, now: Date = new Date()): string {
  const days = calendarDaysBetween(now, departure);
  const clock = formatClock(departure);
  if (days === 0) return `Today, ${clock}`;
  if (days === 1) return `Tomorrow, ${clock}`;
  const year = departure.getFullYear() === now.getFullYear() ? '' : ` ${departure.getFullYear()}`;
  return `${weekdays[departure.getDay()]} ${departure.getDate()} ${months[departure.getMonth()]}${year}, ${clock}`;
}

/** Feed section heading: "Today", "Tomorrow", or "Wed 23 Dec" (Figma 2:30 "Today"). */
export function formatDayHeading(date: Date, now: Date = new Date()): string {
  const days = calendarDaysBetween(now, date);
  if (days === 0) return 'Today';
  if (days === 1) return 'Tomorrow';
  const year = date.getFullYear() === now.getFullYear() ? '' : ` ${date.getFullYear()}`;
  return `${weekdays[date.getDay()]} ${date.getDate()} ${months[date.getMonth()]}${year}`;
}
