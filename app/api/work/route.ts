import { after } from 'next/server';
import type { Db } from 'mongodb';
import { getDb } from '@/lib/db/mongodb';
import { appUrlOf, deliver, type HandoffJob } from '@/lib/db/handoff';
import { endWorkday, reactivateContact, reassign, reopenWorkday, retryHandoff, saveResult, wrongNumber } from '@/lib/db/work';
import { HttpError, LOCAL_TIME } from '@/lib/db/server-state';
import { forbidden, requirePerm } from '@/lib/auth/session';
import { isOutreachManager, mayActFor } from '@/lib/auth/roles';
import { activeReps } from '@/lib/db/reps';
import type { RepKey } from '@/lib/domain';

/* POST /api/work { action, rep, now: 'YYYY-MM-DDTHH:MM' (the browser's local time), ... }
 *   save      { ct, out, note, fu, ph } result of a call on a contact of the rep's list today (ph: number dialed)
 *   badphone  { ct, ph, dialed }      one number is wrong; the contact stays in the list with the others
 *   endday / reopenday                the rep's workday
 *   reassign  { to, n }               Outreach Manager: change (contacts of `rep` move to `to`)
 *   reactivate { ct }                 a contact on hold: its assigned rep, the Outreach Manager or an administrator
 *   handoff   { ct }                  Outreach Manager: send a lead to sales (monday, through n8n) again
 * A result that creates a lead is sent to n8n after the response (lib/db/handoff.ts): the save never waits for it.
 * Every write of a rep goes through here or /api/allocate; POST /api/state does not take them. */
/** Sends the hand-off after the response, and answers without it (the payload stays on the server). */
function withHandoff<T extends { handoff?: HandoffJob }>(db: Db, r: T) {
  const { handoff, ...rest } = r;
  if (handoff) after(() => deliver(db, handoff).then(() => undefined));
  return Response.json({ ...rest, ...(handoff ? { handoff: 'pending' } : {}) });
}

export async function POST(req: Request) {
  const a = await requirePerm('rep.workspace');
  if ('res' in a) return a.res;
  const b = (await req.json().catch(() => ({}))) as Record<string, unknown>;
  const now = String(b.now ?? ''), rep = String(b.rep ?? '') as RepKey;
  if (!LOCAL_TIME.test(now)) return Response.json({ error: 'Invalid time' }, { status: 400 });
  const me = { perms: a.user.perms, person: a.user.person ?? null };
  try {
    const db = await getDb();
    // Reactivate is about a contact, not a rep's list: its assigned rep, or mgr.manage (manager, admin)
    if (b.action === 'reactivate') return Response.json(await reactivateContact(db, now, { admin: isOutreachManager(a.user), person: me.person, name: a.user.name }, String(b.ct ?? '')));
    if (b.action === 'handoff') {
      if (!isOutreachManager(a.user)) return forbidden();
      return withHandoff(db, await retryHandoff(db, now, String(b.ct ?? ''), appUrlOf(req)));
    }
    const reps = await activeReps(db);
    if (!mayActFor(me, rep, reps)) return forbidden();
    switch (b.action) {
      case 'save': return withHandoff(db, await saveResult(db, now, rep, { ct: String(b.ct ?? ''), out: String(b.out ?? ''), note: typeof b.note === 'string' ? b.note : '', fu: typeof b.fu === 'string' ? b.fu : null, key: typeof b.key === 'string' ? b.key : undefined, ph: b.ph == null ? null : Number(b.ph) }, appUrlOf(req)));
      case 'badphone': return Response.json(await wrongNumber(db, now, rep, String(b.ct ?? ''), Number(b.ph), b.dialed === true));
      case 'endday': return Response.json(await endWorkday(db, now, rep));
      case 'reopenday': return Response.json(await reopenWorkday(db, now, rep));
      case 'reassign': {
        if (!a.user.perms.includes('mgr.manage')) return forbidden();
        const to = String(b.to ?? '') as RepKey;
        if (!reps.includes(to)) return Response.json({ error: 'Unknown rep' }, { status: 400 });
        return Response.json(await reassign(db, now, rep, to, Math.max(0, Number(b.n) || 0)));
      }
      default: return Response.json({ error: 'Unknown action' }, { status: 400 });
    }
  } catch (e) {
    if (e instanceof HttpError) return Response.json({ error: e.message }, { status: e.status });
    console.error('POST /api/work failed', e);
    return Response.json({ error: 'Could not save' }, { status: 500 });
  }
}
