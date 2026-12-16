/* ===== ASSIGNMENT ENGINE ===== (artifact/app.html)
 * Also holds pastCall/nextFor (from PROPERTIES AND CONTACTS), effectsOf/saveOutcome and dupCheck
 * (from OUTREACH MANAGER), so the domain has no DOM and no import cycles.
 */
import { audBy, byOrder, inAudience, type Audience } from './audiences';
import { audsOf, campsOf } from './campaigns';
import { OUT, OUTK, PRANK, ST_RANK, isLeadOut, isNoOut, type Pri, type Status } from './catalogs';
import { C, CALLS, CTS, LEADS, P, SEQ, ctsOf, samePhone, slotsOf, syncLog, type Call, type Contact, type Property } from './data';
import { Dx, T0, TODAY, addBiz, addDays, fmtD, fmtS, fmtT, fmtWD, getClock, iso, isoT, nowT } from './dates';
import { REPS, nameOf, type PersonKey, type RepKey } from './people';
import { normalizePhone } from './phone';
import { profileOf } from './profiles';
import { CFG, demoN } from './rules';

/* Past call: writes the log and the contact state */
export function pastCall(c: Contact, rep: PersonKey, at: string, out: string, note = '') {
  const ph = c.phones.find(x => x.st !== 'bad') || c.phones[0];
  if (ph && OUT[out]?.group !== 'none') ph.st = 'ok';
  CALLS.push({ id: SEQ.call++, ct: c.k, rep, at, out, note, ph: ph?.n || '' });
  c.att++; c.out = out; c.lastAt = at; c.rep = c.rep || rep; c.note = note;
  c.nextAt = nextFor(out, at, c);
}
export function nextFor(out: string, at: string, c?: Pick<Contact, 'phones'>, fu?: string | null): string | null {
  const d = OUT[out];
  if (!d) return null;
  const r = recallOf(out);
  const after = () => iso(r.cal ? addDays(at, r.days) : addBiz(at, r.days));
  if (d.needsFollowUp) return fu ? fu.slice(0, 10) : after();
  if (d.lead || d.final) return null;
  if (d.phone === 'bad') return c && c.phones.some(x => x.st !== 'bad') ? after() : null;
  return after();
}
/** The waiting time of an outcome, from the catalog: days (at least 1) and whether they are calendar
 * days. A change applies to the next results; dates already set are not recalculated. */
export function recallOf(out: string) {
  const d = OUT[out];
  return { days: Math.max(1, Math.round(Number(d?.recallDays) || 1)), cal: !!d?.calendarDays };
}
export const pastAt = (daysAgo: number, h = 10, m = 15) => { const d = addDays(T0, -daysAgo); d.setHours(h, m); return isoT(d); };

export type DayState = {
  st: 'reserved' | 'started' | 'ended' | 'off';
  list: string[]; done: Record<string, number>;
  batches: { at: string; n: number; k: string }[];
  startedAt?: string; endedAt?: string;
};
/** Property locks of today held in MongoDB (property_locks, set on the server before an allocation):
 * a property locked by another rep is never offered, even if this state does not show its reservation. */
export const PLOCK: Record<string, RepKey> = {};
export const setLocks = (locks: Record<string, RepKey>) => { for (const k of Object.keys(PLOCK)) delete PLOCK[k]; Object.assign(PLOCK, locks); };
/** Today, by rep: one entry per active rep (REPS), plus any other rep the day's data mentions. */
export const DAY: Record<RepKey, DayState> = {};
const freshDay = (): DayState => ({ st: 'reserved', list: [], done: {}, batches: [] });
/** Every active rep back to a reserved, empty day (call after setPeople). */
export function resetDays() {
  for (const r of Object.keys(DAY)) delete DAY[r];
  for (const r of REPS) DAY[r] = freshDay();
}
/** The rep's day, created empty when the rep has none yet (a rep added or deactivated today). */
export const dayOf = (rep: RepKey) => (DAY[rep] ||= freshDay());
/** Has a number that can be dialed. A contact without any phone (none in phone_numbers) is on hold and
 * never allocated; once a number is added it comes into the allocation with no other change. */
