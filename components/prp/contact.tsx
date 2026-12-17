'use client';
/* The contact's modal (Properties → Contacts, and Edit on a contact card of a property): the person,
 * editable with prp.edit (name, role, email, phones), and where it stands on each of its properties.
 * The actions are in lib/state/actions.ts (openct, ct*), the checks in lib/domain/contact-edit.ts. */
import { AUDS, C, CFG, CT_ROLES, OTHER_ROLES, P, elig, first, fmtS, nice, slotsOf, tidy, type CtPhone, type PhoneSt } from '@/lib/domain';
import { inp, on } from '@/lib/state/actions';
import { can } from '@/lib/state/auth';
import type { Modal } from '@/lib/state/store';
import { Icon, OutPill, Pill } from '@/components/ui';
import type { ModalDef } from '@/components/mgr/modals';

const PH_ST: [PhoneSt, string][] = [['untested', 'Not tried yet'], ['ok', 'Worked before'], ['bad', 'Wrong number']];

export function ctEditModal(m: Modal): ModalDef {
  const c = C(m.ct);
  if (!c) return { t: 'Contact', body: <div className="empty">Contact not found.</div>, foot: <button className="btn sec" {...on('mclose')}>Close</button> };
  const edit = can('prp.edit'), ro = !edit;
  const phones = m.phones as CtPhone[];
  return {
    t: nice(c.n), s: edit ? 'Edit the contact. The change applies to every property this person owns.' : 'You can see this contact; editing needs Properties: change.', wide: true,
    body: <div data-ctedit={c.k}>
      <div className="frow">
        <div><label className="lbl" htmlFor="ctfn">First name</label><input className="fld" id="ctfn" defaultValue={m.fn} readOnly={ro} {...inp('ct.fn')} /></div>
        <div><label className="lbl" htmlFor="ctln">Last name</label><input className="fld" id="ctln" defaultValue={m.ln} readOnly={ro} {...inp('ct.ln')} /></div>
      </div>
      <label className="lbl">Role</label>
      <div className="flex flex-wrap gap-[8px] items-center">
        <span className="segs">{CT_ROLES.map(r => <button key={r} className="seg" {...on('ctrole', r)} aria-pressed={m.role === r} disabled={ro}>{r}</button>)}</span>
        {m.role === 'Other' ? <input className="fld max-w-[240px]" id="ctother" aria-label="Relationship to the property" placeholder={OTHER_ROLES.join(', ')} defaultValue={m.other} readOnly={ro} {...inp('ct.other')} /> : null}
      </div>
      <label className="lbl" htmlFor="ctemail">Email</label>
      <input className="fld" id="ctemail" type="email" defaultValue={m.email} readOnly={ro} {...inp('ct.email')} />
      <label className="lbl">Phones</label>
      {phones.length ? null : <p className="sm muted m-0">No phone yet: the contact is out of the call lists until a number is added.</p>}
      <div className="flex flex-col gap-[8px]" data-ctphones>
        {phones.map((p, i) => <div key={p.id} className="flex flex-wrap gap-[8px] items-center" data-ctphone={p.id}>
          <input className="fld max-w-[200px]" type="tel" aria-label={`Phone ${i + 1}`} placeholder="(310) 555-0143" defaultValue={p.n} readOnly={ro} {...inp('ct.ph.' + p.id)} />
          <span className="segs">{PH_ST.map(([st, l]) => <button key={st} className="seg" {...on('ctphst', `${p.id}|${st}`)} aria-pressed={p.st === st} disabled={ro}>{l}</button>)}</span>
          {edit ? <button className="ibtn red" {...on('ctphdel', p.id)} aria-label={`Remove phone ${i + 1}`} title="Remove"><Icon n="x" s={14} /></button> : null}
        </div>)}
      </div>
      {edit ? <button className="btn sec sm mt-[8px]" {...on('ctphadd')}><Icon n="plus" s={14} />Add phone</button> : null}

      <label className="lbl mt-[16px]">Properties</label>
      <div className="rows">{slotsOf(c).map(s => {
        const p = P(s.prop), e = elig(s, true);
        return <div key={s.k} className="row grid-cols-[minmax(0,1.2fr)_150px_minmax(0,1fr)_auto]" data-ctslot={s.k}>
          <div className="t"><b>{nice(p?.addr ?? '') || 'No address'}</b><small>{p ? AUDS[p.aud].s : ''}</small></div>
          <div className="cell"><OutPill o={s.out} /><small>{s.att} of {CFG.maxAtt} attempts{s.lastAt ? `, ${fmtS(s.lastAt)}${s.rep ? ' by ' + first(s.rep) : ''}` : ''}</small></div>
          <div className="cell"><Pill t={tidy(e.why)} cls={e.tone} />{e.k === 'max' && can('mgr.manage') ? <button className="btn sec sm mt-[4px]" {...on('reactivate', s.k)}><Icon n="refresh" s={14} />Reactivate</button> : null}</div>
          <div className="cell"><button className="btn sec sm" {...on('ctopenprop', s.prop)}>Open property</button></div>
        </div>;
      })}</div>
    </div>,
    foot: edit
      ? <><button className="btn sec" {...on('mclose')}>Cancel</button><button className="btn pri" {...on('ctsave')}>Save contact</button></>
      : <button className="btn sec" {...on('mclose')}>Close</button>,
  };
}
