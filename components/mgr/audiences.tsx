'use client';
/* Campaign Management > Audiences: the list by initiative, and the modals to edit an audience (filter,
 * order, script and offer) and the initiatives. Not in the artifact. Logic: lib/domain/audiences.ts. */
import { AUDIENCES, FIELDS, OPS, ORDERS, audienceError, countAudiences, filterText, initiatives, noValue, type Cond } from '@/lib/domain';
import { dispatch, inp, on } from '@/lib/state/actions';
import { can } from '@/lib/state/auth';
import type { Modal } from '@/lib/state/store';
import { Icon, Pill } from '@/components/ui';
import type { ModalDef } from './modals';

const COLS = 'grid-cols-[minmax(0,1.1fr)_minmax(0,1.8fr)_110px_120px_110px_44px]';
const num = (n: number) => n.toLocaleString('en-US');

export function AudienceList() {
  const man = can('mgr.manage'), n = countAudiences(AUDIENCES);
  return <section className="mb-[18px]" data-audiences>
    <div className="toolbar"><h2 className="rsec m-0">Audiences</h2><span className="sp" />
      {man ? <><button className="btn sec sm" {...on('iniedit')}>Initiatives</button><button className="btn sec sm" {...on('newaud')}><Icon n="plus" s={14} />New audience</button></> : null}</div>
    {initiatives().map(ini => {
      const l = AUDIENCES.filter(a => a.ini === ini);
      return <div className="grp" key={ini} data-ini={ini}>
        <div className="grp-h"><i />{ini}<span className="n">{l.length}</span></div>
        {l.length ? <div className="rows">
          <div className={`row head ${COLS}`}><span>Audience</span><span>Who is in it</span><span>Contacts</span><span>Eligible today</span><span>Status</span><span /></div>
          {l.map(a => <div key={a.k} className={`row ${COLS}`} data-audience={a.k}>
            <div className="t"><b>{a.n}</b><small>{a.order.map(k => ORDERS[k]).join(', then ')}</small></div>
            <div className="cell whitespace-normal">{filterText(a)}</div>
            <div className="cell"><b>{num(n[a.k].all)}</b><small className="min-[901px]:hidden">contacts</small></div>
            <div className="cell"><b>{num(n[a.k].ok)}</b><small className="min-[901px]:hidden">eligible today</small></div>
            <div className="cell"><Pill t={a.active ? 'Active' : 'Inactive'} cls={a.active ? 'green dot' : ''} /></div>
            <div className="cell">{man ? <button className="ibtn" {...on('audedit', a.k)} aria-label={`Edit audience ${a.n}`} title="Edit"><Icon n="edit" s={15} /></button> : null}</div>
          </div>)}
        </div> : <p className="sm muted m-[0_4px]">No audiences yet.</p>}
      </div>;
    })}
  </section>;
}

