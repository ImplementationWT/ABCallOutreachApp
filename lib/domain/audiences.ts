/* ===== AUDIENCES ===== (collection `audiences`; Andrew's assignment engine brief)
 * An audience is a name, the initiative it belongs to and a filter over the fields of the property and
 * the contact. The filter is evaluated on the data of the moment, so new records enter (or leave) an
 * audience by themselves. It also says in which order its contacts are offered, and the script and
 * offer the rep sees. Everything is edited in Campaign Management; nothing here names one, except the
 * seed: the four fire zones the app always had, with the same keys, so the campaigns keep working. */
import { AUDK, AUDS, OUTK } from './catalogs';
import { P, type Contact, type Property } from './data';
import { D, Dx, TODAY, addDays, iso } from './dates';
import { CFG } from './rules';

export type FieldType = 'opt' | 'text' | 'num' | 'date';
type Field = { n: string; t: FieldType; get: (c: Contact, p: Property) => string | number | null | undefined; opts?: () => [string, string][] };
const yesNo = (): [string, string][] => [['Yes', 'Yes'], ['No', 'No']];
const yn = (v: boolean | undefined) => v ? 'Yes' : 'No';
/** The fields a filter can use: the ones the database has today. */
export const FIELDS: Record<string, Field> = {
  zone: { n: 'Geographic area', t: 'opt', get: (c, p) => p.aud, opts: () => AUDK.map(k => [k, AUDS[k].s]) },
  permit: { n: 'Permit status', t: 'opt', get: (c, p) => p.permit, opts: () => ['None', 'Plans Submitted', 'Permit Issued'].map(x => [x, x]) },
  permitDate: { n: 'Permit date', t: 'date', get: (c, p) => p.permitDate },
  started: { n: 'Construction started', t: 'opt', get: (c, p) => p.started, opts: yesNo },
  city: { n: 'City', t: 'text', get: (c, p) => p.city },
  zip: { n: 'ZIP', t: 'text', get: (c, p) => p.zip },
  addr: { n: 'Address', t: 'text', get: (c, p) => p.addr },
  propType: { n: 'Property type', t: 'text', get: (c, p) => p.propType },
  purchaseDate: { n: 'Property sold date', t: 'date', get: (c, p) => p.purchaseDate },
  purchaseAmount: { n: 'Sale price', t: 'num', get: (c, p) => p.purchaseAmount },
  purchaseType: { n: 'Purchase type', t: 'text', get: (c, p) => p.purchaseType },
  mortgageAmount: { n: 'First mortgage', t: 'num', get: (c, p) => p.mortgageAmount },
  cashBuyer: { n: 'Cash buyer', t: 'opt', get: (c, p) => yn(p.cashBuyer), opts: yesNo },
  lot: { n: 'Lot size (sq ft)', t: 'num', get: (c, p) => p.lot },
  prior: { n: 'Home size (sq ft)', t: 'num', get: (c, p) => p.prior },
  built: { n: 'Year built', t: 'num', get: (c, p) => p.built },
  since: { n: 'Owner since (year)', t: 'num', get: (c, p) => p.since },
  src: { n: 'Data source', t: 'text', get: (c, p) => p.src },
  role: { n: 'Contact role', t: 'text', get: c => c.role === 'Other' ? c.other || 'Other' : c.role },
  out: { n: 'Last call result', t: 'opt', get: c => c.out, opts: () => [['', 'Never called'], ...OUTK.map((k): [string, string] => [k, k])] },
  lastAt: { n: 'Last call date', t: 'date', get: c => c.lastAt?.slice(0, 10) },
  att: { n: 'Attempts', t: 'num', get: c => c.att },
};
export const OPS: Record<FieldType, [string, string][]> = {
  opt: [['is', 'is any of'], ['not', 'is none of']],
  text: [['is', 'equals'], ['not', 'does not equal'], ['has', 'contains'], ['hasnt', 'does not contain'], ['empty', 'is empty'], ['filled', 'is not empty']],
  num: [['gt', 'is above'], ['lt', 'is below'], ['is', 'equals'], ['not', 'does not equal'], ['empty', 'is empty'], ['filled', 'is not empty']],
  date: [['after', 'is after'], ['before', 'is before'], ['last', 'in the last (days)'], ['empty', 'is empty'], ['filled', 'is not empty']],
};
/** Operators that take no value. */
export const noValue = (op: string) => op === 'empty' || op === 'filled';
/** One condition. v: the options picked (opt), or one value. */
export type Cond = { f: string; op: string; v: string[] };

