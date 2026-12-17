/* The period of Reports: what each option covers and what it is compared with. */
import { describe, expect, it } from 'vitest';
import { dailyReport, movePeriod, periodOf, resultsReport, type CallSource } from '../../lib/domain';

const T = '2026-12-17';
const range = (k: string) => { const p = periodOf(k, T); return [p.from, p.to, p.n, p.prevFrom, p.prevTo, p.name]; };

describe('periodOf', () => {
  it('one day against the same day of the week before; more days against the same number right before', () => {
    expect(range('today')).toEqual([T, T, 1, '2026-12-10', '2026-12-10', 'Today']);
    expect(range('yesterday')).toEqual(['2026-12-16', '2026-12-16', 1, '2026-12-09', '2026-12-09', 'Yesterday']);
    expect(range('7d')).toEqual(['2026-12-11', T, 7, '2026-12-04', '2026-12-10', 'Last 7 days']);
    expect(range('30d')).toEqual(['2026-11-18', T, 30, '2026-10-19', '2026-11-17', 'Last 30 days']);
    expect(range('month')).toEqual(['2026-12-01', T, 17, '2026-11-14', '2026-11-30', 'This month']);
  });
  it('dates picked in the calendar: never after today, and a usual period gets its name', () => {
    expect(range('2026-12-02..2026-12-04')).toEqual(['2026-12-02', '2026-12-04', 3, '2026-11-29', '2026-12-01', 'Dec 2 – Dec 4']);
    expect(range('2026-12-15..2026-12-30').slice(0, 2)).toEqual(['2026-12-15', T]);
    expect(periodOf(`${T}..${T}`, T).key).toBe('today');
    expect(range('nonsense')[5]).toBe('Today');
  });
  it('moves by its own length', () => {
    expect(movePeriod(periodOf('7d', T), -1)).toBe('2026-12-04..2026-12-10');
    expect(periodOf(movePeriod(periodOf(movePeriod(periodOf('7d', T), -1), T), 1), T).key).toBe('7d');
  });
  it('counts 7 days across the change of hour (Nov 1, 2026)', () => { expect(periodOf('2026-10-29..2026-11-04', T).n).toBe(7); });
});
it('a report of several days adds them, and lists the results most first', () => {
  const at = (d: string, out: string) => ({ rep: 'may', at: d + 'T10:00', connect: out !== 'Left VM', lead: false, out });
  const rs = [at('2026-12-10', 'Left VM'), at('2026-12-11', 'Left VM'), at('2026-12-14', 'Undecided'), at('2026-12-17', 'Left VM')];
  const src: CallSource = { name: 't', calls: (f, t) => rs.filter(r => r.at.slice(0, 10) >= f && r.at.slice(0, 10) <= t) };
  const r = dailyReport(src, T, ['may' as never], '2026-12-11');
  expect([r.team.m.calls, r.team.m.connects, r.team.prev.calls]).toEqual([3, 1, 1]);
  expect(resultsReport(src, T, '2026-12-11')).toEqual([{ out: 'Left VM', n: 2 }, { out: 'Undecided', n: 1 }]);
});