const Sel = ({ label, value, opts, act, id }: { label: string; value: string; opts: [string, string][]; act: string; id: string }) =>
  <span className="selw audsel"><select aria-label={label} value={value} onChange={e => dispatch(act, `${id}|${e.currentTarget.value}`)}>{opts.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select><Icon n="chd" s={16} /></span>;

function CondRow({ x, g, i }: { x: Cond; g: number; i: number }) {
  const f = FIELDS[x.f], id = `${g}|${i}`;
  return <div className="flex flex-wrap gap-[8px] items-center" data-cond={id}>
    <Sel label="Field" value={x.f} opts={Object.entries(FIELDS).map(([k, d]) => [k, d.n])} act="audfield" id={id} />
    <Sel label="Condition" value={x.op} opts={OPS[f.t]} act="audop" id={id} />
    {noValue(x.op) ? null : f.t === 'opt'
      ? <span className="tchips">{f.opts!().map(([v, l]) => <button key={v} type="button" className="tchip" {...on('audopt', `${id}|${v}`)} aria-pressed={x.v.includes(v)}>{l}</button>)}</span>
      : <input key={x.f + x.op} className="fld audin" type={f.t === 'num' || x.op === 'last' ? 'number' : f.t === 'date' ? 'date' : 'text'} aria-label={`Value of ${f.n}`} defaultValue={x.v[0] ?? ''} {...inp(`audval.${g}.${i}`)} />}
    <button className="ibtn red" {...on('auddelc', id)} aria-label="Remove condition" title="Remove"><Icon n="x" s={14} /></button>
  </div>;
}

export function audienceModal(m: Modal): ModalDef {
  const any = m.any as Cond[][], order = m.order as string[];
  const err = audienceError({ n: m.n, ini: m.ini, any, order });
  const n = countAudiences([{ k: 'x', any }]).x;
  return {
    t: m.edit ? 'Edit audience' : 'New audience', s: 'Contacts enter and leave by themselves when their data changes. The next allocation uses the change.', wide: true,
    body: <>
      <div className="frow">
        <div><label className="lbl" htmlFor="audn">Name <em>*</em></label><input className="fld" id="audn" defaultValue={m.n} {...inp('audtxt.n')} /></div>
        <div><label className="lbl">Initiative <em>*</em></label><Sel label="Initiative" value={m.ini} opts={initiatives().map(x => [x, x])} act="audini" id="i" /></div>
      </div>
      <label className="lbl">Who is in it <em>*</em></label>
      {/* The version changes when a condition is added or removed: the inputs are drawn again with their values */}
      {any.map((g, gi) => <div key={`${m.ver}:${gi}`} data-condgroup={gi}>
        {gi ? <p className="sm muted m-[8px_0]"><b>or</b></p> : null}
        <div className="card p-[12px] m-0 flex flex-col gap-[8px]">
          {g.map((x, i) => <div key={i}>{i ? <p className="sm muted m-[0_0_8px]"><b>and</b></p> : null}<CondRow x={x} g={gi} i={i} /></div>)}
          <div><button className="btn ghost sm" {...on('audaddc', gi)}><Icon n="plus" s={14} />And</button></div>
        </div>
      </div>)}
      <div className="toolbar mt-[8px] mb-0"><button className="btn sec sm" {...on('audaddg')}><Icon n="plus" s={14} />Or another group</button><span className="sp" />
        <span className="sm" data-audcount><b>{num(n.all)}</b> contacts match, <b>{num(n.ok)}</b> eligible today</span></div>
      <label className="lbl">Who goes first</label>
      <div className="tchips">{Object.entries(ORDERS).map(([k, l]) => { const ix = order.indexOf(k); return <button key={k} type="button" className="tchip" {...on('audorder', k)} aria-pressed={ix >= 0}>{ix >= 0 ? <small>{ix + 1}</small> : null}{l}</button>; })}</div>
      <p className="sm muted m-[6px_0_0]">Applied in the order you pick them, for reps with active percentages. The others follow P1 to P5.</p>
      <label className="lbl" htmlFor="audscript">Script</label>
      <textarea className="fld" id="audscript" defaultValue={m.script} {...inp('audtxt.script')} placeholder="Hi {first_name}, this is {rep} with Arzuman Brothers. I am calling about {address}…" />
      <p className="sm muted m-[4px_0_0]">{'{first_name}'}, {'{rep}'}, {'{address}'} and {'{area}'} are filled in for each contact. Empty: the draft script.</p>
      <label className="lbl" htmlFor="audoffer">Offer</label>
      <textarea className="fld min-h-[70px]" id="audoffer" defaultValue={m.offer} {...inp('audtxt.offer')} />
      {m.edit ? <><label className="lbl">Status</label><div className="segs"><button className="seg" {...on('audact', '1')} aria-pressed={m.active}>Active</button><button className="seg" {...on('audact', '0')} aria-pressed={!m.active}>Inactive</button></div></> : null}
    </>,
    foot: <><span className="l" role="status">{err ?? ''}</span><button className="btn sec" {...on('mclose')}>Cancel</button><button className="btn pri" {...on('audsave')} disabled={!!err}>{m.edit ? 'Save audience' : 'Create audience'}</button></>,
  };
}

export function initiativesModal(m: Modal): ModalDef {
  const rows = m.rows as { id: number; o: string; n: string }[];
  return {
    t: 'Initiatives', s: 'They group the audiences. Renaming one moves its audiences with it.',
    body: <div className="flex flex-col gap-[8px]">
      {rows.map((r, i) => {
        const used = AUDIENCES.filter(a => r.o && a.ini === r.o).length;
        return <div key={r.id} className="flex gap-[8px] items-center">
          <input className="fld" aria-label={`Initiative ${i + 1}`} defaultValue={r.n} {...inp(`ini.${r.id}`)} />
          {used ? <span className="sm muted whitespace-nowrap">{used} audience{used === 1 ? '' : 's'}</span> : <button className="ibtn red" {...on('inidel', r.id)} aria-label={`Remove initiative ${i + 1}`} title="Remove"><Icon n="x" s={14} /></button>}
        </div>;
      })}
      <div><button className="btn sec sm" {...on('iniadd')}><Icon n="plus" s={14} />Add initiative</button></div>
    </div>,
    foot: <><button className="btn sec" {...on('mclose')}>Cancel</button><button className="btn pri" {...on('inisave')}>Save</button></>,
  };
}
