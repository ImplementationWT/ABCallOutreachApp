/* npm run db:import-properties -- [--dry-run] [--file property-data/properties.csv]
 *
 * Loads a property file (CSV or XLSX; the same columns as the template of the Data loads page) into
 * MongoDB (MONGODB_DB of .env.local). The rules are the ones of the page: lib/import/properties.ts.
 * Idempotent: running it again updates the data from the file and keeps what the app changed.
 * --dry-run only reads and prints the summary. Nothing goes to monday. */
import { readFile } from 'node:fs/promises';
import { MongoClient } from 'mongodb';
import { analyze, buildPlan, commit } from '@/lib/import/properties';
import { readTable } from '@/lib/import/read-file';

const uri = process.env.MONGODB_URI;
const dbName = process.env.MONGODB_DB || 'calloutreach';
if (!uri) { console.error('MONGODB_URI is not set (add it to .env.local)'); process.exit(1); }
const arg = (k: string) => { const i = process.argv.indexOf(k); return i > 0 ? process.argv[i + 1] : undefined; };
const DRY = process.argv.includes('--dry-run');
const FILE = arg('--file') || 'property-data/properties.csv';

const data = await readFile(FILE).catch(() => { console.error(`Cannot read ${FILE}`); process.exit(1); });
const plan = buildPlan(await readTable(FILE, data).catch(e => { console.error(e instanceof Error ? e.message : e); process.exit(1); }));
if (plan.fileError) { console.error(plan.fileError); process.exit(1); }

const client = new MongoClient(uri, { appName: 'calloutreach-import' });
try {
  await client.connect();
  const db = client.db(dbName);
  const a = await analyze(db, plan);
  const m = a.summary;
  console.log(`${DRY ? 'DRY RUN (nothing is written)' : 'IMPORT'} of ${FILE} into "${dbName}"`);
  console.log(`  rows in the file           ${m.rows}`);
  console.log(`  rows with errors (skipped) ${m.skipped}`);
  if (plan.ignored.length) console.log(`  columns not read           ${plan.ignored.join(', ')}`);
  console.log(`  properties                 ${m.properties.total} (${m.properties.new} new, ${m.properties.updated} already there, updated)`);
  console.log(`    without a contact        ${m.properties.noContact} (no owner_name)`);
  console.log(`    possible duplicates      ${m.properties.possibleDup} (loaded with the flag)`);
  console.log(`    Potential Lead           ${m.properties.potentialLead} (inPipe, out of call lists)`);
  console.log(`    lot / prior / built / since empty: ${m.empty.lot} / ${m.empty.prior} / ${m.empty.built} / ${m.empty.since}`);
  console.log(`  contacts (owners)          ${m.contacts.total} (${m.contacts.new} new, ${m.contacts.updated} already there, updated)`);
  console.log(`    with more than one prop  ${m.contacts.multi} (max ${m.contacts.maxProps})`);
  console.log(`    with a phone / without   ${m.contacts.withPhone} / ${m.contacts.withoutPhone}`);
  console.log(`  phone numbers to add       ${m.phonesNew}`);
  console.log('  by audience: properties (contact with phone / without phone / no contact); contacts with / without phone');
  for (const v of m.byAudience) console.log(`    ${v.name.padEnd(18)} ${String(v.props).padStart(5)} (${v.withPhone} / ${v.noPhone} / ${v.noOwner}); contacts ${v.ctWithPhone} / ${v.ctWithoutPhone}`);
  const errors = a.reports.filter(r => r.error);
  if (errors.length) { console.log('  errors:'); for (const e of errors) console.log(`    line ${e.line} (id ${e.id || '?'}): ${e.error}`); }
  const warnings = a.reports.flatMap(r => r.warnings.map(w => ({ r, w })));
  if (warnings.length) { console.log(`  warnings (${warnings.length}, loaded anyway):`); for (const { r, w } of warnings.slice(0, 30)) console.log(`    line ${r.line} (id ${r.id}): ${w}`); }
  if (DRY) console.log('Dry run: nothing was written.');
  else {
    const t0 = Date.now();
    await commit(client, db, a);
    console.log(`Written in ${((Date.now() - t0) / 1000).toFixed(1)} s. Now: ${await db.collection('properties').countDocuments()} properties, ${await db.collection('contacts').countDocuments()} contacts, ${await db.collection('phone_numbers').countDocuments()} phone numbers.`);
  }
} catch (e) {
  console.error(e instanceof Error ? e.message : e);
  const info = (e as { errInfo?: unknown; writeErrors?: unknown }).errInfo || (e as { writeErrors?: unknown }).writeErrors;
  if (info) console.error(JSON.stringify(info).slice(0, 2000));
  process.exitCode = 1;
} finally {
  await client.close();
}