export const callable = (c: Contact) => c.phones.some(x => x.st !== 'bad');
/** Another slot of the same person (another of their properties) is in someone's list today: one
 * call per person a day, so the person is not called twice. */
export const ownerBusy = (c: Contact) =>
  (!!c.base || (c.props?.length ?? 0) > 1) && slotsOf(c).some(x => x !== c && x.res?.date === TODAY);
/** Someone else with the same working number is in a list today: one call per number a day. */
export const phoneBusy = (c: Contact) => !!samePhone(c, x => x.res?.date === TODAY);
/** The locks of a contact's numbers, next to the property locks: "tel:+13105550142". */
export const phoneLocks = (c: Contact) => c.phones.filter(x => x.st !== 'bad').map(x => normalizePhone(x.n)).filter(n => !!n).map(n => 'tel:' + n);
/** Asked not to be called, or on the registry or AB's suppression list. */
const isDnc = (c: Contact) => c.dnc || c.supp || (!!c.out && !!OUT[c.out]?.final && OUT[c.out].propagates === 'person');
/** Another property of this person that is already a lead: the person is with sales, so no property of
 * theirs is called. */
const leadSlot = (c: Contact) => (c.base || (c.props?.length ?? 0) > 1) ? slotsOf(c).find(x => x !== c && isLeadOut(x.out) && P(x.prop)?.lead) : undefined;
/** Attempts in the current round (since the last reactivation). */
export const attemptsOf = (c: Contact) => c.att - (c.react ?? 0);
/** On hold after the maximum of attempts. Exception: a follow-up set on the last attempt is kept; if
 * that call does not happen either (another attempt), the contact goes on hold. */
export const onHold = (c: Contact) => {
  const n = attemptsOf(c);
  return n >= CFG.maxAtt && !(n === CFG.maxAtt && !!c.out && !!OUT[c.out]?.needsFollowUp);
};
/** Reactivate an on-hold contact: back in the pool. The attempts are kept and a new round starts
 * (agreed with Andrew; fixed, not a setting). */
