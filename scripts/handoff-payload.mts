/* Prints what the app would send to n8n for one contact (docs/paso-a-ventas-n8n.md, dry_run test).
 * Reads the database, writes nothing and sends nothing:
 *   npm run handoff:payload -- <contact id>[@<property>] [outcome]
 * Outcome: the contact's last result when it created a lead, otherwise Interested. */
import { MongoClient } from 'mongodb';
import { OUT } from '@/lib/domain/catalogs';
import { C, P } from '@/lib/domain/data';
import { leadPayload } from '@/lib/domain/handoff';
import { OFFICE, type PersonKey } from '@/lib/domain/people';
import { COLLECTIONS, fromDocs, type Doc, type Snapshot } from '@/lib/domain/snapshot';

const [ct, outArg] = process.argv.slice(2);
if (!ct) { console.error('Usage: npm run handoff:payload -- <contact id>[@<property>] [outcome]'); process.exit(1); }
const client = new MongoClient(process.env.MONGODB_URI!);
await client.connect();
try {
  const db = client.db(process.env.MONGODB_DB || 'calloutreach');
  fromDocs(Object.fromEntries(await Promise.all(COLLECTIONS.map(async n => [n, await db.collection<Doc>(n).find({}).toArray()] as const))) as Snapshot);
  const c = C(ct);
  if (!c) { console.error(`Contact ${ct} not found`); process.exit(1); }
  const out = outArg || (c.out && OUT[c.out]?.lead ? c.out : 'Interested');
  const at = (c.lastAt && c.lastAt.length >= 16 ? c.lastAt : new Date().toISOString()).slice(0, 16);
  console.log(JSON.stringify(leadPayload(c, { rep: (c.rep ?? OFFICE) as PersonKey, outcome: out, at, lead: P(c.prop).lead ?? null, appUrl: process.env.APP_URL || 'https://outreach.arzumanbrothers.com' }), null, 2));
} finally { await client.close(); }
