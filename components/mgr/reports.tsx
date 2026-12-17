'use client';
/* Outreach Manager > Reports: the one dashboard (not in the artifact).
 *   1. The results of a period (the control in the header scopes them): number tiles with their change and
 *      their last days, the activity by day, the results of the calls, calls and rates by rep, and audiences.
 *   2. Today's lists, always live: what is reserved and documented, and See list, Reassign.
 * The numbers come from the metrics service (lib/domain/report.ts), which reads a call source: today the
 * results recorded in the app. */
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import type React from 'react';
import {
  CTS, DAY, P, REPS, REPORT_METRICS, TODAY, appCallSource, audienceReport, campsName, dailyReport, dailySeries, resultsReport, docOf, dupCheck, elig, fmtRate, fmtS, fmtT, fmtWD, listOf, openOf, ownerOf, pacificDay, trend,
  nameOf, type Period, type ReportKey, type ReportMetrics, type RepKey,} from '@/lib/domain';
import { on, reportPeriod } from '@/lib/state/actions';
import { Avatar, Bar, Icon, PageHeader, Pill } from '@/components/ui';
import { PeriodPicker } from './period';

const isRate = (k: ReportKey) => !!REPORT_METRICS.find(x => x.k === k)!.rate;
const val = (m: ReportMetrics, k: ReportKey) => isRate(k) ? fmtRate(m[k]) : (m[k] ?? 0).toLocaleString('en-US');

/* ----- Today's lists ----- */
function RepToday({ r }: { r: RepKey }) {
  const d = DAY[r], all = d.list.length, dn = docOf(r).length + listOf(r).filter(c => !d.done[c.k] && (c.stop || P(c.prop).lead)).length;
  const own = listOf(r).filter(c => ownerOf(c) === r).length;
  const st = d.st === 'off' ? <Pill t="Off today" /> : d.st === 'started' ? <Pill t={'Calling since ' + fmtT(d.startedAt!)} cls="green dot" /> : d.st === 'ended' ? <Pill t={'Ended ' + fmtT(d.endedAt!)} /> : <Pill t="Not started" cls="amber dot" />;
  return <div className={`repc ${d.st === 'off' ? 'off' : ''}`} data-rep-card={r}>
    <div className="h"><Avatar k={r} /><div><b>{nameOf(r)}</b><small>{campsName(r) || 'No active campaign'}</small></div><span className="r">{st}</span></div>
    <div><div className="sm flex justify-between repc-prog"><span>{dn} of {all} documented</span><span className="muted">{own} own follow-up{own === 1 ? '' : 's'}</span></div><Bar n={dn} d={all} /></div>
    <div className="foot"><button className="btn sec sm" {...on('replist', r)}><Icon n="list" s={14} />See list</button><button className="btn sec sm" {...on('reassign', r)} disabled={!openOf(r).length}><Icon n="shuffle" s={14} />Reassign</button></div>
  </div>;
}

/* ----- Chart plumbing: width, tooltip ----- */
function useWidth<T extends HTMLElement>() {
  const ref = useRef<T>(null);
  const [w, setW] = useState(640);
  useLayoutEffect(() => {
    const el = ref.current; if (!el) return;
    const ro = new ResizeObserver(([e]) => setW(Math.max(240, Math.round(e.contentRect.width))));
    ro.observe(el); setW(Math.max(240, Math.round(el.getBoundingClientRect().width)));
    return () => ro.disconnect();
  }, []);
  return [ref, w] as const;
}
type Tip = { x: number; y: number; title: string; rows: { key?: string; v: string; l: string }[] } | null;
/** One tooltip per chart: values lead, labels follow; series keyed with a short line. */
function Tooltip({ tip }: { tip: Tip }) {
  const ref = useRef<HTMLDivElement>(null);
  const [left, setLeft] = useState(0);
  useEffect(() => {
    if (!tip || !ref.current) return;
    const box = ref.current.offsetParent as HTMLElement | null, w = ref.current.offsetWidth;
    setLeft(Math.max(0, Math.min(tip.x + 14, (box?.clientWidth ?? 9999) - w)));
  }, [tip]);
  if (!tip) return null;
  return <div ref={ref} className="vtip" role="status" style={{ left, top: tip.y }} data-chart-tip>
    <b className="vtip-t">{tip.title}</b>
    {tip.rows.map((r, i) => <div key={i} className="vtip-r">{r.key ? <i className="vkey" style={{ background: `var(${r.key})` }} /> : <i className="vkey none" />}<b>{r.v}</b><span>{r.l}</span></div>)}
  </div>;
}
const Legend = ({ items, line }: { items: [string, string][]; line?: boolean }) =>
  <div className="vlegend">{items.map(([l, c]) => <span key={l}><i className={line ? 'vkey' : 'vsw'} style={{ background: `var(${c})` }} />{l}</span>)}</div>;
