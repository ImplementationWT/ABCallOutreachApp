'use client';
/* Global Assignment Rules: the sections that are not in the artifact. Assignment by rep (capacity and
 * audience percentages, lib/domain/profiles.ts), what each call result does, and the daily emails. */
import { AUDIENCES, BATCH_MAX, BATCH_MIN, CFG, OUT, REPS, activeOutcomes, mailRules, nameOf, pctTotal, profileAuds, profileError, profileOf, type RepProfile } from '@/lib/domain';
import { dispatch, inp, on, setRecall } from '@/lib/state/actions';
import { can } from '@/lib/state/auth';
import type { Modal } from '@/lib/state/store';
import { Avatar, Icon, Pill } from '@/components/ui';
import type { ModalDef } from './modals';

export function RepAssignment() {
  const auds = AUDIENCES.filter(a => REPS.some(r => profileAuds(r).includes(a) || CFG.reps?.[r]?.pct[a.k]));
  const man = can('mgr.manage');
  return <div className="card" data-area="reps"><h3><Icon n="users" s={16} />Assignment by rep</h3>
    <p className="sm muted m-[0_0_10px]">With active percentages, a rep gets their own callbacks first and the rest of the day is split between their audiences. Without them, the rep follows the common volume and the strict P1 to P5 order.</p>
    <div className="overflow-x-auto"><table className="ptbl"><tbody>
      <tr><th>Rep</th><th className="n">Capacity</th><th className="n">Batch</th>{auds.map(a => <th key={a.k} className="n">{a.n}</th>)}<th>Status</th><th /></tr>
      {REPS.map(r => {
        const p = CFG.reps?.[r], act = profileOf(r);
        return <tr key={r} data-profile={r}>
          <td><span className="inline-flex items-center gap-[8px]"><Avatar k={r} sm />{nameOf(r)}</span></td>
          <td className="n">{p ? p.cap : '–'}</td><td className="n">{p ? p.batch : '–'}</td>
          {auds.map(a => <td key={a.k} className="n">{p ? `${p.pct[a.k] ?? 0}%` : '–'}</td>)}
          <td>{act ? <Pill t="Active" cls="green dot" /> : p ? <Pill t={`Draft, ${pctTotal(p)}%`} cls="amber" /> : <Pill t="Common rule" />}</td>
          <td className="n">{man ? <button className="ibtn" {...on('profedit', r)} aria-label={`Edit the assignment of ${nameOf(r)}`} title="Edit"><Icon n="edit" s={15} /></button> : null}</td>
        </tr>;
      })}
    </tbody></table></div>
  </div>;
}

export function profileModal(m: Modal): ModalDef {
  const p: RepProfile = { cap: m.cap, batch: m.batch, pct: m.pct, on: true }, err = profileError(p), auds = profileAuds(m.r);
  return {
    t: `Assignment of ${nameOf(m.r)}`, s: 'The next allocation uses the change; contacts already in today’s list stay there.',
    body: <>
      <div className="frow">
        <div><label className="lbl" htmlFor="profcap">Daily capacity</label><input className="numin" id="profcap" type="number" min={1} defaultValue={m.cap} {...inp('prof.cap')} /> <span className="sm muted">contacts, callbacks included</span></div>
        <div><label className="lbl" htmlFor="profbatch">Each batch</label><input className="numin" id="profbatch" type="number" min={BATCH_MIN} max={BATCH_MAX} defaultValue={m.batch} {...inp('prof.batch')} /> <span className="sm muted">{BATCH_MIN} to {BATCH_MAX} contacts</span></div>
      </div>
      <label className="lbl">Share of each audience</label>
      {auds.length ? <table className="ptbl"><tbody>
        {auds.map(a => <tr key={a.k}><td><b>{a.n}</b><br /><span className="sm muted">{a.ini}</span></td><td className="n"><input className="numin" type="number" min={0} max={100} aria-label={`Percentage of ${a.n}`} defaultValue={m.pct[a.k] ?? 0} {...inp(`prof.pct.${a.k}`)} /> %</td></tr>)}
        <tr className="tot"><td>Total</td><td className="n" data-pcttotal>{pctTotal(p)}%</td></tr>
      </tbody></table> : <p className="sm muted m-0">This rep is in no campaign. Add them to one in Campaign Management first.</p>}
      <p className="sm muted mt-[8px]">When an audience has no contacts left, its share goes to the rep’s other audiences. An audience at 0% is never used.</p>
    </>,
    foot: <><span className="l" role="status">{err ?? ''}</span><button className="btn sec" {...on('mclose')}>Cancel</button><button className="btn sec" {...on('profsave', 'draft')}>Save without activating</button><button className="btn pri" {...on('profsave', 'on')} disabled={!!err}>Save and activate</button></>,
  };
}

