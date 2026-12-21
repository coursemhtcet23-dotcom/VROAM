/// <reference types="node" />
// Node APIs are used only here, to run the module under different time zones.
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import ts from 'typescript';

import { latestDeparture } from '../departureTime';

/**
 * Jest sandboxes `process`, so changing TZ inside a test never reaches the date engine.
 * These tests compile the real departureTime.ts and run it in a child Node process started
 * with the time zone under test, then compare the result.
 */
const compiled = ts.transpileModule(
  readFileSync(join(__dirname, '..', 'departureTime.ts'), 'utf8'),
  { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 } },
).outputText;

function inZone(timeZone: string, body: string): unknown {
  const script = `
    const m = {};
    (function (exports) { ${compiled} })(m);
    process.stdout.write(JSON.stringify((function () { ${body} })()));
  `;
  const output = execFileSync(process.execPath, ['-e', script], {
    env: { ...process.env, TZ: timeZone },
    encoding: 'utf8',
  });
  return JSON.parse(output);
}

const pickIso = (day: string, time: string) =>
  `return m.toDepartureIso(m.combineDayAndTime(new Date(${day}), new Date(${time})));`;

describe('departure time conversion', () => {
  it('runs each case in the requested zone', () => {
    expect(inZone('Asia/Kolkata', 'return new Date(0).getTimezoneOffset();')).toBe(-330);
    expect(inZone('America/New_York', 'return new Date(0).getTimezoneOffset();')).toBe(300);
  });

  it('sends a 7:45 AM pick in India as 02:15 UTC', () => {
    expect(inZone('Asia/Kolkata', pickIso('2026, 11, 22', '2026, 0, 1, 7, 45'))).toBe(
      '2026-12-22T02:15:00.000Z',
    );
  });

  it('sends the same wall-clock pick as a different instant in another zone', () => {
    expect(inZone('America/New_York', pickIso('2026, 11, 22', '2026, 0, 1, 7, 45'))).toBe(
      '2026-12-22T12:45:00.000Z',
    );
  });

  it('keeps the picked wall-clock time on a DST change day', () => {
    // 29 March 2026: UK clocks go forward at 01:00 UTC, so 9:30 local is 08:30 UTC.
    expect(inZone('Europe/London', pickIso('2026, 2, 29', '2026, 0, 1, 9, 30'))).toBe(
      '2026-03-29T08:30:00.000Z',
    );
  });

  it('drops seconds from the picked time', () => {
    expect(inZone('UTC', pickIso('2026, 11, 22', '2026, 0, 1, 7, 45, 59, 999'))).toBe(
      '2026-12-22T07:45:00.000Z',
    );
  });

  it('allows departures up to 30 days ahead', () => {
    expect(latestDeparture(new Date('2026-12-01T00:00:00Z')).toISOString()).toBe(
      '2026-12-31T00:00:00.000Z',
    );
  });
});

describe('formatDeparture', () => {
  const format = (departure: string, now: string) =>
    `return m.formatDeparture(new Date('${departure}'), new Date('${now}'));`;

  it('formats today and tomorrow in the device zone', () => {
    // 23:30 IST on 21 Dec; 00:15 IST is already "tomorrow" in India though still 21 Dec in UTC.
    expect(inZone('Asia/Kolkata', format('2026-12-21T18:20:00Z', '2026-12-21T18:00:00Z'))).toBe(
      'Today, 11:50 PM',
    );
    expect(inZone('Asia/Kolkata', format('2026-12-21T18:45:00Z', '2026-12-21T18:00:00Z'))).toBe(
      'Tomorrow, 12:15 AM',
    );
    // The same instants are both "today" for a device in UTC.
    expect(inZone('UTC', format('2026-12-21T18:45:00Z', '2026-12-21T18:00:00Z'))).toBe(
      'Today, 6:45 PM',
    );
  });

  it('formats later dates with weekday and month, adding the year when it changes', () => {
    expect(inZone('Asia/Kolkata', format('2026-12-23T02:15:00Z', '2026-12-21T04:00:00Z'))).toBe(
      'Wed 23 Dec, 7:45 AM',
    );
    expect(inZone('Asia/Kolkata', format('2027-01-04T06:30:00Z', '2026-12-21T04:00:00Z'))).toBe(
      'Mon 4 Jan 2027, 12:00 PM',
    );
  });

  it('counts calendar days correctly across a DST change', () => {
    expect(inZone('Europe/London', format('2026-03-29T08:30:00Z', '2026-03-28T22:00:00Z'))).toBe(
      'Tomorrow, 9:30 AM',
    );
  });
});
