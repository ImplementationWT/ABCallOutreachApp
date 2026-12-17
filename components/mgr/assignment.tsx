'use client';
/* Global Assignment Rules: what each call result does, and the daily emails. Not in the artifact. */
import { OUT, activeOutcomes, mailRules } from '@/lib/domain';
import { dispatch, inp, on, setRecall } from '@/lib/state/actions';
import { can } from '@/lib/state/auth';
import { Icon, Pill } from '@/components/ui';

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
