'use client';
/* The period of Reports: one control with the dates (always the same width) and the arrows, and a panel with the usual periods and a calendar
 * to pick a day or a range. Logic: periodOf (lib/domain/report.ts). */
import { useRef, useState } from 'react';
import { D, MON, PERIODS, WD, fmtS, iso, pacificDay, type Period } from '@/lib/domain';
import { dispatch, on } from '@/lib/state/actions';
import { Icon } from '@/components/ui';
import { useDismiss } from '@/components/ui/select';

export function PeriodPicker({ p }: { p: Period }) {
  const today = pacificDay();
  const box = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  const [month, setMonth] = useState('');
  /** The days picked in the calendar, not applied yet. */
  const [pick, setPick] = useState<{ from: string; to: string | null } | null>(null);
  useDismiss(open, () => setOpen(false), [box]);
  const toggle = () => { setMonth(p.to.slice(0, 7)); setPick(null); setOpen(!open); };
  const apply = (key: string) => { setOpen(false); dispatch('repper', key); };
  const from = pick ? pick.from : p.from, to = pick ? pick.to ?? pick.from : p.to;
  const day = (d: string) => setPick(pick && !pick.to && d > pick.from ? { from: pick.from, to: d } : { from: d, to: null });

  const [y, m] = (month || today).split('-').map(Number), blanks = new Date(y, m - 1, 1).getDay(), len = new Date(y, m, 0).getDate();
  const go = (n: number) => setMonth(iso(new Date(y, m - 1 + n, 1)).slice(0, 7));
  return <div className="per" ref={box} data-report-bar>
    <div className="per-c">
      <button type="button" {...on('repnav', -1)} aria-label="Previous period"><Icon n="chl" s={16} /></button>
      <button type="button" className="per-b" onClick={toggle} aria-haspopup="dialog" aria-expanded={open} data-report-period>
        <Icon n="cal" s={16} /><b data-report-day>{p.dates}</b><Icon n="chd" s={16} /></button>
      <button type="button" {...on('repnav', 1)} aria-label="Next period" disabled={p.to >= today}><Icon n="chr" s={16} /></button>
    </div>
    {open ? <div className="per-p" role="dialog" aria-label="Period of the report">
      <div className="per-l">{PERIODS.map(([k, n]) => { const sel = !pick && p.key === k; return <button key={k} type="button" aria-pressed={sel} data-period={k} onClick={() => apply(k)}>{n}{sel ? <Icon n="check" s={16} /> : null}</button>; })}</div>
      <div className="per-m">
        <div className="per-h"><button type="button" onClick={() => go(-1)} aria-label="Previous month"><Icon n="chl" s={16} /></button><b>{MON[m - 1]} {y}</b><button type="button" onClick={() => go(1)} disabled={month >= today.slice(0, 7)} aria-label="Next month"><Icon n="chr" s={16} /></button></div>
        <div className="per-g">
          {WD.map(d => <span key={d}>{d.slice(0, 2)}</span>)}
          {Array.from({ length: blanks }, (_, i) => <i key={i} />)}
          {Array.from({ length: len }, (_, i) => {
            const d = iso(new Date(y, m - 1, i + 1)), end = d === from || d === to, mid = d > from && d < to;
            return <button key={d} type="button" data-day={d} disabled={d > today} onClick={() => day(d)} aria-pressed={end || mid} aria-label={`${fmtS(d)}, ${D(d)!.getFullYear()}`}
              className={`${end ? 'end' : ''} ${mid ? 'mid' : ''} ${from !== to && d === from ? 'a' : ''} ${from !== to && d === to ? 'z' : ''} ${d === today ? 'now' : ''}`}><em>{i + 1}</em></button>;
          })}
        </div>
        <div className="per-f"><span>{!pick ? 'Pick a day, or the first and last day.' : pick.to ? `${fmtS(pick.from)} – ${fmtS(pick.to)}` : `${fmtS(pick.from)}. Pick another day for a range.`}</span>
          <button type="button" className="btn pri sm" disabled={!pick} onClick={() => pick && apply(`${pick.from}..${pick.to ?? pick.from}`)}>Apply</button></div>
      </div>
    </div> : null}
  </div>;
}
