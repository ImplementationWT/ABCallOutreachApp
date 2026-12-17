/* feat/andrew-feedback: audiences with filters, percentages by rep, one wrong number, shared phones,
 * who is already in monday, the daily emails and the report by audience. */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  AUDIENCES, C, CALLS, CFG, DAY, P, applyMonday, audienceError, audienceReport, audienceSplit, appCallSource, countAudiences, elig, filterText, fromDocs, inAudience, initiatives,
  emptyReason, fromPct, listMail, listOf, mailRules, markWrong, profileError, profileOf, reassignOpen, requestMore, saveOutcome, setToday, startAlloc, startNewDay, summaryMail, toDocs,
  type Audience, type Cond, type ContactDoc, type Doc, type PropertyDoc, type RepProfile, type Snapshot,
} from '../../lib/domain';
import { itemOf, readBoard } from '../../lib/db/monday';
import { DAY0, TODAY0, ct, load, prop, started } from '../sprint18/fixture';

vi.mock('server-only', () => ({}));

const json = <T,>(x: T) => JSON.parse(JSON.stringify(x)) as T;
const cond = (f: string, op: string, ...v: string[]): Cond => ({ f, op, v });
const aud = (k: string, any: Cond[][], o: Partial<Audience> = {}) => { const { k: _id, ...a } = { k, n: k, ini: 'Fire Rebuild', any, active: true, ...o }; return { _id, ...a } as unknown as Doc; };
const zone = (z: string) => [[cond('zone', 'is', z)]];
const camp = (auds: string[], reps = ['may'], status = 'active', id = 'C-1'): Doc => ({ _id: id, status, auds, reps, goal: 1, pos: 0 });
/** P1 to P5 in the order given; the rest, unassigned. */
const prof = (pct: Record<string, number>, o: Partial<RepProfile> = {}): RepProfile => { const l = Object.entries(pct); return { cap: 200, batch: 50, priorities: [0, 1, 2, 3, 4].map(i => l[i] ? { aud: l[i][0], pct: l[i][1] } : { aud: null, pct: 0 }), on: true, ...o }; };

type W = { props: PropertyDoc[]; contacts: ContactDoc[]; auds?: Doc[]; campaigns?: Doc[]; reps?: Record<string, RepProfile>; phones?: Record<string, string[]>; workdays?: Doc[] };
/** Loads a world with its own audiences and rep profiles. */
function world(w: W) {
  const s: Snapshot = json(load({ props: w.props, contacts: w.contacts, campaigns: w.campaigns, workdays: w.workdays, rules: { first: 200, more: 100, scale: 1, ...(w.reps ? { reps: w.reps } : {}) } }));
  if (w.auds) s.audiences = w.auds.map((a, pos) => ({ ...a, pos }));
  for (const [c, ns] of Object.entries(w.phones ?? {})) s.phone_numbers = [...s.phone_numbers.filter(p => p.ct !== c), ...ns.map((n, idx) => ({ _id: `${c}#${idx}`, ct: c, idx, n, st: 'untested' }))];
  fromDocs(s);
}
/** `n` properties with one contact each, in a zone. */
const many = (z: string, n: number) => ({ props: Array.from({ length: n }, (_, i) => prop(`P-${z}${i}`, z)), contacts: Array.from({ length: n }, (_, i) => ct(`C-${z}${i}`, `P-${z}${i}`)) });
const join3 = (...xs: ReturnType<typeof many>[]) => ({ props: xs.flatMap(x => x.props), contacts: xs.flatMap(x => x.contacts) });
/** How many contacts of the rep's list came from each audience. */
const mix = (rep: string) => listOf(rep).reduce<Record<string, number>>((a, c) => { const k = c.res?.aud ?? 'own'; a[k] = (a[k] || 0) + 1; return a; }, {});
const document = (rep: string) => { for (const k of DAY[rep].list) DAY[rep].done[k] ??= 1; };
beforeEach(() => setToday(DAY0));

