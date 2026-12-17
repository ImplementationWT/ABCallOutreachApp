import { connection } from 'next/server';
import type { AnyBulkWriteOperation } from 'mongodb';
import { getDb } from '@/lib/db/mongodb';
import { currentUserDoc, forbidden, unauthorized } from '@/lib/auth/session';
import { isLockedRep, type Perm } from '@/lib/auth/roles';
import { scopeFor } from '@/lib/db/scope';
import { readSnapshot } from '@/lib/db/server-state';
import { seedAudiences } from '@/lib/db/audiences-seed';
import { ensureOutcomes } from '@/lib/db/outcomes';
import { COLLECTIONS, audienceError, profileError, type Audience, type Campaign, type AudienceDoc, type RulesDoc, type CollectionName, type Doc, type Snapshot } from '@/lib/domain';

/* GET /api/state: the collections that build the app's state (lib/state/persist.ts). A rep gets only
 * their own data (lib/db/scope.ts).
 * POST /api/state: the documents that changed after a manager's action, { changes: { [collection]: { upsert, delete } } }.
 * A rep never writes here: their writes go through /api/work and /api/allocate, validated on the server.
 * Nobody writes call results here (call_log): they are saved by /api/work. Both need a session. */

export async function GET() {
  await connection();
  try {
    const user = await currentUserDoc();
    if (!user) return unauthorized();
    const db = await getDb();
    if (await ensureOutcomes(db)) console.log('outcomes: catalog seeded');
    if (await seedAudiences(db)) console.log('audiences: the four zones seeded');
    return Response.json(scopeFor(await readSnapshot(db), user) satisfies Snapshot);
  } catch (e) {
    console.error('GET /api/state failed', e);
    return Response.json({ error: 'Could not read the database' }, { status: 503 });
  }
}

type Change = { upsert?: Doc[]; delete?: (string | number)[] };
/** Collections only some roles may write (the rest change with the reps' daily work). */
const WRITE_PERM: Partial<Record<CollectionName, Perm>> = { campaigns: 'mgr.manage', rules: 'mgr.manage', audiences: 'mgr.manage' };
/** Written only by the server: call results and the lists (/api/work, /api/allocate, with their
 * property locks), the outcome catalog (/api/outcomes) and the reps (Users, lib/db/reps.ts). The
 * browser never writes reservations. */
const SERVER_ONLY: CollectionName[] = ['call_log', 'outcomes', 'reservations', 'reps'];
const MAX_DOCS = 2000;

/** Fields written only by the server: a contact's hand-off to sales (lib/db/handoff.ts) and what was
 * found in monday (lib/db/monday.ts). A document sent from the browser keeps what the database has,
 * even if the browser's copy is older. */
const SERVER_FIELDS: Partial<Record<CollectionName, string[]>> = { contacts: ['handoff', 'mnd'], properties: ['mnd'] };
async function keepServerFields(db: Awaited<ReturnType<typeof getDb>>, name: CollectionName, docs: Doc[]) {
  const fields = SERVER_FIELDS[name];
  if (!fields) return;
  const ids = docs.filter(d => d && d._id != null).map(d => d._id);
  const cur = new Map((await db.collection<Doc>(name).find({ _id: { $in: ids } }, { projection: Object.fromEntries(fields.map(f => [f, 1])) }).toArray()).map(d => [String(d._id), d]));
  for (const d of docs) if (d) for (const f of fields) { const v = cur.get(String(d._id))?.[f]; if (v != null) d[f] = v; else delete d[f]; }
}
/** What the forms check too: an audience with a complete filter, and the priorities of each rep whose
 * profile changes (100%, no audience twice, only audiences of their campaigns). The first problem, or null. */
