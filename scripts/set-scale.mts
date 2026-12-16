/* npm run db:scale -- <number> : sets rules/default.scale, the factor applied to "Daily allocation per
 * rep" and "Request more". 1 = the real numbers (200 and 100); the demo uses 0.07 (14 and 7).
 * Without a number it only shows the current values. */
import { MongoClient } from 'mongodb';

const uri = process.env.MONGODB_URI, arg = process.argv[2];
if (!uri) { console.error('MONGODB_URI is not set (add it to .env.local)'); process.exit(1); }
const to = arg == null ? null : Number(arg);
if (to != null && !(to > 0 && to <= 1)) { console.error('The scale must be above 0 and at most 1'); process.exit(1); }
const client = new MongoClient(uri, { appName: 'calloutreach-scale' });
try {
  await client.connect();
  const db = client.db(process.env.MONGODB_DB || 'calloutreach'), rules = db.collection<{ _id: string; first: number; more: number; scale: number }>('rules');
  const show = async (t: string) => { const r = await rules.findOne({ _id: 'default' }); if (!r) throw new Error('There is no rules/default document'); const n = (x: number) => Math.max(1, Math.round(x * r.scale)); console.log(`${t} (${db.databaseName}): scale ${r.scale}, ${n(r.first)} contacts a day per rep, ${n(r.more)} per request`); };
  await show('Now');
  if (to != null) { await rules.updateOne({ _id: 'default' }, { $set: { scale: to } }); await show('After'); }
} finally { await client.close(); }