describe('audiences', () => {
  it('a database without audiences gets the four zones, with the keys the campaigns use', () => {
    const s = json(load({ props: [], contacts: [] }));
    delete (s as Partial<Snapshot>).audiences;
    fromDocs(s);
    expect(AUDIENCES.map(a => a.k)).toEqual(['pp', 'sm', 'mb', 'ad']);
    expect(initiatives()).toEqual(['Fire Rebuild', 'Construction Intent Signals', 'Referral & Brand', 'Acquisition']);
  });
  it('AND inside a group, OR between groups; the count follows the data', () => {
    const any = [[cond('zone', 'is', 'pp'), cond('permit', 'is', 'Permit Issued'), cond('started', 'is', 'No')], [cond('zone', 'is', 'mb')]];
    world({ props: [prop('P-1', 'pp', { permit: 'Permit Issued' }), prop('P-2', 'pp'), prop('P-3', 'mb')], contacts: [ct('C-1', 'P-1'), ct('C-2', 'P-2'), ct('C-3', 'P-3', { dnc: true })], auds: [aud('A', any)] });
    expect(['C-1', 'C-2', 'C-3'].map(k => inAudience(AUDIENCES[0], C(k)))).toEqual([true, false, true]);
    expect(countAudiences(AUDIENCES).A).toEqual({ all: 2, ok: 1 });
    P('P-2').permit = 'Permit Issued';
    expect(countAudiences(AUDIENCES).A).toEqual({ all: 3, ok: 2 });
  });
  it.each<[string, Cond, Partial<PropertyDoc>, boolean]>([
    ['sold after', cond('purchaseDate', 'after', '2025-01-07'), { purchaseDate: '2025-03-01' }, true],
    ['sold before', cond('purchaseDate', 'before', '2025-01-07'), { purchaseDate: '2025-03-01' }, false],
    ['in the last 30 days', cond('permitDate', 'last', '30'), { permitDate: '2026-10-20' }, true],
    ['older than 30 days', cond('permitDate', 'last', '30'), { permitDate: '2026-09-01' }, false],
    ['price above', cond('purchaseAmount', 'gt', '3000000'), { purchaseAmount: 3500000 }, true],
    ['no price is not below', cond('purchaseAmount', 'lt', '3000000'), { purchaseAmount: null }, false],
    ['contains, any case', cond('addr', 'has', 'MESA'), { addr: '1 Mesa Vista Ct' }, true],
    ['does not contain', cond('addr', 'hasnt', 'mesa'), { addr: '1 Mesa Vista Ct' }, false],
    ['is empty', cond('zip', 'empty'), {}, true],
    ['none of', cond('permit', 'not', 'None', 'Plans Submitted'), { permit: 'Permit Issued' }, true],
  ])('%s', (_, x, p, want) => {
    world({ props: [prop('P-1', 'pp', p)], contacts: [ct('C-1', 'P-1')] });
    expect(inAudience({ any: [[x]] }, C('C-1'))).toBe(want);
  });
  it('"never called" is one more result', () => {
    world({ props: [prop('P-1', 'pp'), prop('P-2', 'pp')], contacts: [ct('C-1', 'P-1'), ct('C-2', 'P-2', { out: 'Left VM' })] });
    expect(['C-1', 'C-2'].map(k => inAudience({ any: [[cond('out', 'is', '', 'Hung Up')]] }, C(k)))).toEqual([true, false]);
  });
  it('an incomplete filter is not saved', () => {
    const a = { n: 'X', ini: 'Acquisition', any: zone('pp') };
    expect(audienceError(a)).toBeNull();
    expect(audienceError({ ...a, n: ' ' })).toMatch(/name/);
    expect(audienceError({ ...a, any: [[cond('zone', 'is')]] })).toMatch(/needs a value/);
    expect(audienceError({ ...a, any: [[]] })).toMatch(/at least one/);
    expect(audienceError({ ...a, any: [[cond('att', 'gt', 'many')]] })).toMatch(/number/);
    expect(audienceError({ ...a, any: [[cond('nope', 'is', 'x')]] })).not.toBeNull();
    expect(filterText({ any: [[cond('zone', 'is', 'mb'), cond('zip', 'filled')]] })).toBe('Geographic area is any of Malibu and ZIP is not empty');
  });
  it('a campaign takes the contacts of its audience, also when it is not a zone', () => {
    world({ props: [prop('P-1', 'pp', { cashBuyer: true }), prop('P-2', 'mb')], contacts: [ct('C-1', 'P-1'), ct('C-2', 'P-2')], auds: [aud('CASH', [[cond('cashBuyer', 'is', 'Yes')]])], campaigns: [camp(['CASH'])] });
    startNewDay();
    expect(listOf('may').map(c => c.k)).toEqual(['C-1']);
  });
  it('an inactive audience assigns nobody', () => {
    world({ ...many('pp', 2), auds: [aud('A', zone('pp'), { active: false })], campaigns: [camp(['A'])] });
    startNewDay();
    expect(listOf('may')).toEqual([]);
  });
});

