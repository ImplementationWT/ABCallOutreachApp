import 'server-only';
/* The rep's writes, on the server (POST /api/work): save a call result, end and reopen the workday,
 * and the manager's Reassign. Each one is checked against the database (the contact must be in that
 * rep's list today) and runs in the same lock as the allocation (lib/db/server-state.ts). */
import type { Db } from 'mongodb';
import { C, CALLS, DAY, LEADS, audienceSplit, markWrong, OFFICE, OUT, P, endDay, handoffOf, hasDeal, leadPayload, nowPT, onHold, personOf, reactivate, reassignOpen, saveOutcome, setHandoff, syncLog, nameOf, type Contact, type PersonKey, type RepKey } from '@/lib/domain';
import { isSending, type HandoffJob } from './handoff';
import { HttpError, withState } from './server-state';

/** ph: index of the number the rep dialed (a Wrong Number marks that one); by default the next valid one. */
export type SaveInput = { ct: string; out: string; note?: string; fu?: string | null; key?: string; ph?: number | null };
const DATE_TIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/;

/** Saves the result of a call on a contact of the rep's list today. Checks, in this order: the
 * contact is in the rep's list; the result is an active outcome of the catalog; the follow-up date
 * and time when the outcome needs one, and never in the past; the dialed number is not one marked
 * wrong; and the same save (same key) is not written twice (a double click or a retry answers with the first one). */
export const saveResult = (db: Db, now: string, rep: RepKey, x: SaveInput, appUrl = '') => withState(db, now, (): { ok: true; call: number; dup?: true; handoff?: HandoffJob } => {
  const c = C(x.ct);
  if (!c) throw new HttpError(404, 'Contact not found');
  if (!DAY[rep].list.includes(c.k)) throw new HttpError(403, 'This contact is not in your list today');
  if (x.key) { const dup = CALLS.find(k => k.key === x.key); if (dup) return { ok: true, call: dup.id, dup: true }; }
  if (!x.out) throw new HttpError(400, 'Pick a result');
  const d = OUT[x.out];
  if (!d || !d.active) throw new HttpError(400, 'Pick a result from the list');
  let fu: string | null = null;
  if (d.needsFollowUp) {
    if (!x.fu || !DATE_TIME.test(x.fu)) throw new HttpError(400, 'Pick the date and time of the follow-up');
    if (x.fu <= now.slice(0, 16)) throw new HttpError(400, 'The follow-up must be later than now');
    fu = x.fu;
  }
  if (x.ph != null) {
    const ph = c.phones[x.ph];
    if (!Number.isInteger(x.ph) || !ph) throw new HttpError(400, 'Unknown phone number');
    if (ph.st === 'bad') throw new HttpError(400, 'That number is marked wrong: call another one');
    c.callPh = x.ph;
  } else c.callPh = null;
  const aud = audienceSplit(c).main?.k; // before the result changes the contact
  const fx = saveOutcome(c.k, rep, x.out, String(x.note ?? ''), fu);
  const call = CALLS[CALLS.length - 1];
  call.fx = fx;
  // The audience of the call, for Reports (a later change of the filters does not move it)
  if (aud) call.aud = aud;
  if (x.key) call.key = x.key.slice(0, 64);
  // An outcome that creates a lead goes to sales (a deal in monday, through n8n), after the response
  const handoff = d.lead ? queueHandoff(c, rep, x.out, now, appUrl) : null;
  return { ok: true, call: call.id, ...(handoff ? { handoff } : {}) };
});

/** Marks the hand-off of a new lead as pending and returns what to send, or null when this contact
 * already has a deal for this property (never sent twice). */
function queueHandoff(c: Contact, rep: PersonKey, out: string, at: string, appUrl: string): HandoffJob | null {
  if (hasDeal(handoffOf(c))) return null;
  const lead = P(c.prop).lead ?? null;
  setHandoff(c, { st: 'pending', at: nowPT(), deal: null, tries: 0, err: null, lead, rep, out });
  return { person: personOf(c).k, prop: c.prop, payload: leadPayload(c, { rep, outcome: out, at, lead, appUrl }) };
}