export function reactivate(c: Contact) {
  c.react = c.att;
}
export const isFinal = (c: Contact) => !!c.out && !!OUT[c.out]?.final;
export function priOf(c: Contact): Pri {
  const p = P(c.prop);
  const pri = c.out ? OUT[c.out]?.pri : null;
  if (pri === 'P1') return 'P1';
  if (p.permit === 'Permit Issued') return 'P2';
  return pri || 'P5';
}
export type Elig = { ok: boolean; k: string; why: string; tone: string; pri?: Pri };
/* The eligibility rules from Andrew's design, checked in order */
export function elig(c: Contact, ignoreRes?: boolean): Elig {
  const p = P(c.prop);
  if (p.lead) return { ok: false, k: 'lead', why: 'Handed to sales (Potential Lead)', tone: 'green' };
  if (c.dnc) return { ok: false, k: 'dnc', why: 'On the Do Not Call list', tone: 'red' };
  if (c.supp) return { ok: false, k: 'dnc', why: 'On AB’s suppression list', tone: 'red' };
  const shared = samePhone(c, isDnc);
  if (shared) return { ok: false, k: 'dnc', why: 'Do Not Call: same phone as ' + shared.n, tone: 'red' };
  const pipe = p.inPipe || p.mnd || c.mnd;
  if (pipe) return { ok: false, k: 'pipe', why: 'Already in AB’s sales pipeline: ' + pipe, tone: 'blue' };
  const sold = leadSlot(c);
  if (sold) return { ok: false, k: 'lead', why: 'Handed to sales for ' + (P(sold.prop).addr || 'another property'), tone: 'green' };
  if (isFinal(c)) return { ok: false, k: 'closed', why: 'Closed: ' + c.out, tone: 'red' };
  if (c.stop) return { ok: false, k: 'stop', why: 'Removed: ' + c.stop.why, tone: 'red' };
  if (isNoOut(c.out) && !isFinal(c) && c.nextAt! > TODAY) return { ok: false, k: 'stop', why: c.out + ', can be called again ' + fmtD(c.nextAt), tone: 'red' };
  if (!callable(c)) return { ok: false, k: 'hold', why: 'On hold: needs a new number', tone: 'amber' };
  if (onHold(c)) return { ok: false, k: 'max', why: `On hold: ${c.att} attempts (max ${CFG.maxAtt})`, tone: 'amber' };
  if (c.nextAt && c.nextAt > TODAY) return { ok: false, k: 'due', why: 'Not due until ' + fmtWD(c.nextAt), tone: '' };
  if (!ignoreRes && c.res && c.res.date === TODAY) return { ok: true, k: 'res', why: 'Reserved for ' + nameOf(c.res.rep) + ' today', tone: 'blue', pri: priOf(c) };
  return { ok: true, k: 'pool', why: 'Eligible today', tone: 'green', pri: priOf(c) };
}
/** How many people match each audience, and how many of them can be called today (reserved included). */
export function countAudiences(list: Pick<Audience, 'k' | 'any'>[]): Record<string, { all: number; ok: number }> {
  const n = list.map(() => ({ all: new Set<string>(), ok: new Set<string>() }));
  for (const c of CTS) {
    const id = c.base || c.k;
    let e: boolean | null = null;
    list.forEach((a, i) => { if (inAudience(a, c)) { n[i].all.add(id); if (e ??= elig(c).ok) n[i].ok.add(id); } });
  }
  return Object.fromEntries(list.map((a, i) => [a.k, { all: n[i].all.size, ok: n[i].ok.size }]));
}
/** Whether a contact belongs to a campaign: by the audience it was assigned from (`aud`), else by its filters. */
export const inCampaign = (auds: string[], c: Contact, aud?: string) => aud ? auds.includes(aud) : auds.some(k => { const a = audBy(k); return !!a && inAudience(a, c); });
export function propStatus(p: Property): Status {
  if (p.lead) return 'Potential Lead';
  let best: Status = 'Not Contacted';
  for (const c of ctsOf(p.k)) {
    const s = (c.out && OUT[c.out]?.status) || 'Not Contacted';
    if (ST_RANK[s] > ST_RANK[best]) best = s;
  }
  return best;
}
/** aud: the audience the group is taken from (reps with percentages). */
type Group = { p: Property; cs: Contact[]; own: PersonKey | null; best: number; aud?: string };
/* Filters do not change while contacts are being given out, so each contact is matched once per run. */
let matched: Map<string, boolean> | null = null;
/* The free groups of each rep in this run: while contacts are being given out they can only be taken. */
let runGroups: Map<RepKey, Group[]> | null = null;
function isIn(k: string, c: Contact) {
  const id = k + '|' + c.k, hit = matched?.get(id);
  if (hit != null) return hit;
  const a = audBy(k), r = !!a?.active && inAudience(a, c);
  matched?.set(id, r);
  return r;
}
function once<T>(fn: () => T): T {
  if (matched) return fn();
  matched = new Map(); runGroups = new Map();
  try { return fn(); } finally { matched = null; runGroups = null; }
}
/** The audiences a rep takes contacts from: their active campaigns', and with an active profile only
 * the ones with a share above 0%. */
export function openAuds(rep: RepKey): string[] {
  const pr = profileOf(rep), keys = [...audsOf(rep)];
  return pr ? keys.filter(k => pr.pct[k] > 0) : keys;
}
/* Within a priority, the property that waited longest goes first (never called counts as oldest) */
const waited = (g: Group) => Math.min(...g.cs.map(c => c.lastAt ? Dx(c.lastAt).getTime() : 0));
export const ownerOf = (c: Contact) => (priOf(c) === 'P1' || priOf(c) === 'P3') && c.rep ? c.rep : null;
/* Free groups (one property, all its eligible contacts) a rep can take: the contacts of every active
 * campaign of the rep together (each contact once, even if it is in two campaigns), plus their own
 * follow-ups and undecided contacts wherever they are. */