describe('priorities by rep', () => {
  const abc = [aud('A', zone('pp')), aud('B', zone('mb')), aud('X', zone('ad'))];
  const c3 = [camp(['A', 'B', 'X'])];
  const followUps = (z: string, n: number, o: object = {}) => { const w = many(z, n); w.contacts = w.contacts.map(c => ({ ...c, out: 'Follow Up', rep: 'may', nextAt: TODAY0, lastAt: '2026-10-28T10:00', att: 1, ...o })); return w; };
  const pris = (rep: string) => listOf(rep).map(c => c.res?.pri ?? 'own');
  it('what cannot be saved: not 100%, an audience twice, a percentage without audience, another campaign’s', () => {
    const p = prof({ A: 50, B: 50 }), slots = (...l: [string | null, number][]) => ({ ...p, priorities: [0, 1, 2, 3, 4].map(i => ({ aud: l[i]?.[0] ?? null, pct: l[i]?.[1] ?? 0 })) });
    expect(profileError(p)).toBeNull();
    expect(profileError(p, ['A', 'B'])).toBeNull();
    expect(profileError(prof({ A: 50, B: 40 }))).toBe('Total is 90%, it must be 100%');
    expect(profileError(slots(['A', 50], ['A', 50]))).toBe('A is in two priorities');
    expect(profileError(slots(['A', 80], [null, 20]))).toBe('P2 has 20% but no audience');
    expect(profileError(p, ['A'])).toBe('B is not in this rep’s campaigns');
    expect(profileError(slots(['A', 150], ['B', -50]))).toMatch(/whole number/);
    expect(profileError(slots(['A', 33.5], ['B', 66.5]))).toMatch(/whole number/);
    expect(profileError({ ...p, priorities: p.priorities.slice(0, 4) })).toMatch(/five/);
    expect(profileError(prof({ A: 100 }, { batch: 20 }))).toMatch(/25 to 50/);
    world({ ...many('pp', 1), auds: abc, campaigns: c3, reps: { may: prof({ A: 90 }) } });
    expect(profileOf('may')).toBeNull(); // stored as active with a wrong total
  });
  it('40 / 30 / 20 / 10 / 0 gives 40, 30, 20 and 10 of every 100, called from P1 to P5', () => {
    const five = [...abc, aud('S', zone('sm')), aud('Z', [[cond('started', 'is', 'Yes')]])];
    world({ ...join3(many('pp', 90), many('mb', 90), many('ad', 90), many('sm', 90)), auds: five, campaigns: [camp(['A', 'B', 'X', 'S', 'Z'])], reps: { may: prof({ A: 40, B: 30, X: 20, S: 10, Z: 0 }, { cap: 100 }) } });
    startNewDay();
    expect(mix('may')).toEqual({ A: 20, B: 15, X: 10, S: 5 });
    expect(pris('may')).toEqual([...pris('may')].sort());
    document('may'); requestMore('may');
    expect(mix('may')).toEqual({ A: 40, B: 30, X: 20, S: 10 });
  });
  it('Andrew’s example: 200 a day, 20 callbacks, then 90, 45 and 45, in batches of 50', () => {
    world({ ...join3(followUps('sm', 20), many('pp', 150), many('mb', 150), many('ad', 150)), auds: abc, campaigns: c3, reps: { may: prof({ A: 50, B: 25, X: 25 }) } });
    startNewDay();
    expect(listOf('may')).toHaveLength(50);
    expect(pris('may').slice(0, 21)).toEqual([...Array(20).fill('own'), 'P1']);
    expect(requestMore('may')).toMatchObject({ ok: false, n: 50 });
    for (const n of [50, 50, 50]) { document('may'); expect(requestMore('may')).toEqual({ ok: true, n }); }
    expect(mix('may')).toEqual({ own: 20, A: 90, B: 45, X: 45 });
    document('may');
    expect(requestMore('may')).toEqual({ ok: true, n: 0, cap: 200 });
  });
  it('the callbacks can pass the capacity; then nothing else is added', () => {
    world({ ...join3(followUps('sm', 60), many('pp', 10)), auds: abc, campaigns: c3, reps: { may: prof({ A: 100 }, { cap: 40 }) } });
    startNewDay();
    expect(mix('may')).toEqual({ own: 60 });
  });
  it('callbacks and undecided go before P1, only to their rep, and it does not matter that the permit is issued', () => {
    const own = join3(followUps('pp', 1), followUps('mb', 1, { out: 'Undecided', nextAt: '2026-10-30' }));
    own.props[1].permit = 'Permit Issued';
    world({ ...join3(own, many('ad', 3)), auds: abc, campaigns: [camp(['A', 'B', 'X'], ['may', 'dan'])], reps: { may: prof({ X: 100 }), dan: prof({ A: 50, B: 50 }) } });
    startNewDay();
    expect(DAY.may.list).toEqual(['C-pp0', 'C-mb0', 'C-ad0', 'C-ad1', 'C-ad2']);
    expect(DAY.dan.list).toEqual([]);
  });
  it('the callback goes before someone never called in the same property', () => {
    const w = followUps('pp', 1);
    world({ props: w.props, contacts: [ct('C-0', 'P-pp0'), ...w.contacts], auds: abc, campaigns: c3, reps: { may: prof({ B: 60, A: 40 }) } });
    startNewDay();
    expect(listOf('may').map(c => [c.k, c.res?.pri])).toEqual([['C-pp0', undefined], ['C-0', 'P2']]);
  });
  it('when P1 runs out its share goes to P2 and then the next ones; never to one at 0% or unassigned', () => {
    const run = (a: number, b: number) => { world({ ...join3(many('pp', a), many('mb', b), many('ad', 60), many('sm', 60)), auds: [...abc, aud('S', zone('sm'))], campaigns: [camp(['A', 'B', 'X', 'S'])], reps: { may: prof({ A: 50, B: 30, X: 20, S: 0 }, { cap: 50 }) } }); startNewDay(); return mix('may'); };
    expect(run(60, 60)).toEqual({ A: 25, B: 15, X: 10 });
    expect(run(5, 60)).toEqual({ A: 5, B: 35, X: 10 });
    expect(run(5, 18)).toEqual({ A: 5, B: 18, X: 27 });
    world({ ...join3(many('pp', 3), many('sm', 60)), auds: [...abc, aud('S', zone('sm'))], campaigns: [camp(['A', 'B', 'X', 'S'])], reps: { may: prof({ A: 50, B: 50, S: 0 }) } });
    startNewDay();
    expect(mix('may')).toEqual({ A: 3 });
  });
  it('a later priority that runs out gives its share to P1 first', () => {
    world({ ...join3(many('pp', 60), many('mb', 60), many('ad', 2)), auds: abc, campaigns: c3, reps: { may: prof({ A: 40, B: 40, X: 20 }, { cap: 50 }) } });
    startNewDay();
    expect(mix('may')).toEqual({ A: 28, B: 20, X: 2 });
  });
  it('a paused campaign stops its audience and its share goes to the others', () => {
    world({ ...join3(many('pp', 40), many('mb', 40)), auds: abc, campaigns: [camp(['A'], ['may'], 'paused'), camp(['B'], ['may'], 'active', 'C-2')], reps: { may: prof({ A: 50, B: 50 }, { cap: 25, batch: 25 }) } });
    startNewDay();
    expect(mix('may')).toEqual({ B: 25 });
  });
  it('each rep has their own mix and a contact is in one list; a rep without priorities only gets callbacks', () => {
    const w = join3(many('pp', 60), many('mb', 60), followUps('sm', 2, { rep: 'pri' }));
    world({ ...w, auds: abc, campaigns: [camp(['A', 'B'], ['may', 'dan', 'pri'])], reps: { may: prof({ A: 100 }, { batch: 25 }), dan: prof({ A: 20, B: 80 }, { batch: 25 }) } });
    startNewDay();
    expect(mix('may')).toEqual({ A: 25 });
    expect(mix('dan')).toEqual({ A: 5, B: 20 });
    expect(mix('pri')).toEqual({ own: 2 });
    const all = ['may', 'dan', 'pri'].flatMap(r => DAY[r].list);
    expect(new Set(all).size).toBe(all.length);
    document('pri');
    expect(requestMore('pri')).toEqual({ ok: true, n: 0 });
  });
  it('a rep without priorities and without callbacks is told why', () => {
    world({ ...many('pp', 5), auds: abc, campaigns: c3, reps: {} });
    startNewDay();
    expect(emptyReason('may')?.k).toBe('noprio');
  });
  it('inside a priority: never called first, then the oldest attempt; the permit does not matter; a property goes with its best contact', () => {
    const vm = (d: string) => ({ out: 'Left VM', lastAt: `${d}T10:00`, att: 1 });
    world({
      props: [prop('P-1', 'pp', { permit: 'Permit Issued' }), prop('P-2', 'pp'), prop('P-3', 'pp'), prop('P-4', 'pp')],
      contacts: [ct('C-1', 'P-1', vm('2026-10-20')), ct('C-2', 'P-2', vm('2026-10-01')), ct('C-3', 'P-3'), ct('C-4', 'P-4', vm('2026-10-25')), ct('C-5', 'P-4')],
      auds: abc, campaigns: c3, reps: { may: prof({ A: 100 }) },
    });
    startNewDay();
    expect(DAY.may.list).toEqual(['C-3', 'C-5', 'C-4', 'C-2', 'C-1']);
  });
  it('the priority and the audience of each reservation are kept in the database', () => {
    world({ ...many('pp', 2), auds: abc, campaigns: c3, reps: { may: prof({ B: 40, A: 60 }) } });
    startAlloc('may');
    const d = json(toDocs());
    expect(d.reservations.map(r => [r.aud, r.pri])).toEqual([['A', 'P2'], ['A', 'P2']]);
    fromDocs(d);
    expect(C('C-pp0').res).toEqual({ rep: 'may', date: TODAY0, aud: 'A', pri: 'P2' });
  });
  it('Reassign: the contact takes the priority the new rep has for its audience', () => {
    world({ ...many('pp', 2), auds: abc, campaigns: [camp(['A', 'B'], ['may', 'dan'])], reps: { may: prof({ A: 100 }), dan: prof({ B: 70, A: 30 }, { cap: 1 }) } });
    startAlloc('may');
    reassignOpen('may', 'dan', 1);
    expect(listOf('dan').map(c => c.res)).toEqual([{ rep: 'dan', date: TODAY0, aud: 'A', pri: 'P2' }]);
  });
  it('a contact in several audiences has a main one and the others', () => {
    world({ ...many('pp', 1), auds: [aud('A', zone('pp')), aud('B', [[cond('started', 'is', 'No')]])], campaigns: [camp(['A', 'B'])], reps: { may: prof({ A: 0, B: 100 }) } });
    expect(audienceSplit(C('C-pp0')).main?.k).toBe('A');
    startNewDay();
    const s = audienceSplit(C('C-pp0'));
    expect([s.main?.k, s.others.map(a => a.k)]).toEqual(['B', ['A']]);
  });
  it('a profile from before: the largest percentage is P1; more than five audiences or a wrong total are not active', () => {
    const old = (pct: Record<string, number>, on = true) => fromPct({ cap: 150, batch: 25, pct, on });
    const ok = old({ A: 20, B: 50, X: 30, S: 0 });
    expect(ok).toEqual({ note: null, profile: { cap: 150, batch: 25, on: true, priorities: [{ aud: 'B', pct: 50 }, { aud: 'X', pct: 30 }, { aud: 'A', pct: 20 }, { aud: null, pct: 0 }, { aud: null, pct: 0 }] } });
    expect(old({ A: 100 }, false).profile.on).toBe(false);
    const six = old({ a: 30, b: 20, c: 20, d: 10, e: 10, f: 10 });
    expect([six.profile.on, six.note]).toEqual([false, '6 audiences with a percentage, only the first five fit: not active']);
    expect(old({ A: 90 })).toMatchObject({ profile: { on: false }, note: 'Total is 90%, it must be 100%: not active' });
  });
  it('8,000 contacts and 200 a day for three reps: the day is given out in about 3 seconds', () => {
    const reps = ['may', 'dan', 'pri'], each = prof({ A: 50, B: 30, X: 20 });
    world({ ...join3(many('pp', 4000), many('mb', 2000), many('ad', 2000)), auds: abc, campaigns: [camp(['A', 'B', 'X'], reps)], reps: { may: each, dan: each, pri: each } });
    const t = Date.now();
    startNewDay();
    const morning = Date.now() - t;
    for (const r of reps) for (let i = 0; i < 3; i++) { document(r); requestMore(r); }
    console.log(`8,000 contacts: morning ${morning} ms, the whole day ${Date.now() - t} ms`);
    for (const r of reps) expect(mix(r)).toEqual({ A: 100, B: 60, X: 40 });
    expect(morning).toBeLessThan(6000); // generous: shared CI machines are slower
  }, 60_000);
});