/** The numbers behind a chart, without hovering. */
function NumbersTable({ head, rows }: { head: string[]; rows: (string | number)[][] }) {
  return <details className="vtable"><summary>See the numbers</summary><table className="ptbl"><tbody>
    <tr>{head.map((h, i) => <th key={h} className={i ? 'n' : ''}>{h}</th>)}</tr>
    {rows.map((r, i) => <tr key={i}>{r.map((c, j) => <td key={j} className={j ? 'n' : ''}>{c}</td>)}</tr>)}
  </tbody></table></details>;
}
const repTip = (rep: RepKey, m: ReportMetrics, prev: ReportMetrics, prevDates: string) => ({
  title: nameOf(rep),
  rows: [...REPORT_METRICS.map(x => ({ v: val(m, x.k), l: x.n })), { v: `${val(prev, 'calls')} calls, ${val(prev, 'leads')} leads`, l: prevDates }],
});

/* ----- Calls by rep, split by result (an ordered ramp: deeper in the funnel, darker) ----- */
const STAGES: [string, string][] = [['No answer', '--vz-o1'], ['Connected', '--vz-o2'], ['Conversation', '--vz-o3'], ['Lead', '--vz-o4']];
function stagesOf(m: ReportMetrics) {
  const a = m.calls, l = Math.min(m.leads, a), v = Math.max(0, Math.min(m.convos, a) - l), c = Math.max(0, Math.min(m.connects, a) - l - v);
  return [a - l - v - c, c, v, l];
}
function CallsByRep({ rows, prevDates }: { rows: { rep: RepKey; m: ReportMetrics; prev: ReportMetrics }[]; prevDates: string }) {
  const [tip, setTip] = useState<Tip>(null);
  const box = useRef<HTMLDivElement>(null);
  const sorted = [...rows].sort((a, b) => b.m.calls - a.m.calls || REPS.indexOf(a.rep) - REPS.indexOf(b.rep));
  const max = Math.max(1, ...rows.map(r => r.m.calls));
  const show = (e: React.PointerEvent | React.FocusEvent, r: (typeof rows)[number]) => {
    const b = box.current!.getBoundingClientRect(), t = (e.currentTarget as HTMLElement).getBoundingClientRect();
    const x = 'clientX' in e ? e.clientX - b.left : t.left - b.left + t.width / 2;
    setTip({ x, y: t.bottom - b.top + 6, ...repTip(r.rep, r.m, r.prev, prevDates) });
  };
  return <div className="card vcard" data-chart="calls-by-rep"><h3>Calls by rep</h3><Legend items={STAGES} />
    <div className="vbox" ref={box} onPointerLeave={() => setTip(null)}>
      {sorted.map(r => { const st = stagesOf(r.m); return <div key={r.rep} className="vrow" data-rep={r.rep} tabIndex={0} onPointerMove={e => show(e, r)} onFocus={e => show(e, r)} onBlur={() => setTip(null)} aria-label={`${nameOf(r.rep)}: ${REPORT_METRICS.map(x => `${x.n} ${val(r.m, x.k)}`).join(', ')}`}>
        <span className="vlbl"><Avatar k={r.rep} sm />{nameOf(r.rep)}</span>
        <span className="vtrack"><span className="vstack" style={{ width: `${(r.m.calls / max) * 100}%` }}>{st.map((n, i) => n ? <i key={i} style={{ flexGrow: n, background: `var(${STAGES[i][1]})` }} /> : null)}</span><b className="vval">{r.m.calls}</b></span>
      </div>; })}
      <Tooltip tip={tip} />
    </div>
    <NumbersTable head={['Rep', ...STAGES.map(s => s[0]), 'Calls Made']} rows={sorted.map(r => [nameOf(r.rep), ...stagesOf(r.m), r.m.calls])} />
  </div>;
}

