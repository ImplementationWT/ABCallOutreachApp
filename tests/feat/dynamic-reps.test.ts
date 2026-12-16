/* feat/dynamic-reps: no rep is fixed in the code. The reps come from the `reps` collection: a rep
 * added there (a user given the Sales rep role, lib/db/reps.ts) is allocated contacts from the pool
 * like any other; a rep marked inactive gets nothing and leaves the lists, keeping their history. */
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { beforeEach, describe, expect, it } from 'vitest';
import { CALLS, DAY, PEO, REPS, dailyReport, initialsOf, isRep, listOf, nameOf, setPeople, setToday, startNewDay, type Doc } from '../../lib/domain';
import { DAY0, ct, load, prop } from '../sprint18/fixture';

const rep = (id: string, n: string, active = true): Doc => ({ _id: id, n, i: initialsOf(n), c: 'g', r: 'Sales rep', rep: true, active });
const manager: Doc = { _id: 'mgr1', n: 'Some Manager', i: 'SM', c: '', r: 'Manager' };
const world = (reps: Doc[], campReps: string[]) => load({
  props: [1, 2, 3, 4].map(i => prop(`P-${i}`, 'pp')),
  contacts: [1, 2, 3, 4].map(i => ct(`C-${i}`, `P-${i}`)),
  campaigns: [{ _id: 'C-1', status: 'active', auds: ['pp'], reps: campReps, goal: 1, pos: 0 }],
  reps: [...reps, manager],
});
beforeEach(() => setToday(DAY0));

describe('reps from the database', () => {
  it('the reps are whoever the collection says: a new rep is a rep of the engine', () => {
    world([rep('jdoe', 'Jane Doe'), rep('asmith', 'Al Smith')], ['jdoe', 'asmith']);
    expect(REPS).toEqual(['jdoe', 'asmith']);
    expect(isRep('mgr1')).toBe(false);
    expect(Object.keys(DAY).sort()).toEqual(['asmith', 'jdoe']);
  });
  it('a new rep in an active campaign gets contacts from the pool at the next allocation', () => {
    world([rep('jdoe', 'Jane Doe')], ['jdoe']);
    startNewDay();
    expect(listOf('jdoe').map(c => c.k).sort()).toEqual(['C-1', 'C-2', 'C-3', 'C-4']);
  });
  it('an inactive rep gets nothing, even if still in a campaign, and is not in the lists', () => {
    world([rep('jdoe', 'Jane Doe'), rep('old', 'Old Rep', false)], ['jdoe', 'old']);
    startNewDay();
    expect(REPS).toEqual(['jdoe']);
    expect(DAY.old).toBeUndefined();
    expect(listOf('jdoe')).toHaveLength(4);
    // Their name stays for the history
    expect(nameOf('old')).toBe('Old Rep');
  });
  it('a rep who no longer works still counts in the report of a day they called', () => {
    world([rep('jdoe', 'Jane Doe'), rep('old', 'Old Rep', false)], ['jdoe']);
    CALLS.push({ id: 1, ct: 'C-1', rep: 'old', at: '2026-10-30T10:00', out: 'Left VM', note: '', ph: '' });
    const src = { name: 'test', calls: (a: string, b: string) => CALLS.filter(x => x.at.slice(0, 10) >= a && x.at.slice(0, 10) <= b).map(x => ({ rep: x.rep, at: x.at, connect: false, lead: false })) };
    expect(dailyReport(src, '2026-10-30').reps.map(r => r.rep)).toEqual(['jdoe', 'old']);
    expect(dailyReport(src, '2026-11-02').reps.map(r => r.rep)).toEqual(['jdoe']);
  });
  it('an unknown person (deleted) shows its key instead of breaking a screen', () => {
    setPeople({});
    expect(nameOf('ghost')).toBe('ghost');
    expect(PEO).toEqual({});
    expect(REPS).toEqual([]);
  });
});

/* The guard: no rep name or key in the app's code. The demo's team lives only in lib/domain/demo.ts
 * (and the demo world and walkthrough that use it). */
describe('no rep fixed in the code', () => {
  const DEMO = ['lib/domain/demo.ts', 'lib/domain/world.ts', 'lib/domain/tour.ts'];
  const files = (d: string): string[] => readdirSync(d).flatMap(f => { const p = join(d, f); return statSync(p).isDirectory() ? files(p) : /\.(ts|tsx|mts)$/.test(f) ? [p] : []; });
  const root = join(__dirname, '..', '..');
  const code = ['lib', 'components', 'app', 'scripts'].flatMap(d => files(join(root, d))).filter(f => !DEMO.some(x => f.replaceAll('\\', '/').endsWith(x)));
  it.each([['rep keys', /['"`](may|dan|pri)['"`]\s*[,\])}]/], ['rep names', /\b(Maya Torres|Daniel Brooks|Priya Shah|Maya|Priya)\b/], ['fixed rep lists', /\b(REP_PEOPLE|PEOPLE)\s*=\s*\[|RepKey\s*=\s*'/]])('%s', (_, re) => {
    const hits = code.flatMap(f => readFileSync(f, 'utf8').split('\n').map((l, i) => re.test(l) ? `${f.slice(root.length + 1)}:${i + 1}: ${l.trim().slice(0, 100)}` : '').filter(Boolean));
    expect(hits).toEqual([]);
  });
});