describe('phones', () => {
  it('one wrong number: only that one is marked, the contact stays in the list, and it is not an attempt', () => {
    world({ props: [prop('P-1', 'pp')], contacts: [ct('C-1', 'P-1')], phones: { 'C-1': ['(310) 555-0001', '(310) 555-0002'] } });
    startNewDay();
    expect(markWrong(C('C-1'), 'may', 0, true)).toBeNull();
    const c = C('C-1');
    expect(c.phones.map(p => p.st)).toEqual(['bad', 'untested']);
    expect([c.att, c.out, c.nextAt]).toEqual([0, null, null]);
    expect(CALLS.at(-1)).toMatchObject({ ct: 'C-1', out: 'Wrong Number', ph: '(310) 555-0001' });
    const somebody = ['may', 'dan', 'pri'].find(r => DAY[r].list.includes('C-1'))!;
    expect(DAY[somebody].done['C-1']).toBeUndefined();
    // the last number is closed with the result, not from here
    expect(markWrong(c, 'may', 1, true)).toMatch(/only number left/);
    expect(c.phones[1].st).toBe('untested');
  });
  it('not called: marked, without a call in the log', () => {
    world({ props: [prop('P-1', 'pp')], contacts: [ct('C-1', 'P-1')], phones: { 'C-1': ['(310) 555-0001', '(310) 555-0002'] } });
    markWrong(C('C-1'), 'may', 1, false);
    expect(CALLS).toHaveLength(0);
  });
  const shared = () => world({ props: [prop('P-1', 'pp'), prop('P-2', 'pp')], contacts: [ct('C-1', 'P-1'), ct('C-2', 'P-2')], phones: { 'C-1': ['(310) 555-0001'], 'C-2': ['310-555-0001'] } });
  it('two people with the same phone: only one is in a list each day', () => {
    shared(); startNewDay();
    expect(['may', 'dan', 'pri'].flatMap(r => DAY[r].list)).toHaveLength(1);
  });
  it('a number marked wrong does not link them', () => {
    shared(); C('C-2').phones[0].st = 'bad'; C('C-2').phones.push({ n: '(310) 555-0009', st: 'untested' }); startNewDay();
    expect(['may', 'dan', 'pri'].flatMap(r => DAY[r].list)).toHaveLength(2);
  });
  it('Do Not Contact also takes out whoever has the same phone', () => {
    shared(); DAY.may.list.push('C-1'); saveOutcome('C-1', 'may', 'Do Not Contact', '');
    expect(elig(C('C-2'))).toMatchObject({ ok: false, k: 'dnc' });
    expect(C('C-2').stop?.why).toMatch(/Same phone as C-1/);
  });
});