export function freeGroups(rep: RepKey): Group[] {
  if (!runGroups) return findGroups(rep);
  const had = runGroups.get(rep);
  let resort = false;
  const now = !had ? findGroups(rep) : had.filter(g => {
    const cs = g.cs.filter(c => c.res?.date !== TODAY && !ownerBusy(c) && !phoneBusy(c));
    if (!cs.length || ctsOf(g.p.k).some(c => c.res?.date === TODAY && c.res.rep !== rep)) return false;
    if (cs.length < g.cs.length) { g.cs = cs; g.own = cs.some(c => ownerOf(c) === rep) ? rep : null; g.best = Math.min(...cs.map(c => PRANK[priOf(c)])); resort = true; }
    return true;
  });
  if (resort) now.sort(byPriority);
  runGroups.set(rep, now);
  return now;
}
const byPriority = (a: Group, b: Group) => a.best - b.best || waited(a) - waited(b) || a.p.k.localeCompare(b.p.k);
function findGroups(rep: RepKey): Group[] {
  const auds = openAuds(rep);
  const gs: Record<string, Group> = {};
  for (const c of CTS) {
    const e = elig(c);
    if (!e.ok || e.k === 'res' || ownerBusy(c) || phoneBusy(c) || phoneLocks(c).some(k => PLOCK[k] && PLOCK[k] !== rep)) continue;
    const p = P(c.prop);
    const own = ownerOf(c);
    if (own !== rep && !auds.some(k => isIn(k, c))) continue;
    const g = gs[p.k] || (gs[p.k] = { p, cs: [], own: null, best: 9 });
    g.cs.push(c);
    if (own) g.own = own;
    g.best = Math.min(g.best, PRANK[e.pri!]);
  }
  /* If a sibling is reserved already, the property stays with that rep */
  return Object.values(gs).filter(g => {
    const r = ctsOf(g.p.k).find(c => c.res && c.res.date === TODAY);
    return (!r || r.res!.rep === rep) && (!PLOCK[g.p.k] || PLOCK[g.p.k] === rep);
  }).filter(g => !g.own || g.own === rep)
    .sort(byPriority);
}
export function reserve(g: Group, rep: RepKey) {
  const d = DAY[rep];
  for (const c of g.cs) { if (ownerBusy(c) || phoneBusy(c)) continue; c.res = { rep, date: TODAY, ...(g.aud ? { aud: g.aud } : {}) }; if (!d.list.includes(c.k)) d.list.push(c.k); }
}
export const load = (rep: RepKey) => DAY[rep].list.length;
/** The next property for a rep. Without a profile, the best one in strict P1 to P5 order. With an
 * active profile: their own callbacks and undecided contacts first; then the audience that is furthest
 * behind its percentage today, and inside it the first one in the audience's order. An audience with
 * nothing left is skipped, so its share goes to the rep's other audiences, in proportion. */
export function nextGroup(rep: RepKey): Group | null {
  const pr = profileOf(rep), gs = freeGroups(rep);
  if (!pr) return gs[0] ?? null;
  const own = gs.find(g => g.own === rep);
  if (own) return own;
  const got: Record<string, number> = {};
  for (const k of DAY[rep].list) { const a = C(k)?.res?.aud; if (a) got[a] = (got[a] || 0) + 1; }
  const behind = (k: string) => ((got[k] || 0) + 0.5) / pr.pct[k];
  for (const k of openAuds(rep).sort((a, b) => behind(a) - behind(b))) {
    const l = gs.filter(g => g.cs.some(c => isIn(k, c)));
    const first = byOrder(audBy(k)!.order);
    if (l.length) return { ...l.reduce((a, b) => first(b, a) < 0 ? b : a), aud: k };
  }
  return null;
}
/** Whether a rep can still take `g`. With a profile: the own callbacks always (they count in the
 * capacity but can pass it), the rest while the batch and the day's capacity have room. */
