'use client';
/* Global Assignment Rules > the priorities of every rep (Andrew's mockup, Dec 2026): one column per rep,
 * P1 to P5 with an audience and its share of the day, the total, and the capacity and batch. The changes
 * are kept here until Save assignment rules. Logic: lib/domain/profiles.ts. */
import { useState } from 'react';
import { AUDIENCES, BATCH_MAX, BATCH_MIN, CFG, PRIS, REPS, audName, nameOf, newProfile, pctTotal, profileAuds, profileError, type Priority, type RepProfile } from '@/lib/domain';
import { can } from '@/lib/state/auth';
import { bump, toast } from '@/lib/state/store';
import { Avatar, Icon } from '@/components/ui';
import { Select } from '@/components/ui/select';

const saved = (r: string): RepProfile => {
  const p = CFG.reps?.[r], base = newProfile();
  return p ? { cap: p.cap, batch: p.batch, priorities: p.priorities ?? base.priorities, on: p.on } : base;
};
const same = (a: RepProfile, b: RepProfile) => JSON.stringify([a.cap, a.batch, a.priorities]) === JSON.stringify([b.cap, b.batch, b.priorities]);
/** The text of a number field as a whole number (empty: 0). */
const int = (s: string) => Math.max(0, Math.round(Number(s) || 0));