/* ----- Activity by day: one axis (all counts of calls), crosshair tooltip. For more than one day, also the
 * calls of the period before, day against day, in gray ----- */
const LINES: [ReportKey, string, string][] = [['calls', 'Calls Made', '--vz-c1'], ['connects', 'Connects', '--vz-c2'], ['leads', 'New Leads', '--vz-c3']];
type Series = { day: string; m: ReportMetrics }[];
function TeamTrend({ series, before, title }: { series: Series; before: Series | null; title: string }) {
  const [ref, w] = useWidth<HTMLDivElement>();
  const [hi, setHi] = useState<number | null>(null);
  const H = 264, L = 36, R = 92, T = 12, B = 26, iw = w - L - R, ih = H - T - B;
  const top = Math.max(4, ...series.map(s => s.m.calls), ...(before ?? []).map(s => s.m.calls));
  const step = top <= 8 ? 2 : top <= 20 ? 5 : top <= 50 ? 10 : top <= 100 ? 25 : top <= 250 ? 50 : top <= 500 ? 100 : 250;
  const yMax = Math.ceil(top / step) * step, ticks = Array.from({ length: yMax / step + 1 }, (_, i) => i * step);
  const last = series.length - 1, every = Math.max(1, Math.ceil(series.length / Math.max(2, Math.floor(iw / 58))));
  const x = (i: number) => L + (last ? (i * iw) / last : iw / 2), y = (v: number) => T + ih - (v / yMax) * ih;
  const pick = (cx: number) => Math.max(0, Math.min(last, Math.round(((cx - L) / iw) * last)));
  const path = (of: Series, k: ReportKey) => of.map((s, i) => `${x(i)},${y(s.m[k] as number)}`).join(' ');
  const ends = LINES.map(([k, l]) => ({ k, l, y: y(series[last].m[k] as number) }));
  // End labels never overlap and never leave the chart: spread them down, then pull the group up if
  // the last one would fall below the baseline (all lines at 0 at the start of a day)
  ends.sort((p, q) => p.y - q.y);
  for (let i = 1; i < ends.length; i++) if (ends[i].y - ends[i - 1].y < 14) ends[i].y = ends[i - 1].y + 14;
  const over = ends[ends.length - 1].y - (T + ih);
  if (over > 0) for (const e of ends) e.y -= over;
  const tip: Tip = hi == null ? null : { x: x(hi), y: T, title: fmtWD(series[hi].day), rows: [...LINES.map(([k, l, c]) => ({ key: c, v: val(series[hi].m, k), l })), { v: val(series[hi].m, 'convos'), l: 'Conversations' }, { v: val(series[hi].m, 'd2c'), l: 'Dial to Connect' }, ...(before ? [{ key: '--vz-prev', v: val(before[hi].m, 'calls'), l: `Calls on ${fmtS(before[hi].day)}` }] : [])] };
  return <div className="card vcard" data-chart="team-trend"><h3>{title}</h3><Legend items={[...LINES.map(([, l, c]) => [l, c] as [string, string]), ...(before ? [['Calls, period before', '--vz-prev'] as [string, string]] : [])]} line />
    <div className="vbox" ref={ref} onPointerLeave={() => setHi(null)}>
      <svg width={w} height={H} role="img" aria-label={`${title}: calls, connects and new leads by day, to ${fmtWD(series[last].day)}`}
        onPointerMove={e => setHi(pick(e.clientX - e.currentTarget.getBoundingClientRect().left))}>
        {ticks.map(t => <g key={t}><line x1={L} x2={L + iw} y1={y(t)} y2={y(t)} className="vgrid" /><text x={L - 8} y={y(t) + 4} className="vtick" textAnchor="end">{t}</text></g>)}
        {series.map((s, i) => (last - i) % every === 0 ? <text key={s.day} x={x(i)} y={H - 6} className="vtick" textAnchor="middle">{fmtS(s.day)}</text> : null)}
        {hi != null ? <line x1={x(hi)} x2={x(hi)} y1={T} y2={T + ih} className="vcross" /> : null}
        {before ? <polyline fill="none" stroke="var(--vz-prev)" strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" points={path(before, 'calls')} /> : null}
        <polygon fill="var(--vz-c1)" opacity={0.1} points={`${x(0)},${T + ih} ${path(series, 'calls')} ${x(last)},${T + ih}`} />
        {LINES.map(([k, , c]) => <polyline key={k} fill="none" stroke={`var(${c})`} strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" points={path(series, k)} />)}
        {LINES.map(([k, , c]) => <circle key={k} cx={x(hi ?? last)} cy={y(series[hi ?? last].m[k] as number)} r={4} fill={`var(${c})`} className="vdot" />)}
        {ends.map(e => { const n = series[last].m[e.k] as number, w0 = ({ calls: 'call', connects: 'connect', leads: 'lead' } as Record<string, string>)[e.k]; return <text key={e.k} x={L + iw + 10} y={e.y + 4} className="vend">{n} {w0}{n === 1 ? '' : 's'}</text>; })}
        {series.map((s, i) => <rect key={s.day} x={x(i) - iw / Math.max(1, last) / 2} y={T} width={iw / Math.max(1, last)} height={ih} fill="transparent" tabIndex={0} onFocus={() => setHi(i)} onBlur={() => setHi(null)} aria-label={`${fmtWD(s.day)}: ${LINES.map(([k, l]) => `${l} ${val(s.m, k)}`).join(', ')}`} />)}
      </svg>
      <Tooltip tip={tip} />
    </div>
    <NumbersTable head={['Day', 'Calls Made', 'Connects', 'Conversations', 'New Leads']} rows={series.map(s => [fmtWD(s.day), s.m.calls, s.m.connects, s.m.convos, s.m.leads])} />
  </div>;
}

/* ----- What happened in the calls: every result with its count and share, most first ----- */
function ResultsBars({ rows }: { rows: { out: string; n: number }[] }) {
  const all = rows.reduce((a, r) => a + r.n, 0), max = rows[0]?.n ?? 1;
  return <div className="card vcard" data-chart="results"><h3>Results of the calls</h3>
    {rows.length ? <ul className="vres">{rows.map(r => <li key={r.out} data-out={r.out}><span>{r.out}</span><b>{r.n}</b><small>{Math.round(r.n * 100 / all)}%</small><span className="vmeter"><span className="vbar" style={{ width: `${(r.n / max) * 100}%`, background: 'var(--vz-c1)' }} /></span></li>)}</ul>
      : <div className="vempty"><Icon n="call" s={22} /><b>No calls in this period</b><span>Each result appears here when a rep saves it.</span></div>}
  </div>;
}

/* ----- Conversion rates by rep: two bars per rep, 0 to 100% ----- */
const RATES: [ReportKey, string, string][] = [['d2c', 'Dial to Connect', '--vz-c2'], ['c2l', 'Connect to Lead', '--vz-c3']];
function RatesByRep({ rows, prevDates }: { rows: { rep: RepKey; m: ReportMetrics; prev: ReportMetrics }[]; prevDates: string }) {
  const [tip, setTip] = useState<Tip>(null);
  const box = useRef<HTMLDivElement>(null);
  const show = (e: React.PointerEvent | React.FocusEvent, r: (typeof rows)[number]) => {
    const b = box.current!.getBoundingClientRect(), t = (e.currentTarget as HTMLElement).getBoundingClientRect();
    setTip({ x: 'clientX' in e ? e.clientX - b.left : t.left - b.left + 40, y: t.bottom - b.top + 6, ...repTip(r.rep, r.m, r.prev, prevDates) });
  };
  return <div className="card vcard" data-chart="rates-by-rep"><h3>Conversion rates by rep</h3><Legend items={RATES.map(([, l, c]) => [l, c])} />
    <div className="vbox" ref={box} onPointerLeave={() => setTip(null)}>
      {rows.map(r => <div key={r.rep} className="vrow two" data-rep={r.rep} tabIndex={0} onPointerMove={e => show(e, r)} onFocus={e => show(e, r)} onBlur={() => setTip(null)} aria-label={`${nameOf(r.rep)}: ${RATES.map(([k, l]) => `${l} ${val(r.m, k)}`).join(', ')}`}>
        <span className="vlbl"><Avatar k={r.rep} sm />{nameOf(r.rep)}</span>
        <span className="vzbars">{RATES.map(([k, , c]) => <span key={k} className="vtrack"><span className="vmeter"><span className="vbar" style={{ width: `${Math.round(((r.m[k] as number | null) ?? 0) * 100)}%`, background: `var(${c})` }} /></span><b className="vval">{val(r.m, k)}</b></span>)}</span>
      </div>)}
      <Tooltip tip={tip} />
    </div>
    <NumbersTable head={['Rep', 'Dial to Connect', 'Connect to Lead']} rows={rows.map(r => [nameOf(r.rep), val(r.m, 'd2c'), val(r.m, 'c2l')])} />
  </div>;
}

/** "▲ 3 vs Oct 26" (points for a rate). Nothing while today has no calls: the day has not started. Gray
 * while the day is open; green or red only when it is over and the change is final. */
function Delta({ m, prev, k, vs, open }: { m: ReportMetrics; prev: ReportMetrics; k: ReportKey; vs: string; open: boolean }) {
  if (open && !m.calls) return <small className="rtrend">No calls yet today</small>;
  const t = trend(m, prev, k);
  if (t == null) return <small className="rtrend">Nothing to compare with</small>;
  return <small className={`rtrend ${open ? '' : t > 0 ? 'up' : t < 0 ? 'down' : ''}`} data-trend={t}>{t ? <em>{t > 0 ? '▲' : '▼'} {Math.abs(t).toLocaleString('en-US')}{isRate(k) ? Math.abs(t) === 1 ? ' pt' : ' pts' : ''}</em> : 'Same as'} {t ? 'vs ' : ''}{vs}</small>;
}
/** The last days of one number, without axes: the shape only (the values are in the chart below). A day
 * without a rate leaves a gap. */
function Spark({ series, k }: { series: Series; k: ReportKey }) {
  const W = 120, H = 30, vs = series.map(s => s.m[k] as number | null), max = Math.max(...vs.map(v => v ?? 0), isRate(k) ? 0.01 : 1), last = vs.length - 1;
  const at = (v: number, i: number) => [3 + (i * (W - 6)) / Math.max(1, last), H - 3 - (v / max) * (H - 6)];
  const runs: string[][] = [[]];
  vs.forEach((v, i) => { if (v == null) runs.push([]); else runs[runs.length - 1].push(at(v, i).join(',')); });
  const end = vs[last];
  return <svg className="spark" viewBox={`0 0 ${W} ${H}`} aria-hidden="true">
    {runs.map((r, i) => r.length > 1 ? <polyline key={i} points={r.join(' ')} /> : r.length ? <circle key={i} cx={r[0].split(',')[0]} cy={r[0].split(',')[1]} r={1.2} className="lone" /> : null)}
    {end != null ? <circle cx={at(end, last)[0]} cy={at(end, last)[1]} r={3} /> : null}
  </svg>;
}

/** The period by initiative and audience, with a bar for the calls. */
function AudienceTable({ p }: { p: Period }) {
  const rows = audienceReport(appCallSource, p.to, p.from), ms = REPORT_METRICS.filter(x => x.k !== 'convos' && x.k !== 'calls');
  const max = Math.max(1, ...rows.flatMap(r => [...r.auds.map(a => a.m.calls), r.auds.length ? 0 : r.m.calls]));
  const calls = (n: number, bar: boolean) => <td><span className="vtrack"><b className="vval">{n}</b>{bar ? <span className="vmeter"><span className="vbar" style={{ width: `${(n / max) * 100}%`, background: 'var(--vz-c1)' }} /></span> : null}</span></td>;
  return <div className="card vcard" data-report-audiences><h3>By initiative and audience</h3>
    <div className="overflow-x-auto"><table className="ptbl vaud"><tbody>
      <tr><th>Audience</th><th>Calls Made</th>{ms.map(x => <th key={x.k} className="n">{x.n}</th>)}</tr>
      {rows.flatMap(r => [
        <tr key={'i:' + r.ini} className="tot"><td>{r.ini || 'In no audience'}</td>{calls(r.m.calls, !r.auds.length)}{ms.map(x => <td key={x.k} className="n">{val(r.m, x.k)}</td>)}</tr>,
        ...r.auds.map(a => <tr key={a.k} data-aud-row={a.k}><td>{a.n}</td>{calls(a.m.calls, true)}{ms.map(x => <td key={x.k} className="n">{val(a.m, x.k)}</td>)}</tr>),
      ])}
    </tbody></table></div>
  </div>;
}

export function ReportsPage() {
  const p = reportPeriod(), one = p.n === 1, open = one && p.to === pacificDay();
  const r = dailyReport(appCallSource, p.to, undefined, p.from);
  // One day is shown at the end of its last 14
  const series = dailySeries(appCallSource, p.to, one ? 14 : p.n), before = one ? null : dailySeries(appCallSource, p.prevTo, p.n);
  const vs = one ? fmtS(p.prevTo) : 'before'; // the dates are in the header; here they would take two lines
  const reserved = CTS.filter(c => c.res && c.res.date === TODAY).length;
  const docd = REPS.reduce((a, x) => a + docOf(x).length, 0);
  const pool = CTS.filter(c => elig(c).k === 'pool').length;
  const dup = dupCheck();
  return <>
    <PageHeader t="Reports" sub={<span data-report-vs>Compared with {p.prevDates}</span>} more="One day is compared with the same day of the week before; a longer period, with the same number of days right before it. Today’s comparison has color once the day is over." acts={<PeriodPicker p={p} />} />
    <div className="kpis6" data-activity>{REPORT_METRICS.map(x => <div key={x.k} className="kpi" data-metric={x.k}><small>{x.n}</small><div><b>{val(r.team.m, x.k)}</b><Spark series={series} k={x.k} /></div><Delta m={r.team.m} prev={r.team.prev} k={x.k} vs={vs} open={open} /></div>)}</div>
    <div className="vgrid21">
      <TeamTrend series={series} before={before} title={one ? 'Activity, last 14 days' : 'Activity by day'} />
      <ResultsBars rows={resultsReport(appCallSource, p.to, p.from)} />
    </div>
    <div className="vgrid2">
      <CallsByRep rows={r.reps} prevDates={p.prevDates} />
      <RatesByRep rows={r.reps} prevDates={p.prevDates} />
    </div>
    <AudienceTable p={p} />

    <h2 className="rsec">Today’s lists<span>Live, {fmtWD(TODAY)}</span></h2>
    <div className="kpis4" data-today>
      <div className="stat"><small>Reserved today</small><b>{reserved}</b></div>
      <div className="stat"><small>Documented</small><b>{docd}</b></div>
      <div className="stat"><small>Eligible, not reserved</small><b>{pool.toLocaleString('en-US')}</b></div>
      <div className="stat"><small>Same house, two reps</small><b>{dup}</b>{dup ? <small className="rtrend down">Needs a fix</small> : null}</div>
    </div>
    <div className={`reps n${Math.min(3, REPS.length)}`}>{REPS.map(x => <RepToday key={x} r={x} />)}</div>
  </>;
}