async function invalid(db: Awaited<ReturnType<typeof getDb>>, changes: Partial<Record<CollectionName, Change>>): Promise<string | null> {
  for (const a of (changes.audiences?.upsert ?? []) as unknown as AudienceDoc[]) { const e = audienceError(a); if (e) return e; }
  const rules = (changes.rules?.upsert ?? []) as unknown as RulesDoc[];
  if (!rules.some(r => r.reps)) return null;
  const now = await db.collection<RulesDoc>('rules').findOne({ _id: 'default' });
  const changed = rules.flatMap(r => Object.entries(r.reps ?? {})).filter(([k, p]) => p.on && JSON.stringify(p) !== JSON.stringify(now?.reps?.[k]));
  if (!changed.length) return null;
  const all = async <T,>(n: CollectionName) => { const m = new Map((await db.collection<Doc>(n).find({}).toArray()).map(d => [d._id, d])); for (const d of changes[n]?.upsert ?? []) m.set(d._id, d); return [...m.values()] as unknown as (T & { _id: string })[]; };
  const [camps, auds] = [await all<Campaign>('campaigns'), await all<Audience>('audiences')];
  for (const [rep, p] of changed) {
    const mine = new Set(camps.filter(c => c.status !== 'ended' && c.reps.includes(rep)).flatMap(c => c.auds));
    const e = profileError(p, auds.filter(a => a.active && mine.has(a._id)).map(a => a._id));
    if (e) return e;
  }
  return null;
}

export async function POST(req: Request) {
  let user;
  try { user = await currentUserDoc(); } catch { return Response.json({ error: 'Could not reach the database' }, { status: 503 }); }
  if (!user) return unauthorized();
  if (isLockedRep({ perms: user.perms, person: user.person ?? null })) return forbidden();
  let body: { changes?: Partial<Record<CollectionName, Change>> };
  try { body = await req.json(); } catch { return Response.json({ error: 'Invalid JSON' }, { status: 400 }); }
  const changes = body.changes || {};
  const names = Object.keys(changes);
  if (names.some(n => !(COLLECTIONS as readonly string[]).includes(n))) return Response.json({ error: 'Unknown collection' }, { status: 400 });
  if (names.some(n => SERVER_ONLY.includes(n as CollectionName))) return forbidden();
  if (names.some(n => WRITE_PERM[n as CollectionName] && !user.perms.includes(WRITE_PERM[n as CollectionName]!))) return forbidden();
  const total = names.reduce((a, n) => a + (changes[n as CollectionName]!.upsert?.length || 0) + (changes[n as CollectionName]!.delete?.length || 0), 0);
  if (total > MAX_DOCS) return Response.json({ error: 'Too many changes' }, { status: 413 });
  try {
    const db = await getDb();
    const wrong = await invalid(db, changes);
    if (wrong) return Response.json({ error: wrong }, { status: 400 });
    const result: Record<string, { upserted: number; deleted: number }> = {};
    for (const n of names as CollectionName[]) {
      const ch = changes[n]!;
      if (ch.upsert?.length) await keepServerFields(db, n, ch.upsert);
      const ops: AnyBulkWriteOperation<Doc>[] = [
        ...(ch.upsert || []).filter(d => d && d._id != null).map(d => ({ replaceOne: { filter: { _id: d._id }, replacement: d, upsert: true } })),
        ...(ch.delete || []).map(id => ({ deleteOne: { filter: { _id: id } } })),
      ];
      if (ops.length) await db.collection<Doc>(n).bulkWrite(ops, { ordered: true });
      result[n] = { upserted: ch.upsert?.length || 0, deleted: ch.delete?.length || 0 };
    }
    return Response.json({ ok: true, result });
  } catch (e) {
    const details = (e as { writeErrors?: { err?: { op?: { _id?: unknown }; errInfo?: unknown } }[] }).writeErrors?.map(w => ({ _id: w.err?.op?._id, errInfo: w.err?.errInfo }));
    console.error('POST /api/state failed', details ? JSON.stringify(details) : e);
    return Response.json({ error: 'Could not write to the database' }, { status: 500 });
  }
}