describe('already with sales', () => {
  const two = (): W => ({ props: [prop('P-1', 'pp'), prop('P-2', 'pp'), prop('P-3', 'pp', { addr: '123 Main Street' })], contacts: [ct('C-1', 'P-1', { props: ['P-1', 'P-2'], email: 'Jo@x.com' }), ct('C-3', 'P-3')], phones: { 'C-1': ['(310) 555-0001'], 'C-3': ['(310) 555-0003'] } });
  it('a lead takes the person out of the lists for their other properties too', () => {
    world({ ...two(), workdays: started() }); DAY.may.list.push('C-1');
    expect(elig(C('C-1@P-2')).ok).toBe(true);
    saveOutcome('C-1', 'may', 'Interested', '');
    expect(elig(C('C-1@P-2'))).toMatchObject({ ok: false, k: 'lead' });
    fromDocs(json(toDocs()));
    expect(elig(C('C-1@P-2')).ok).toBe(false);
  });
  const item = (o: object) => ({ board: 'Active Leads', name: 'Somebody', phones: [], emails: [], addrs: [], ...o });
  it('matches by phone, email or street line, and unmarks who is not in monday any more', () => {
    world(two());
    expect(applyMonday([item({ phones: ['13105550001'] }), item({ board: 'Deals', name: '123 Main St, Pacific Palisades, CA 90272' })])).toMatchObject({ props: 1, people: 1 });
    expect(elig(C('C-1@P-2'))).toMatchObject({ k: 'pipe', why: 'Already in AB’s sales pipeline: Active Leads: Somebody' });
    expect(elig(C('C-3'))).toMatchObject({ k: 'pipe' });
    applyMonday([item({ emails: ['jo@X.com'] })]);
    expect([elig(C('C-1')).k, elig(C('C-3')).ok]).toEqual(['pipe', true]);
    applyMonday([item({ name: 'C-1' })]); // the same name is not enough
    expect(elig(C('C-1')).ok).toBe(true);
  });
  it('who was already in a list, not called yet, leaves it', () => {
    world(two()); startNewDay();
    const has = () => ['may', 'dan', 'pri'].some(r => DAY[r].list.includes('C-3'));
    expect(has()).toBe(true);
    expect(applyMonday([item({ phones: ['3105550003'] })]).left).toBe(1);
    expect([has(), C('C-3').res]).toEqual([false, null]);
  });
  it('reads an item’s own columns and its related contact, page by page', async () => {
    const x = itemOf('Deals', { name: '1 A St', column_values: [{ id: 'deal_contact', type: 'board_relation', text: null, linked_items: [{ name: 'Jo', column_values: [{ id: 'contact_phone', text: '13105550001' }, { id: 'contact_email', text: 'jo@x.com' }] }] }, { id: 'e', type: 'email', text: 'Work - al@x.com' }, { id: 's', type: 'status', text: '310' }] });
    expect(x).toEqual({ board: 'Deals', name: '1 A St', phones: ['13105550001'], emails: ['jo@x.com', 'al@x.com'], addrs: [] });
    const real = globalThis.fetch, it1 = { name: 'one', column_values: [] }, it2 = { name: 'two', column_values: [] };
    const pages = [{ data: { boards: [{ name: 'Deals', items_page: { cursor: 'c1', items: [it1] } }] } }, { data: { next_items_page: { cursor: null, items: [it2] } } }, { errors: [{ message: 'Not authorized' }] }];
    globalThis.fetch = (async () => new Response(JSON.stringify(pages.shift()))) as typeof fetch;
    try {
      expect((await readBoard('t', '1')).map(i => i.name)).toEqual(['one', 'two']);
      await expect(readBoard('t', '1')).rejects.toThrow('Not authorized');
    } finally { globalThis.fetch = real; }
  });
});

