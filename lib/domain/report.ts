/* ===== REPORTS: Andrew's metrics (Calls Made, Connects, New Leads) =====
 * Two parts, kept apart so the data can come from somewhere else without touching the calculations:
 *   - a CallSource gives the calls of a range of days as plain records (who, when, connect, lead);
 *   - the calculations (metricsOf, dailyReport) only read those records.
 * Today the source is the call results recorded in the app (appCallSource: the call log, with
 * connect and lead from the outcome catalog). Later a RingCentral source gives the same records.
 * Pure: no DOM, no driver. Content modeled on the daily report Andrew gets from Orum
 * (docs/andrew): leaderboard by metric, team activity, rates, and the table by rep, against last week. */
import { AUDIENCES, audBy, audiencesOf, initiatives } from './audiences';
import { OUT, isConnectOut, isLeadOut, isTextOut } from './catalogs';
import { C, CALLS } from './data';
import { D, addDays, fmtS, fmtWD, iso } from './dates';
import { REPS, isRep, type RepKey } from './people';

/** One call as the calculations see it. convo: a real conversation, aud: the
 * audience of the contact, out: its result (all optional: a source may not know). */
export type CallRecord = { rep: string; at: string; connect: boolean; lead: boolean; convo?: boolean; aud?: string | null; out?: string };
export interface CallSource {
  /** Shown under the report: where the numbers come from. */
  readonly name: string;
  /** Calls made from day `from` to day `to` (both included, 'YYYY-MM-DD'). */
  calls(from: string, to: string): CallRecord[];
}

/** Today's source: every result recorded in the app (one call each; a text is not a call). */
export const appCallSource: CallSource = {
  name: 'Call results recorded in the app',
  calls: (from, to) => CALLS.filter(x => { const d = x.at.slice(0, 10); return d >= from && d <= to && !isTextOut(x.out); })
    .map(x => ({ rep: x.rep, at: x.at, connect: isConnectOut(x.out), lead: isLeadOut(x.out), convo: OUT[x.out]?.group === 'conv', aud: audOf(x), out: x.out })),
};

export type ReportMetrics = {
  calls: number; connects: number; leads: number;
  /** Conversations: connects with a real answer (every connect except Hung Up, by default). */
  convos: number;
  /** Connects / Calls Made, and New Leads / Connects: a fraction, or null with nothing to divide by. */
  d2c: number | null; c2l: number | null;
};
export type ReportKey = keyof ReportMetrics;
export const REPORT_METRICS: { k: ReportKey; n: string; rate?: boolean }[] = [
  { k: 'calls', n: 'Calls Made' }, { k: 'connects', n: 'Connects' }, { k: 'convos', n: 'Conversations' }, { k: 'leads', n: 'New Leads' },
  { k: 'd2c', n: 'Dial to Connect', rate: true }, { k: 'c2l', n: 'Connect to Lead', rate: true },
];

export function metricsOf(rs: CallRecord[]): ReportMetrics {
  const calls = rs.length, connects = rs.filter(r => r.connect).length, leads = rs.filter(r => r.lead).length, convos = rs.filter(r => r.convo).length;
  return { calls, connects, convos, leads, d2c: calls ? connects / calls : null, c2l: connects ? leads / connects : null };
}

export type RepRow = { rep: RepKey; m: ReportMetrics; prev: ReportMetrics };
export type Ranked = { rep: RepKey; v: number | null; place: number };
export type DailyReport = {
  /** The last day of the report, and of the period it is compared with (for one day: a week before). */
  day: string; prevDay: string;
  source: string;
  reps: RepRow[];
  team: { m: ReportMetrics; prev: ReportMetrics };
  /** Leaderboard by metric: best first; equal values share the place; reps without a rate go last. */
  rank: Record<ReportKey, Ranked[]>;
};

/* ----- The period of a report ----- */
export const PERIODS: [string, string][] = [['today', 'Today'], ['yesterday', 'Yesterday'], ['7d', 'Last 7 days'], ['30d', 'Last 30 days'], ['month', 'This month']];
export type Period = { key: string; from: string; to: string; /** Days in it. */ n: number; prevFrom: string; prevTo: string; name: string; dates: string; prevDates: string };
const span = (a: string, b: string) => Math.round((D(b)!.getTime() - D(a)!.getTime()) / 864e5) + 1;
const back = (d: string, n: number) => iso(addDays(d, -n));
/** A key of PERIODS or 'YYYY-MM-DD..YYYY-MM-DD'. One day is compared with the same day of the week before;
 * more than one, with the same number of days right before. Nothing after today. */
export function periodOf(key: string, today: string): Period {
  const fixed: Record<string, [string, string]> = { today: [today, today], yesterday: [back(today, 1), back(today, 1)], '7d': [back(today, 6), today], '30d': [back(today, 29), today], month: [today.slice(0, 8) + '01', today] };
  const own = /^(\d{4}-\d{2}-\d{2})\.\.(\d{4}-\d{2}-\d{2})$/.exec(key);
  let [from, to] = own ? [own[1], own[2]] : fixed[key] ?? fixed.today;
  if (to > today) to = today;
  if (from > to) from = to;
  // Dates picked one by one that are one of the usual periods get its name
  const k = own ? Object.keys(fixed).find(x => fixed[x][0] === from && fixed[x][1] === to) ?? key : fixed[key] ? key : 'today';
  const n = span(from, to), shift = n === 1 ? 7 : n, text = (a: string, b: string) => a === b ? fmtWD(a) : `${fmtS(a)} – ${fmtS(b)}`;
  const prevFrom = back(from, shift), prevTo = back(to, shift), dates = text(from, to);
  return { key: k, from, to, n, prevFrom, prevTo, dates, prevDates: text(prevFrom, prevTo), name: PERIODS.find(x => x[0] === k)?.[1] ?? dates };
}
/** The period before or after, of the same length. */
export const movePeriod = (p: Period, dir: number) => `${back(p.from, -dir * p.n)}..${back(p.to, -dir * p.n)}`;

