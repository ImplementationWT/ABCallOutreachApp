/* ===== SALES REPS ===== (the `reps` collection)
 * A sales rep is not named anywhere in the code: a user becomes one when they have Rep Workspace
 * without Outreach Manager (isSalesRep, the Sales rep role). Creating or changing such a user
 * (lib/db/auth-core.ts) calls syncRep, which:
 *   - creates their person in `reps` (rep: true, active), named after the user, and links the user
 *     to it (`person`);
 *   - puts them in every active campaign, so the next allocation already gives them contacts from
 *     the pool (a manager can take them out of a campaign afterwards);
 *   - when the user stops being a sales rep or is deactivated, marks the person inactive: no new
 *     contacts, out of the lists and the screens, while their calls and leads keep their name.
 * No driver import beyond the types, so tests can call it. */
import type { Db } from 'mongodb';
import { isSalesRep, type Perm } from '../auth/roles';
import { REP_COLORS, SALES_REP, initialsOf, type Person } from '../domain/people';

type RepDoc = Person & { _id: string };
export type RepUser = { _id: string; name: string; perms: Perm[]; active: boolean; person: string | null };

/** The keys of the active sales reps (who can have a list). */
export async function activeReps(db: Db): Promise<string[]> {
  return (await db.collection<RepDoc>('reps').find({ rep: true, active: { $ne: false } }, { projection: { _id: 1 } }).toArray()).map(d => d._id);
}

/** Brings the user's rep in step with the user. Returns the person the user must be linked to. */
export async function syncRep(db: Db, u: RepUser): Promise<string | null> {
  const reps = db.collection<RepDoc>('reps');
  const cur = u.person ? await reps.findOne({ _id: u.person }) : null;
  if (u.active && isSalesRep(u)) {
    // Their own rep person: the one they are linked to if it is a rep, else a new one keyed by the user name
    let key = cur?.rep ? cur._id : u._id;
    if (!cur?.rep) { const clash = await reps.findOne({ _id: key }); if (clash && !clash.rep) key = `${u._id}-rep`; }
    const before = cur?.rep ? cur : await reps.findOne({ _id: key });
    const wasActive = !!before?.rep && before.active !== false;
    const c = REP_COLORS[(await reps.countDocuments({ rep: true })) % REP_COLORS.length];
    await reps.updateOne({ _id: key }, { $set: { n: u.name, i: initialsOf(u.name), r: SALES_REP, rep: true, active: true }, $setOnInsert: { c } }, { upsert: true });
    // A new (or returning) rep enters every active campaign: eligible for the pool from the next allocation
    if (!wasActive) await db.collection('campaigns').updateMany({ status: 'active' }, { $addToSet: { reps: key } });
    return key;
  }
  // No longer a sales rep, or deactivated: their person stops being an active rep (history kept),
  // unless another active sales rep user is linked to it
  if (cur?.rep && cur.active !== false) {
    const others = await db.collection<RepUser>('users').find({ _id: { $ne: u._id }, person: cur._id, active: true }).toArray();
    if (!others.some(isSalesRep)) await reps.updateOne({ _id: cur._id }, { $set: { active: false } });
  }
  return u.person;
}