function fits(rep: RepKey, g: Group, before: number, want: number) {
  const pr = profileOf(rep);
  return pr ? g.own === rep || (load(rep) - before < pr.batch && load(rep) < pr.cap) : load(rep) - before < want;
}
/** Gives a rep their next delivery. Returns how many contacts were added. */
function deliver(rep: RepKey, want: number) {
  const before = load(rep);
  once(() => {
    for (;;) {
      const g = nextGroup(rep);
      if (!g || !fits(rep, g, before, want)) return;
      const was = load(rep);
      reserve(g, rep);
      if (load(rep) === was) return;
    }
  });
  return load(rep) - before;
}
/* Morning allocation: strict priority, each group to whoever has the lowest load (own groups only to their rep) */
/** `at`: when it ran (the seeded demo day keeps the artifact's 7:00 AM; the app passes the real time). */
export function morningAlloc(at = fmtT(nowT())) {
  const reps = REPS.filter(r => DAY[r].st !== 'off' && campsOf(r).length);
  const cap = demoN(CFG.first);
  // Strict priority (P1 to P5), also when the daily volume runs out: each rep takes, in turn (lowest
  // load first), the best group of their own pool. Their own follow-ups come first because they are
  // P1; their own undecided (P3) wait behind every P2 (freeGroups is sorted by priority).
  // A rep with an active profile takes their own mix instead (nextGroup), up to their first batch.
  const full = new Set<RepKey>();
  once(() => {
    for (;;) {
      const r = reps.filter(x => !full.has(x)).sort((a, b) => load(a) - load(b) || reps.indexOf(a) - reps.indexOf(b))[0];
      if (!r) return;
      const g = nextGroup(r), was = load(r);
      if (g && fits(r, g, 0, cap)) reserve(g, r);
      if (load(r) === was) full.add(r);
    }
  });
  for (const r of REPS) DAY[r].batches.push({ at, n: DAY[r].list.length, k: 'Morning allocation' });
}
/** A day with no workdays yet (the first load of the day): the morning allocation for the active campaigns. */
export function startNewDay() {
  resetDays();
  morningAlloc();
}
/** Why a rep has no contacts today, or null: they are in no active campaign, today's allocation has
 * not run yet, or their campaigns' pool is empty. */
export function emptyReason(rep: RepKey): { k: 'nocamp' | 'notyet' | 'empty'; t: string; d: string } | null {
  if (DAY[rep].list.length) return null;
  if (!campsOf(rep).length) return { k: 'nocamp', t: 'No active campaigns', d: 'You are not in any active campaign, so the allocation has nothing for you. Ask Andrew to add you to a campaign; your follow-ups wait for you.' };
  if (!DAY[rep].batches.some(b => b.k === 'Morning allocation')) return { k: 'notyet', t: 'Today’s allocation has not run yet', d: 'It runs the first time someone opens the app today. Reload the page in a moment.' };
  return { k: 'empty', t: 'No eligible contacts left in your campaigns', d: 'Every contact of your active campaigns is reserved, waiting for its date, on hold or closed. Ask Andrew to add audiences or a campaign.' };
}
export const listOf = (rep: RepKey) => DAY[rep].list.map(C);
/** A follow-up set for later today, whose time has come: the contact is to call again today. */
export const dueAgain = (c: Contact) => !!c.fuAt && c.fuAt.slice(0, 10) === TODAY && c.fuAt <= isoT(getClock());
export const openOf = (rep: RepKey) => listOf(rep).filter(c => (!DAY[rep].done[c.k] || dueAgain(c)) && !c.stop && !P(c.prop).lead);
export const docOf = (rep: RepKey) => listOf(rep).filter(c => DAY[rep].done[c.k] && !dueAgain(c));
export function requestMore(rep: RepKey) {
  const left = openOf(rep).length;
  if (left) return { ok: false, n: left };
  const want = demoN(CFG.more);
  const got = deliver(rep, want), pr = profileOf(rep);
  DAY[rep].batches.push({ at: fmtT(nowT()), n: got, k: 'Requested more' });
  // Nothing left because the day's capacity is used, not because the pool is empty
  return { ok: true, n: got, ...(!got && pr && load(rep) >= pr.cap ? { cap: pr.cap } : {}) };
}
export function startDay(rep: RepKey) {
  const d = DAY[rep];
  if (d.st === 'started') return;
  d.st = 'started'; d.startedAt = isoT(nowT());
}
/** Start Workday: the day starts and, if the rep has nothing to call (the morning allocation gave
 * them nothing, e.g. the campaign was created later), they get the first daily batch now: their own
 * follow-ups first, then the rest in priority order. Returns how many contacts were added. */
