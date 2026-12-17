/* One-time data changes, run by `npm run db:migrate` (scripts/db-migrate.mts) after the validators
 * and indexes are up to date. Each step runs once: it is recorded in the `migrations` collection
 * (_id = step name), so running the script again does nothing, and a value an administrator changed
 * afterwards is never overwritten. No driver import beyond the types, so tests can call it. */
import type { Db } from 'mongodb';
import { isSalesRep } from '../auth/roles';
import { DEFAULT_OUTCOMES } from '../domain/outcomes';
import { SALES_REP } from '../domain/people';
import { fromPct } from '../domain/profiles';
import { syncRep, type RepUser } from './reps';

type Step = { name: string; what: string; run: (db: Db) => Promise<string> };

export const STEPS: Step[] = [
  {
    name: '2026-11-wrong-number-not-an-attempt',
    what: 'Wrong Number no longer counts as an attempt (agreed with Andrew)',
    run: async db => {
      const r = await db.collection('outcomes').updateOne({ _id: 'Wrong Number' as never }, { $set: { countsAsAttempt: false } });
      return r.matchedCount ? 'Wrong Number: countsAsAttempt = false' : 'Wrong Number is not in the catalog: nothing to change';
    },
  },
  {
    name: '2026-11-permanent-campaigns',
    what: 'Campaigns are permanent (active, paused or ended): the daily campaigns that exist are ended, their history kept',
    run: async db => {
      const r = await db.collection('campaigns').updateMany({ status: { $exists: false } }, [{ $set: { status: 'ended', since: { $ifNull: ['$date', null] } } }]);
      return `${r.modifiedCount} daily campaign${r.modifiedCount === 1 ? '' : 's'} ended`;
    },
  },
  {
    name: '2026-11-outcome-connect',
    what: 'Call outcomes get "counts as a connect" (proposal pending Andrew: every outcome where someone answered)',
    run: async db => {
      const r = await db.collection('outcomes').updateMany({ connect: { $exists: false } }, [{ $set: { connect: { $ne: ['$group', 'none'] } } }]);
      return `connect set on ${r.modifiedCount} outcome${r.modifiedCount === 1 ? '' : 's'}`;
    },
  },
  {
    name: '2026-12-dynamic-reps',
    what: 'Reps come from the database: each person in `reps` is marked as a sales rep or not, and active or not, from the users linked to it; every active sales rep user gets their rep',
    run: async db => {
      const users = await db.collection<RepUser & { role?: string }>('users').find({}).toArray();
      let reps = 0, active = 0;
      for (const d of await db.collection<{ _id: string; r?: string }>('reps').find({}).toArray()) {
        const linked = users.filter(u => u.person === d._id);
        const rep = d.r === SALES_REP || linked.some(isSalesRep);
        const on = rep && linked.some(u => u.active && isSalesRep(u));
        await db.collection<{ _id: string }>('reps').updateOne({ _id: d._id }, { $set: { rep, active: on } });
        reps += Number(rep); active += Number(on);
      }
      // A sales rep user without a rep of their own (created before this version) gets one now
      let linkedNow = 0;
      for (const u of users.filter(x => x.active && isSalesRep(x))) {
        const p = await syncRep(db, u);
        if (p !== u.person) { await db.collection<{ _id: string }>('users').updateOne({ _id: u._id }, { $set: { person: p } }); linkedNow++; }
      }
      return `${reps} sales reps (${active} active); ${linkedNow} user${linkedNow === 1 ? '' : 's'} linked to a new rep`;
    },
  },
  {
    name: '2026-12-rep-priorities',
    what: 'Each rep has five priorities with an audience and a percentage: the percentages by audience become P1 to P5, the largest first',
    run: async db => {
      // `pct` stays in the document: the version still running reads it. The next save from the screen drops it
      type Old = Parameters<typeof fromPct>[0] & { priorities?: unknown };
      const col = db.collection<{ _id: string; reps?: Record<string, Old> }>('rules'), reps = (await col.findOne({ _id: 'default' }))?.reps ?? {};
      const lines: string[] = [];
      for (const [rep, old] of Object.entries(reps)) {
        if (old.priorities) continue;
        const { profile, note } = fromPct(old);
        await col.updateOne({ _id: 'default' }, { $set: { [`reps.${rep}.priorities`]: profile.priorities, [`reps.${rep}.on`]: profile.on } });
        lines.push(`${rep}: ${profile.priorities.map((x, i) => `P${i + 1} ${x.aud ? `${x.aud} ${x.pct}%` : 'unassigned'}`).join(', ')}, ${profile.on ? 'active' : 'not active'}${note ? ` (${note})` : ''}`);
      }
      return lines.length ? lines.join(' | ') : 'no rep profile to convert';
    },
  },
  {
    name: '2026-12-text-sent',
    what: 'New call result "Text Sent", after Left VM: a text message, not a call or an attempt',
    run: async db => {
      const col = db.collection<{ _id: string; pos: number }>('outcomes'), k = 'Text Sent';
      if (await col.findOne({ _id: k })) return 'Text Sent is already in the catalog';
      const pos = ((await col.findOne({ _id: 'Left VM' }))?.pos ?? -1) + 1;
      await col.updateMany({ pos: { $gte: pos } }, { $inc: { pos: 1 } });
      await col.insertOne({ _id: k, ...Object.fromEntries(DEFAULT_OUTCOMES)[k], pos });
      return `Text Sent added at position ${pos}`;
    },
  },
];

/** Runs every step not run yet, in order. Returns what each one did. */
export async function runMigrations(db: Db, steps = STEPS) {
  const done = db.collection<{ _id: string; at: string; what: string; result: string }>('migrations');
  const out: { name: string; result: string; skipped: boolean }[] = [];
  for (const s of steps) {
    if (await done.findOne({ _id: s.name })) { out.push({ name: s.name, result: 'already done', skipped: true }); continue; }
    const result = await s.run(db);
    await done.insertOne({ _id: s.name, at: new Date().toISOString(), what: s.what, result });
    out.push({ name: s.name, result, skipped: false });
  }
  return out;
}