/** How the contacts of an audience are ordered: the first rule decides, the next ones break its ties. */
export const ORDERS: Record<string, string> = {
  rank: 'P1 to P5 priority', permit: 'Newest permit first', never: 'Never contacted first', waited: 'Waiting longest first',
  fewest: 'Fewest attempts first', sold: 'Newest purchase first', price: 'Highest sale price first',
};
export const DEFAULT_ORDER = ['rank', 'waited'];

export type Audience = {
  k: string; n: string;
  /** The initiative it belongs to (CFG.inis). */
  ini: string;
  /** Groups of conditions: a contact is in when ANY group has ALL its conditions true. */
  any: Cond[][];
  order: string[];
  /** Shown to the rep. The script can use {first_name}, {rep}, {address} and {area}. */
  script?: string; offer?: string;
  /** false: kept for the history; it assigns nobody. */
  active: boolean;
};

export const AUDIENCES: Audience[] = [];
/** The initiatives of Andrew's brief: the starting list, edited in Campaign Management. */
export const DEFAULT_INIS = ['Fire Rebuild', 'Construction Intent Signals', 'Referral & Brand', 'Acquisition'];
export const initiatives = (): string[] => {
  const own = CFG.inis ?? DEFAULT_INIS;
  return [...own, ...new Set(AUDIENCES.map(a => a.ini).filter(i => !own.includes(i)))];
};
export const defaultAudiences = (): Audience[] => AUDK.map(k => ({ k, n: AUDS[k].s, ini: DEFAULT_INIS[0], any: [[{ f: 'zone', op: 'is', v: [k] }]], order: [...DEFAULT_ORDER], active: true }));
export function setAudiences(list: Audience[]) { AUDIENCES.splice(0, AUDIENCES.length, ...list); }
export const audBy = (k: string | null | undefined) => AUDIENCES.find(a => a.k === k);
export const audName = (k: string) => audBy(k)?.n ?? k;
export const newAudKey = () => 'A-' + String(Math.max(0, ...AUDIENCES.map(a => Number(/^A-(\d+)$/.exec(a.k)?.[1] ?? 0))) + 1).padStart(3, '0');

function holds(x: Cond, c: Contact, p: Property): boolean {
  const f = FIELDS[x.f];
  if (!f) return false;
  const raw = f.get(c, p), none = raw == null || raw === '';
  if (x.op === 'empty') return none;
  if (x.op === 'filled') return !none;
  if (f.t === 'opt') return x.v.includes(none ? '' : String(raw)) === (x.op === 'is');
  // Without the data only a negative condition can be true
  if (none) return x.op === 'not' || x.op === 'hasnt';
  const w = (x.v[0] ?? '').trim();
  if (f.t === 'num') { const n = Number(raw), m = Number(w); return x.op === 'gt' ? n > m : x.op === 'lt' ? n < m : (n === m) === (x.op === 'is'); }
  if (f.t === 'date') { const d = String(raw).slice(0, 10); return x.op === 'after' ? d > w : x.op === 'before' ? d < w : d >= iso(addDays(TODAY, -Number(w))) && d <= TODAY; }
  const a = String(raw).toLowerCase(), b = w.toLowerCase();
  return x.op === 'is' ? a === b : x.op === 'not' ? a !== b : a.includes(b) === (x.op === 'has');
}
/** Whether the contact meets the filter (active or not). */
export const inAudience = (a: Pick<Audience, 'any'>, c: Contact) => { const p = P(c.prop); return a.any.some(g => g.length > 0 && g.every(x => holds(x, c, p))); };
/** The active audiences of a contact, in their order in Campaign Management. */
export const audiencesOf = (c: Contact) => AUDIENCES.filter(a => a.active && inAudience(a, c));
/** The audience the contact was assigned from today, else the first one it is in; and the others. */
export function audienceSplit(c: Contact): { main: Audience | null; others: Audience[] } {
  const all = audiencesOf(c), given = c.res?.date === TODAY ? audBy(c.res.aud) : undefined;
  const main = given ?? all[0] ?? null;
  return { main, others: all.filter(a => a !== main) };
}