export function startAlloc(rep: RepKey) {
  startDay(rep);
  if (openOf(rep).length) return 0;
  // The same order as the morning run
  const n = deliver(rep, demoN(CFG.first));
  if (n) DAY[rep].batches.push({ at: fmtT(nowT()), n, k: 'Start of workday' });
  return n;
}
/** Reassign: up to `n` contacts not called yet move from one rep to another, with their whole
 * property; their pending follow-ups move to the new rep too. Returns how many moved. */
export function reassignOpen(from: RepKey, to: RepKey, n: number) {
  const open = openOf(from).sort((a, b) => PRANK[priOf(b)] - PRANK[priOf(a)]);
  let moved = 0;
  for (const c of open) {
    if (moved >= n) break;
    if (!DAY[from].list.includes(c.k)) continue;
    const sib = ctsOf(c.prop).filter(x => DAY[from].list.includes(x.k) && !DAY[from].done[x.k]);
    sib.forEach(x => {
      DAY[from].list = DAY[from].list.filter(k => k !== x.k); x.res = { ...x.res, rep: to, date: TODAY }; DAY[to].list.push(x.k); moved++;
      if (x.rep === from && x.out && OUT[x.out]?.sameRep) x.rep = to;
    });
  }
  return moved;
}
export function endDay(rep: RepKey) {
  const d = DAY[rep];
  const left = openOf(rep);
  // What was not called always goes back to the pool (fixed, not a setting)
  left.forEach(c => { c.res = null; d.list = d.list.filter(k => k !== c.k); });
  d.st = 'ended'; d.endedAt = isoT(nowT());
  return left.length;
}