/** The report by rep of a day, or of the days from `from` to `day`, with the team total, a ranking per
 * metric and the period it is compared with (periodOf). */
/** The reps of a report: the active ones, plus any other rep with calls in it (a rep who no longer
 * works still counts on the days they called). */
const repsIn = (rs: CallRecord[]): RepKey[] => [...REPS, ...new Set(rs.map(x => x.rep).filter(r => isRep(r) && !REPS.includes(r)))];
export function dailyReport(src: CallSource, day: string, given?: RepKey[], from = day): DailyReport {
  const n = span(from, day), shift = n === 1 ? 7 : n, prevDay = back(day, shift);
  const now = src.calls(from, day), before = src.calls(back(from, shift), prevDay);
  const reps = given ?? repsIn([...now, ...before]);
  const ofRep = (rs: CallRecord[], r: RepKey) => metricsOf(rs.filter(x => x.rep === r));
  const rows: RepRow[] = reps.map(rep => ({ rep, m: ofRep(now, rep), prev: ofRep(before, rep) }));
  const inTeam = (rs: CallRecord[]) => rs.filter(x => (reps as string[]).includes(x.rep));
  const rank = {} as Record<ReportKey, Ranked[]>;
  for (const { k } of REPORT_METRICS) {
    const sorted = rows.map(r => ({ rep: r.rep, v: r.m[k] })).sort((a, b) => (b.v ?? -1) - (a.v ?? -1) || reps.indexOf(a.rep) - reps.indexOf(b.rep));
    rank[k] = sorted.map(x => ({ ...x, place: 1 + sorted.findIndex(y => y.v === x.v) }));
  }
  return { day, prevDay, source: src.name, reps: rows, team: { m: metricsOf(inTeam(now)), prev: metricsOf(inTeam(before)) }, rank };
}

/** The audience of a logged call: the one saved with it, else the first one its contact is in today. */
const audOf = (x: { ct: string; aud?: string }) => { if (x.aud) return x.aud; const c = C(x.ct); return c ? audiencesOf(c)[0]?.k ?? null : null; };
export type AudienceRow = { ini: string; m: ReportMetrics; auds: { k: string; n: string; m: ReportMetrics }[] };
/** How many calls ended with each result, most first. */
export function resultsReport(src: CallSource, day: string, from = day): { out: string; n: number }[] {
  const by = new Map<string, number>();
  for (const r of src.calls(from, day)) if (r.out) by.set(r.out, (by.get(r.out) ?? 0) + 1);
  return [...by].map(([out, n]) => ({ out, n })).sort((a, b) => b.n - a.n || a.out.localeCompare(b.out));
}
/** The day (or the days from `from` to it) by initiative and audience. Calls to contacts in no audience go in a last row without a name. */
export function audienceReport(src: CallSource, day: string, from = day): AudienceRow[] {
  const rs = src.calls(from, day), of = (k: string) => rs.filter(r => r.aud === k);
  const rows = initiatives().map(ini => {
    const l = AUDIENCES.filter(a => a.ini === ini);
    return { ini, m: metricsOf(l.flatMap(a => of(a.k))), auds: l.filter(a => a.active || of(a.k).length).map(a => ({ k: a.k, n: a.n, m: metricsOf(of(a.k)) })) };
  }).filter(r => r.auds.length);
  const none = rs.filter(r => !r.aud || !audBy(r.aud));
  return none.length ? [...rows, { ini: '', m: metricsOf(none), auds: [] }] : rows;
}

/** The team's numbers for each of the `n` days that end on `day` (oldest first): the trend chart. */
export function dailySeries(src: CallSource, day: string, n = 14, given?: RepKey[]): { day: string; m: ReportMetrics }[] {
  const days = Array.from({ length: n }, (_, i) => iso(addDays(day, i - n + 1)));
  const all = src.calls(days[0], day), reps = given ?? repsIn(all);
  const rs = all.filter(x => (reps as string[]).includes(x.rep));
  return days.map(d => ({ day: d, m: metricsOf(rs.filter(x => x.at.slice(0, 10) === d)) }));
}

/** "12%", or "–" when there is nothing to divide by. */
export const fmtRate = (v: number | null) => v == null ? '–' : Math.round(v * 100) + '%';
/** Change against last week: counts in units, rates in percentage points. null when either side has no rate. */
export function trend(m: ReportMetrics, prev: ReportMetrics, k: ReportKey): number | null {
  const a = m[k], b = prev[k];
  if (a == null || b == null) return null;
  return REPORT_METRICS.find(x => x.k === k)!.rate ? Math.round(a * 100) - Math.round(b * 100) : a - b;
}

/** Today's date in California ('YYYY-MM-DD'): the default day of Reports. */
export const pacificDay = (d: Date = new Date()) =>
  new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Los_Angeles', year: 'numeric', month: '2-digit', day: '2-digit' }).format(d);