export function RepPriorities() {
  const man = can('mgr.manage');
  const [draft, setDraft] = useState<Record<string, RepProfile>>({});
  const of = (r: string) => draft[r] ?? saved(r);
  const errorOf = (r: string) => profileError(of(r), profileAuds(r).map(a => a.k));
  const isSet = (r: string) => !!draft[r] || !!CFG.reps?.[r];
  const changed = REPS.filter(r => draft[r]), bad = REPS.filter(r => errorOf(r));
  const canSave = changed.length > 0 && changed.every(r => !errorOf(r));

  const edit = (r: string, x: Partial<RepProfile>) => setDraft(d => {
    const next = { ...(d[r] ?? saved(r)), ...x }, rest = { ...d };
    delete rest[r];
    return same(next, saved(r)) ? rest : { ...rest, [r]: next };
  });
  const slot = (r: string, i: number, x: Partial<Priority>) => edit(r, { priorities: of(r).priorities.map((p, j) => j === i ? { ...p, ...x } : p) });
  const save = () => {
    if (!canSave) return;
    CFG.reps = { ...CFG.reps, ...Object.fromEntries(changed.map(r => [r, { ...draft[r], on: true }])) };
    toast(`Assignment rules saved for ${changed.map(nameOf).join(', ')}. The next allocation uses them`);
    setDraft({}); bump();
  };

  return <section className="am" data-area="reps">
    <div className="op-h am-h">
      <div><span className="am-eye">Assignment engine</span><h1>Global Assignment Rules</h1><p>Assign an audience and allocation to each priority for every sales rep.</p></div>
      {man ? <div className="acts">
        <button className="btn sec" onClick={() => setDraft({})} disabled={!changed.length} data-act="amdiscard">Discard changes</button>
        <button className="btn pri" onClick={save} disabled={!canSave} data-act="amsave">Save assignment rules</button>
      </div> : null}
    </div>
    {!REPS.length ? <div className="empty">No sales reps yet. Create one in Users.</div> : <div className="am-b">
      <h2 className="rsec">Priorities by rep</h2>
      <div className={`am-scroll ${REPS.length === 1 ? 'one' : ''}`}><table className="am-t">
        <thead>
          <tr><td className="am-p" />{REPS.map(r => <th key={r} colSpan={2} scope="colgroup" className="am-rep"><span><Avatar k={r} />{nameOf(r)}</span></th>)}</tr>
          <tr className="am-sub"><th className="am-p" scope="col">Priority</th>{REPS.flatMap(r => [<th key={r + 'a'} scope="col" className="am-a">Audience</th>, <th key={r + 'p'} scope="col" className="am-n">Alloc. %</th>])}</tr>
        </thead>
        <tbody>
          {PRIS.map((pri, i) => <tr key={pri}>
            <th className="am-p" scope="row"><span className={`am-tag ${pri.toLowerCase()}`}>{pri}</span></th>
            {REPS.flatMap(r => {
              const p = of(r).priorities[i], auds = profileAuds(r), taken = of(r).priorities.map((x, j) => j === i ? null : x.aud);
              const gone = p.aud && !auds.some(a => a.k === p.aud) ? p.aud : null;
              // The active audiences the rep cannot have yet: shown, so it is clear why they cannot be picked
              const out = AUDIENCES.filter(a => a.active && a.k !== gone && !auds.includes(a));
              return [
                <td key={r + 'a'} className="am-a" data-slot={`${r}|${pri}`}><Select className={`am-sel ${p.aud ? '' : 'none'}`} label={`${nameOf(r)}, ${pri}: audience`} value={p.aud ?? ''} disabled={!man} onChange={v => slot(r, i, v ? { aud: v } : { aud: null, pct: 0 })} opts={[
                  { v: '', l: 'Unassigned' },
                  ...(gone ? [{ v: gone, l: audName(gone), hint: 'Not in their campaigns' }] : []),
                  ...auds.map(a => { const at = taken.indexOf(a.k); return { v: a.k, l: a.n, off: at >= 0, hint: at >= 0 ? `In ${PRIS[at]}` : undefined }; }),
                  ...out.map(a => ({ v: a.k, l: a.n, off: true, g: 'Add to one of their campaigns first' })),
                ]} /></td>,
                <td key={r + 'p'} className="am-n"><label className="am-pct"><input type="number" min={0} max={100} inputMode="numeric" aria-label={`${nameOf(r)}, ${pri}: percentage`} value={p.pct} disabled={!man || !p.aud} onFocus={e => e.currentTarget.select()} onChange={e => slot(r, i, { pct: int(e.currentTarget.value) })} /><span>%</span></label></td>,
              ];
            })}
          </tr>)}
        </tbody>
        <tfoot>
          <tr className="am-tot"><th className="am-p" scope="row">Total</th>{REPS.map(r => {
            const e = errorOf(r), t = pctTotal(of(r));
            return <td key={r} colSpan={2} className={e ? 'bad' : ''} data-total={r}><div><b>{t}%</b>{e ? <span>{isSet(r) ? e : 'Set this rep’s priorities to start allocating'}</span> : <span><Icon n="check" s={16} />Valid allocation</span>}</div></td>;
          })}</tr>
          <tr className="am-vol"><th className="am-p" scope="row">Volume</th>{REPS.map(r => <td key={r} colSpan={2}><div>
            <label><input className="numin" type="number" min={1} aria-label={`${nameOf(r)}: daily capacity`} value={of(r).cap} disabled={!man} onFocus={e => e.currentTarget.select()} onChange={e => edit(r, { cap: int(e.currentTarget.value) })} /> contacts a day</label>
            <label>in batches of <input className="numin" type="number" min={BATCH_MIN} max={BATCH_MAX} aria-label={`${nameOf(r)}: batch`} value={of(r).batch} disabled={!man} onFocus={e => e.currentTarget.select()} onChange={e => edit(r, { batch: int(e.currentTarget.value) })} /></label>
          </div></td>)}</tr>
        </tfoot>
      </table></div>
      <div className="am-f">
        <span><i aria-hidden="true" /><b>Contact sorting:</b> Never contacted first, then oldest contact activity first</span>
        <span className={bad.length ? 'bad' : 'ok'} data-am-all>{bad.length ? `${bad.length} rep${bad.length === 1 ? '' : 's'} without a valid allocation` : <><Icon n="check" s={16} />All allocations total 100%</>}</span>
      </div>
    </div>}
  </section>;
}