/** The person's slots for their other properties that are still in outreach. */
const otherSlots = (c: Contact) => slotsOf(c).filter(x => x !== c && !x.stop && !isFinal(x));
export const phIdx =(c: Contact) => { const i = c.phones.findIndex(x => x.st !== 'bad'); return i < 0 ? 0 : i; };
/** The number the rep is calling: the one dialed (if it is not marked wrong), or the next valid one. */
export const dialedIdx = (c: Contact) => c.callPh != null && c.phones[c.callPh] && c.phones[c.callPh].st !== 'bad' ? c.callPh : phIdx(c);
/* What a result will do, written from the rules (same text before and after saving) */
export function effectsOf(c: Contact, out: string, fu?: string | null) {
  const p = P(c.prop), d = OUT[out], sib = ctsOf(p.k).filter(x => x !== c && !x.stop && !isFinal(x) && !x.dnc);
  const ix = dialedIdx(c);
  const nx = nextFor(out, TODAY, Object.assign({}, c, { phones: d.phone === 'bad' ? c.phones.map((x, i) => i === ix ? { n: x.n, st: 'bad' as const } : x) : c.phones }), fu);
  const fx: string[] = [];
  const st = d.status;
  const after = ST_RANK[st] > ST_RANK[propStatus(p)] || d.lead ? st : propStatus(p);
  const r = recallOf(out);
  fx.push(`Property status: ${after}` + (after !== propStatus(p) ? ` (was ${propStatus(p)})` : ''));
  if (d.lead) {
    fx.push('Hand-off to AB sales: a Potential Lead is created in the AB Leads board in monday, with this call history');
    if (sib.length) fx.push(`${sib.map(x => x.n).join(', ')} ${sib.length > 1 ? 'leave' : 'leaves'} the outreach lists: the property is with sales now`);
    if (otherSlots(c).length) fx.push(`${c.n} is not called for their other properties either`);
  } else if (isNoOut(out)) {
    if (sib.length) fx.push(`${sib.map(x => x.n).join(', ')} ${sib.length > 1 ? 'leave' : 'leaves'} every list, with the reason "${c.n} said ${out}"`);
    if (!d.final) fx.push(`${c.n} can be called again on ${fmtD(nx)} (${r.days} days)`);
    else fx.push(`${c.n} is never called again`);
    if (d.started) fx.push('Construction Started changes to Yes on the property');
    const more = otherSlots(c).length;
    if (d.propagates === 'person' && more) fx.push(`${c.n} also owns ${more} other propert${more > 1 ? 'ies' : 'y'}: ${more > 1 ? 'they leave' : 'it leaves'} the lists too`);
    if (d.propagates === 'person' && samePhone(c, () => true)) fx.push('Anyone else with the same phone number leaves the lists too');
    if (d.propagates === 'property' && !d.final && more) fx.push(`Only this property: ${c.n}’s other ${more} propert${more > 1 ? 'ies stay' : 'y stays'} in outreach`);
  } else if (d.phone === 'bad') {
    const other = c.phones.find((x, i) => i !== ix && x.st !== 'bad');
    fx.push(other ? `${c.phones[ix]?.n || 'This number'} is marked wrong and is not offered again. Next call goes to ${other.n} on ${fmtWD(nx!)}` : `${c.phones[ix]?.n || 'This number'} is marked wrong. No other valid number: the contact leaves the pool until a new number is added`);
    if (!d.countsAsAttempt) fx.push('Not counted as an attempt');
  } else if (d.needsFollowUp) {
    fx.push(`Comes back to you (${d.pri || 'P1'}) on ${fu ? fmtWD(fu) + (fu.length > 10 ? ' at ' + fmtT(fu) : '') : 'the date and time you set'}`);
  } else if (d.sameRep) {
    fx.push(`Comes back to you (${d.pri || priOf(c)}) on ${fmtWD(nx!)} (${r.days} days)`);
  } else if (d.final) {
    fx.push(`${c.n} is never called again`);
  } else {
    fx.push(`Back in the pool on ${fmtWD(nx!)} (${r.days} ${r.cal ? 'day' : 'business day'}${r.days > 1 ? 's' : ''}), any rep`);
  }
  const n = attemptsOf(c) + (d.countsAsAttempt ? 1 : 0);
  if (n >= CFG.maxAtt && !d.lead && !isNoOut(out)) fx.push(d.needsFollowUp && n === CFG.maxAtt ? `This is attempt ${n} of ${CFG.maxAtt}: the follow-up is kept; if that call does not happen, the contact goes on hold` : `This is attempt ${n} of ${CFG.maxAtt}: the contact goes on hold after it`);
  fx.push('monday: contact and property updated');
  return fx;
}
export function saveOutcome(ck: string, rep: RepKey, out: string, note: string, fu?: string | null) {
  const c = C(ck), p = P(c.prop), d = OUT[out];
  const fx = effectsOf(c, out, fu);
  const at = isoT(nowT(4));
  const ph = c.phones[dialedIdx(c)];
  const call: Call = { id: SEQ.call++, ct: c.k, rep, at, out, note, ph: ph?.n || '', live: true };
  CALLS.push(call);
  if (ph && d.phone === 'bad') ph.st = 'bad';
  else if (ph && d.phone === 'ok') ph.st = 'ok';
  if (d.countsAsAttempt) c.att++;
  c.out = out; c.lastAt = at; c.note = note || c.note;
  // A follow-up (or undecided) belongs to the rep assigned to the contact: the one whose list it is in
  if (d.sameRep) c.rep = rep;
  else if (!c.rep) c.rep = rep;
  c.nextAt = nextFor(out, at, c, fu);
  if (d.needsFollowUp && fu && fu.length > 10) c.fuAt = fu; else if (c.fuAt) c.fuAt = null;
  c.callPh = null; c.calling = false;
  DAY[rep].done[c.k] = call.id;
  syncLog('Fire Rebuild Contacts', c.n, `Last Call Outcome: ${out}, Call Attempts: ${c.att}` + (c.nextAt ? `, Next Eligible Call: ${fmtS(c.nextAt)}` : ''));
  const sibs = ctsOf(p.k).filter(x => x !== c && !x.stop && !isFinal(x) && !x.dnc);
  if (d.lead) {
    p.lead = 'L-' + (SEQ.lead++);
    LEADS.unshift({ k: p.lead, prop: p.k, ct: c.k, rep, at, out, note, src: 'Outbound', fresh: true });
    sibs.forEach(x => { x.stop = { why: 'Property handed to sales', by: c.k }; });
    syncLog('AB Leads', p.addr, `New Potential Lead ${p.lead} from ${nameOf(rep)}, with ${CALLS.filter(x => ctsOf(p.k).some(y => y.k === x.ct)).length} calls of history`);
  } else if (isNoOut(out)) {
    sibs.forEach(x => { x.stop = { why: `${c.n} said ${out}`, by: c.k }; });
    if (d.started) p.started = 'Yes';
  }
  // "Do Not Contact" is about the person: their other properties leave the lists too.
  // "Not Interested" and the rest stay with this property only.
  if (d.propagates === 'person') {
    otherSlots(c).forEach(x => { x.stop = { why: `${c.n} asked not to be contacted`, by: c.k }; });
    // Whoever shares the number is in no list any more (elig keeps them out); today's lists drop them now
    samePhone(c, x => { if (!x.stop && !isFinal(x)) x.stop = { why: `Same phone as ${c.n}, who asked not to be contacted`, by: c.k }; return false; });
  }
  syncLog('Fire Rebuild Properties', p.addr, `Outreach Status: ${propStatus(p)}` + (p.started === 'Yes' ? ', Construction Started: Yes' : ''));
  return fx;
}
/** Marks one number of a contact as wrong during the call, without closing the contact: the rep goes on
 * with the other numbers. `dialed`: the rep called it, so the call goes in the log (not an attempt,
 * like the Wrong Number result). Needs another working number; the last one is closed with the result. */
export function markWrong(c: Contact, rep: RepKey, i: number, dialed: boolean): string | null {
  const ph = c.phones[i], out = OUTK.find(k => OUT[k].active && OUT[k].phone === 'bad');
  if (!ph || ph.st === 'bad') return 'That number is already marked wrong';
  if (!c.phones.some((x, j) => j !== i && x.st !== 'bad')) return 'It is the only number left: save the call with the Wrong Number result';
  ph.st = 'bad'; c.callPh = null; c.calling = false;
  if (dialed && out) CALLS.push({ id: SEQ.call++, ct: c.k, rep, at: isoT(nowT()), out, note: '', ph: ph.n, live: true });
  syncLog('Fire Rebuild Contacts', c.n, `${ph.n} marked wrong`);
  return null;
}
export function dupCheck() {
  const by: Record<string, Set<RepKey>> = {};
  for (const c of CTS) if (c.res && c.res.date === TODAY) { (by[c.prop] = by[c.prop] || new Set()).add(c.res.rep); }
  return Object.values(by).filter(s => s.size > 1).length;
}