/** What each result does, from the outcome catalog; the waiting time can be changed. */
export function OutcomeRules() {
  const man = can('mgr.manage');
  return <div className="card" data-area="outcomes"><h3><Icon n="call" s={16} />After each call result</h3>
    <div className="overflow-x-auto"><table className="ptbl"><tbody>
      <tr><th>Result</th><th>Can be called again after</th><th>Who calls</th><th>Attempt</th></tr>
      {activeOutcomes().map(k => {
        const d = OUT[k];
        return <tr key={k} data-outcome={k}>
          <td><b>{k}</b></td>
          <td>{d.lead ? 'Goes to sales' : d.final ? 'Never' : d.needsFollowUp ? 'The date and time the rep sets' : <span className="inline-flex items-center gap-[6px] whitespace-nowrap">
            <input key={d.recallDays} className="numin" type="number" min={1} aria-label={`Days to wait after ${k}`} defaultValue={d.recallDays} readOnly={!man} onBlur={e => { const n = Number(e.currentTarget.value); if (n !== d.recallDays) setRecall(k, { recallDays: n }); }} />
            <span className="segs flex-nowrap">{([[false, 'business days'], [true, 'days']] as const).map(([v, l]) => <button key={l} className="seg" aria-pressed={d.calendarDays === v} disabled={!man} onClick={() => { if (d.calendarDays !== v) setRecall(k, { calendarDays: v }); }}>{l}</button>)}</span></span>}</td>
          <td>{d.lead || d.final ? '–' : d.sameRep ? <Pill t="Same rep" cls="violet" /> : <Pill t="Any rep" />}</td>
          <td>{d.countsAsAttempt ? 'Counts' : 'Does not count'}</td>
        </tr>;
      })}
    </tbody></table></div>
    <p className="sm muted mt-[8px]">A change applies to the next results; dates already set stay. Wrong Number only invalidates that number. Do Not Contact takes the person out everywhere, with all their properties and anyone with the same phone.</p>
  </div>;
}

export function DailyMail() {
  const m = mailRules(), man = can('mgr.manage');
  const sw = (k: 'summary' | 'lists', v: boolean) => <span className="segs flex-nowrap">{[true, false].map(x => <button key={String(x)} className="seg" {...on('mailset', `${k}|${x ? 1 : 0}`)} aria-pressed={v === x} disabled={!man}>{x ? 'On' : 'Off'}</button>)}</span>;
  return <div className="card" data-area="mail"><h3><Icon n="mail" s={16} />Daily emails</h3>
    <p className="sm muted m-[0_0_8px]">Monday to Saturday, in Pacific time.</p>
    <div className="flex items-center gap-[12px]"><div className="flex-1"><b>7:00 PM, summary of the day</b><br /><span className="sm muted">Calls Made, Connects and New Leads, by rep and for the team.</span></div>{sw('summary', m.summary)}</div>
    <label className="lbl" htmlFor="mailto">Who gets the summary</label>
    <input className="fld" id="mailto" key={m.to.join()} defaultValue={m.to.join(', ')} readOnly={!man} placeholder="name@company.com, name@company.com" {...inp('mailto')} onBlur={() => dispatch('mailto')} />
    <div className="flex items-center gap-[12px] mt-[14px]"><div className="flex-1"><b>7:30 AM, each rep’s call list</b><br /><span className="sm muted">Sent to the email each rep has in Users.</span></div>{sw('lists', m.lists)}</div>
  </div>;
}