/** What is missing in an audience before it can be saved, or null. */
export function audienceError(a: Pick<Audience, 'n' | 'ini' | 'any' | 'order'>): string | null {
  if (!a.n?.trim()) return 'The audience needs a name';
  if (!a.ini?.trim()) return 'Pick an initiative';
  if (!Array.isArray(a.any) || !a.any.length || a.any.some(g => !Array.isArray(g) || !g.length)) return 'Add at least one condition to every group';
  for (const x of a.any.flat()) {
    const f = FIELDS[x.f];
    if (!f || !OPS[f.t].some(o => o[0] === x.op) || !Array.isArray(x.v)) return 'Pick a field and an operator in every condition';
    if (noValue(x.op)) continue;
    const w = (x.v[0] ?? '').trim();
    if (f.t === 'opt' ? !x.v.length : !w) return `${f.n}: the condition needs a value`;
    if ((f.t === 'num' || x.op === 'last') && !Number.isFinite(Number(w))) return `${f.n}: write a number`;
    if (f.t === 'date' && x.op !== 'last' && !(/^\d{4}-\d{2}-\d{2}$/.test(w) && D(w))) return `${f.n}: pick a date`;
  }
  if (!Array.isArray(a.order) || a.order.some(k => !ORDERS[k])) return 'Unknown order rule';
  return null;
}
/** The filter in words: "Geographic area is any of Malibu and Permit date is after 2026-01-01". */
export const filterText = (a: Pick<Audience, 'any'>) => a.any.map(g => g.map(x => {
  const f = FIELDS[x.f];
  if (!f) return x.f;
  const op = OPS[f.t].find(o => o[0] === x.op)?.[1] ?? x.op, names = new Map(f.opts?.());
  return `${f.n} ${op}${noValue(x.op) ? '' : ' ' + x.v.map(v => names.get(v) ?? v).join(', ')}`;
}).join(' and ')).join('; or ');

/** Compares two properties (with their contacts to call) by the audience's order. */
export function byOrder(order: string[]) {
  type G = { p: Property; cs: Contact[]; best: number };
  const newest = (d?: string | null) => d ? -Dx(d).getTime() : Infinity;
  const key: Record<string, (g: G) => number> = {
    rank: g => g.best,
    permit: g => newest(g.p.permitDate), sold: g => newest(g.p.purchaseDate), price: g => -(g.p.purchaseAmount ?? -1),
    never: g => g.cs.some(c => !c.lastAt) ? 0 : 1,
    waited: g => Math.min(...g.cs.map(c => c.lastAt ? Dx(c.lastAt).getTime() : 0)),
    fewest: g => Math.min(...g.cs.map(c => c.att)),
  };
  const keys = (order.length ? order : DEFAULT_ORDER).map(k => key[k]).filter(Boolean);
  return (a: G, b: G) => {
    for (const k of keys) { const x = k(a), y = k(b); if (x !== y) return x < y ? -1 : 1; }
    return a.p.k.localeCompare(b.p.k);
  };
}