describe('daily emails and reports', () => {
  it('both emails are off until they are turned on', () => {
    world({ props: [], contacts: [] });
    expect(mailRules()).toEqual({ summary: false, lists: false, to: [] });
    CFG.mail = { summary: true, lists: false, to: ['a@x.com'] };
    expect(mailRules().summary).toBe(true);
  });
  it('the summary has Calls Made, Connects and New Leads by rep and for the team', () => {
    world({ ...many('pp', 3), workdays: started() });
    DAY.may.list.push('C-pp0', 'C-pp1', 'C-pp2');
    saveOutcome('C-pp0', 'may', 'Left VM', ''); saveOutcome('C-pp1', 'may', 'Interested', ''); saveOutcome('C-pp2', 'may', 'Undecided', '');
    const m = summaryMail(['a@x.com', 'b@x.com'], 'https://app');
    expect(m.to).toBe('a@x.com, b@x.com');
    expect(m.subject).toBe('Call Outreach, Mon, Nov 2: 3 calls, 2 connects, 1 new leads');
    expect(m.html.replace(/<[^>]+>/g, '|').replace(/\|+/g, '|')).toContain('Team|3|2|1');
  });
  it('the rep’s list: callbacks first, with the phone and the audience, and the data escaped', () => {
    const w = many('pp', 2);
    w.contacts[0].n = '<b>Eve</b>';
    w.contacts[1] = { ...w.contacts[1], out: 'Follow Up', rep: 'may', nextAt: TODAY0, fuAt: `${TODAY0}T14:00`, att: 1, lastAt: '2026-10-30T10:00' };
    world({ ...w, campaigns: [camp(['pp'])] }); startNewDay();
    const m = listMail('may', 'm@x.com', 'https://app');
    expect(m.subject).toBe('Your call list, Mon, Nov 2: 2 contacts');
    expect(m.html).toContain('&lt;b&gt;Eve'); expect(m.html).not.toContain('<b>Eve');
    expect(m.html.indexOf('Call back at 2:00 PM')).toBeLessThan(m.html.indexOf('Eve'));
    expect(m.html).toContain('Pacific Palisades'); expect(m.html).toContain('(310) 555-');
  });
  it('by initiative and audience; the saved audience of a call wins over today’s filters', () => {
    world({ ...join3(many('pp', 2), many('mb', 1)), auds: [aud('A', zone('pp')), aud('B', zone('sm'), { ini: 'Acquisition' })], workdays: started() });
    DAY.may.list.push('C-pp0', 'C-pp1', 'C-mb0');
    for (const k of ['C-pp0', 'C-pp1', 'C-mb0']) saveOutcome(k, 'may', k === 'C-pp0' ? 'Interested' : 'Left VM', '');
    CALLS.find(x => x.ct === 'C-pp1')!.aud = 'B';
    expect(audienceReport(appCallSource, TODAY0).map(r => [r.ini, r.m.calls, r.m.leads])).toEqual([['Fire Rebuild', 1, 1], ['Acquisition', 1, 0], ['', 1, 0]]);
  });
  it('the n8n workflow: Pacific time, inactive, without secrets', () => {
    const raw = readFileSync(join(__dirname, '../../integrations/n8n/daily-jobs.json'), 'utf8'), w = JSON.parse(raw);
    expect([w.active, w.settings.timezone]).toEqual([false, 'America/Los_Angeles']);
    const cron = (n: string) => w.nodes.find((x: { name: string }) => x.name === n).parameters.rule.interval[0].expression;
    expect([cron('7:30 AM'), cron('7:00 PM')]).toEqual(['30 7 * * 1-6', '0 19 * * 1-6']);
    expect(raw).toContain('PASTE_THE_SHARED_SECRET_HERE');
    expect(w.nodes.some((n: { credentials?: unknown }) => n.credentials)).toBe(false);
  });
});