/** Send a hand-off again (the Outreach Manager, from monday sync): one that failed, or one left
 * pending (for example, the server restarted while it was retrying). */
export const retryHandoff = (db: Db, now: string, ct: string, appUrl = '') => withState(db, now, () => {
  const c = C(ct);
  if (!c) throw new HttpError(404, 'Contact not found');
  const h = handoffOf(c);
  if (!h) throw new HttpError(404, 'This contact was not handed off to sales');
  if (hasDeal(h)) throw new HttpError(409, 'This contact already has a deal in monday');
  if (isSending(personOf(c).k, c.prop)) throw new HttpError(409, 'It is being sent right now');
  const rep = (h.rep ?? c.rep ?? OFFICE) as PersonKey, out = h.out ?? c.out ?? '';
  const at = LEADS.find(l => l.k === h.lead)?.at ?? c.lastAt ?? now;
  setHandoff(c, { ...h, st: 'pending', at: nowPT(), err: null, tries: 0 });
  return { ok: true as const, handoff: { person: personOf(c).k, prop: c.prop, payload: leadPayload(c, { rep, outcome: out, at, lead: h.lead ?? null, appUrl }) } };
});

/** One number of a contact in the rep's list is wrong: only that number is marked, and the contact stays
 * in the list to try the others (markWrong). */
export const wrongNumber = (db: Db, now: string, rep: RepKey, ct: string, i: number, dialed: boolean) => withState(db, now, () => {
  const c = C(ct);
  if (!c) throw new HttpError(404, 'Contact not found');
  if (!DAY[rep].list.includes(c.k)) throw new HttpError(403, 'This contact is not in your list today');
  if (!Number.isInteger(i) || !c.phones[i]) throw new HttpError(400, 'Unknown phone number');
  const aud = audienceSplit(c).main?.k, calls = CALLS.length;
  const err = markWrong(c, rep, i, dialed);
  if (err) throw new HttpError(409, err);
  if (aud && CALLS.length > calls) CALLS[CALLS.length - 1].aud = aud;
  return { ok: true, n: c.phones[i].n };
});

/** End Workday: what was not called goes back to the pool. */
export const endWorkday = (db: Db, now: string, rep: RepKey) => withState(db, now, () => ({ ok: true, n: endDay(rep) }));

/** "Back to my list" after ending the day. */
export const reopenWorkday = (db: Db, now: string, rep: RepKey) => withState(db, now, () => {
  if (DAY[rep].st !== 'ended') throw new HttpError(409, 'The workday is not ended');
  DAY[rep].st = 'started';
  return { ok: true };
});

/** Reassign: up to `n` contacts not called yet move from one rep to another, with their whole
 * property and their pending follow-ups (reassignOpen). */
export const reassign = (db: Db, now: string, from: RepKey, to: RepKey, n: number) => withState(db, now, () => {
  if (from === to) throw new HttpError(400, 'Pick another rep');
  const moved = reassignOpen(from, to, n);
  syncLog('Fire Rebuild Contacts', 'Reassign', `${moved} contacts moved from ${nameOf(from)} to ${nameOf(to)}`);
  return { ok: true, n: moved };
});

/** Reactivate a contact on hold (max attempts): the rep assigned to it, or an administrator. It goes
 * back to the pool; its attempts are kept and a new round starts. */
export const reactivateContact = (db: Db, now: string, who: { admin: boolean; person: string | null; name: string }, ct: string) => withState(db, now, () => {
  const c = C(ct);
  if (!c) throw new HttpError(404, 'Contact not found');
  if (!who.admin && (!who.person || c.rep !== who.person)) throw new HttpError(403, 'Only the rep assigned to this contact or the Outreach Manager can reactivate it');
  if (!onHold(c)) throw new HttpError(409, 'This contact is not on hold');
  reactivate(c);
  syncLog('Fire Rebuild Contacts', c.n, `Reactivated by ${who.name}` + `, ${c.att} attempts kept`);
  return { ok: true, att: c.att };
});
