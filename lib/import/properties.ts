/* The property load: one file (CSV or XLSX) into MongoDB. The page (POST /api/data-loads) and the
 * script (npm run db:import-properties) both use this, so there is one set of rules.
 *   - One row = one property, _id "P-<id>", sourceId = id.
 *   - The owner is one contact per person: same owner_name and mailing address (normalized: upper
 *     case, single spaces) = same contact (ownerKey, unique). Their properties go in `props` and each
 *     property points back to it in `owner`. Phones and emails of every row of that owner are merged.
 *   - A row without owner_name is loaded without a contact. possible_duplicate rows are loaded with
 *     the flag (possibleDup). "Potential Lead" rows get inPipe = "Potential Lead (importado)", so they
 *     stay out of the call lists.
 *   - Contacts without a phone are loaded too: the engine keeps them on hold until a number is added.
 * Idempotent: loading again updates the data from the file and keeps what the app changed (outreach
 * state, inPipe, lead, construction started); new owners get new ids, known owners keep theirs.
 * Everything is written in one transaction, in batches of 1000. Nothing goes to monday: the app only reads it. */
import type { AnyBulkWriteOperation, Db, MongoClient } from 'mongodb';
import { ensureCollections } from '@/lib/db/schema';
import type { AudKey } from '@/lib/domain/catalogs';
import { COLUMNS, PERMITS, REQUIRED, STATUSES, ZONES, normHead } from './columns';

const SRC = 'New Property Database';
const BATCH = 1000;
const CT_FROM = 10001;
export const AUD_NAME: Record<string, string> = { pp: 'Pacific Palisades', sm: 'Sunset Mesa', mb: 'Malibu', ad: 'Altadena' };

/* ----- Values ----- */
const s = (v: string | undefined) => (v ?? '').replace(/\s+/g, ' ').trim();
const sN = (v: string | undefined) => s(v) || null;
const norm = (v: string | undefined) => s(v).toUpperCase();
const intN = (v: string | undefined) => { const t = s(v).replace(/[$,]/g, ''); if (!t) return null; const n = Number(t); return Number.isFinite(n) ? Math.round(n) : NaN; };
const isDate = (v: string) => /^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(Date.parse(v));
const bool = (v: string | undefined) => s(v).toLowerCase() === 'true';
const isBool = (v: string | undefined) => !s(v) || ['true', 'false'].includes(s(v).toLowerCase());
const phone = (v: string | undefined) => {
  let d = s(v).replace(/\D/g, '');
  if (d.length === 11 && d[0] === '1') d = d.slice(1);
  return d.length === 10 ? `(${d.slice(0, 3)}) ${d.slice(3, 6)}-${d.slice(6)}` : null;
};
const email = (v: string | undefined) => { const e = s(v).toLowerCase(); return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e) ? e : null; };
const num = (id: string) => Number(id.replace(/\D/g, ''));

type Row = Record<string, string>;
// eslint-disable-next-line @typescript-eslint/no-explicit-any -- loose documents of the collections
type Document = { _id: string; [k: string]: any };
type Prop = Record<string, unknown> & { _id: string; aud: AudKey; owner: string | null };
type Owner = {
  key: string; id?: string; props: string[]; n: string; firstName: string | null; lastName: string | null;
  phones: string[]; emails: string[]; mailAddr: string | null; mailCity: string | null; mailState: string | null; mailZip: string | null;
};

/** What happened to one row of the file. */
export type RowReport = {
  /** The line in the file (the header is line 1). */
  line: number; id: string; cells: string[];
  /** Why it is skipped, or empty. */
  error: string;
  /** Loaded anyway, but something in it was left out. */
  warnings: string[];
  /** For a loaded row: is its property new or already there. */
  action?: 'new' | 'update';
};
export type Summary = {
  rows: number; skipped: number; warnings: number;
  properties: { total: number; new: number; updated: number; noContact: number; possibleDup: number; potentialLead: number };
  empty: { lot: number; prior: number; built: number; since: number };
  contacts: { total: number; new: number; updated: number; multi: number; maxProps: number; withPhone: number; withoutPhone: number };
  phonesNew: number;
  byAudience: { name: string; props: number; withPhone: number; noPhone: number; noOwner: number; ctWithPhone: number; ctWithoutPhone: number }[];
};
export type Plan = {
  /** The header as the file wrote it, and the columns it has that the loader does not read. */
  header: string[]; ignored: string[];
  /** Set when the whole file is refused (missing columns, empty, too many rows). */
  fileError: string;
  reports: RowReport[];
  props: Prop[]; owners: Map<string, Owner>;
};

/** Reads the table (first row: header) into documents to write. Pure: touches nothing. */
export function buildPlan(table: string[][]): Plan {
  const plan: Plan = { header: [], ignored: [], fileError: '', reports: [], props: [], owners: new Map() };
  if (!table.length) { plan.fileError = 'The file is empty'; return plan; }
  const [rawHead, ...body] = table;
  plan.header = rawHead.map(h => h.replace(/^\uFEFF/, '').trim());
  const head = rawHead.map(normHead);
  const dup = head.filter((h, i) => h && head.indexOf(h) !== i);
  if (dup.length) { plan.fileError = `The header repeats columns: ${[...new Set(dup)].join(', ')}`; return plan; }
  const missing = REQUIRED.filter(c => !head.includes(c));
  if (missing.length) { plan.fileError = `The file is missing columns: ${missing.join(', ')}`; return plan; }
  if (!body.length) { plan.fileError = 'The file has a header but no rows'; return plan; }
  const known = new Set<string>(COLUMNS);
  plan.ignored = plan.header.filter((h, i) => h && !known.has(head[i]));

  const seenIds = new Map<string, number>();
  body.forEach((cells, i) => {
    const line = i + 2;
    if (cells.every(c => !s(c))) return; // a blank line
    const r: Row = Object.fromEntries(head.map((h, j) => [h, cells[j] ?? '']));
    const id = s(r.id);
    const rep: RowReport = { line, id, cells, error: '', warnings: [] };
    plan.reports.push(rep);
    const fail = (why: string) => { rep.error = why; };
    const warn = (why: string) => { rep.warnings.push(why); };
    if (cells.length !== head.length) return fail(`has ${cells.length} columns, the header has ${head.length}`);
    if (!/^\d+$/.test(id)) return fail('id is not a whole number');
    if (seenIds.has(id)) return fail(`id repeated in the file (first at line ${seenIds.get(id)})`);
    if (!s(r.address)) return fail('address is empty');
    const aud = ZONES[s(r.audience)];
    if (!aud) return fail(s(r.audience) ? `unknown audience "${s(r.audience)}"` : 'audience is empty');
    seenIds.set(id, line);
    const ints: Record<string, number | null> = {};
    for (const c of ['sq_ft', 'lot_sq_ft', 'year_built', 'purchase_amount', 'first_mortgage_amount']) {
      const v = intN(r[c]);
      if (Number.isNaN(v)) { warn(`${c} "${s(r[c])}" is not a number, loaded empty`); ints[c] = null; } else ints[c] = v;
    }
    const dateOr = (c: string) => { const v = s(r[c]); if (!v) return null; if (isDate(v)) return v; warn(`${c} "${v}" is not a date (YYYY-MM-DD), loaded empty`); return null; };
    const purchaseDate = dateOr('purchase_date'), permitDate = dateOr('permit_date');
    const pst = s(r.permit_status);
    const permit = (PERMITS as readonly string[]).includes(pst) ? pst : 'None';
    if (pst && permit === 'None') warn(`permit_status "${pst}" unknown, loaded as None`);
    for (const c of ['construction_started', 'cash_buyer', 'possible_duplicate']) if (!isBool(r[c])) warn(`${c} "${s(r[c])}" is not true or false, loaded as false`);
    let status = s(r.outreach_status) || 'Not Contacted';
    if (!(STATUSES as readonly string[]).includes(status)) { warn(`outreach_status "${status}" unknown, loaded as Not Contacted`); status = 'Not Contacted'; }
    const pid = `P-${id}`;
    plan.props.push({
      _id: pid, sourceId: Number(id), aud, addr: s(r.address), city: s(r.city), state: s(r.state), zip: s(r.zip),
      permit, ...(permitDate ? { permitDate } : {}), started: bool(r.construction_started) ? 'Yes' : 'No',
      lot: ints.lot_sq_ft, prior: ints.sq_ft, built: ints.year_built, since: purchaseDate ? Number(purchaseDate.slice(0, 4)) : null,
      src: SRC, inPipe: status === 'Potential Lead' ? 'Potential Lead (importado)' : null, lead: null, ext: null,
      outreachStatus: status, propType: s(r.property_type), purchaseDate, purchaseType: sN(r.purchase_type),
      purchaseAmount: ints.purchase_amount, mortgageAmount: ints.first_mortgage_amount, cashBuyer: bool(r.cash_buyer), possibleDup: bool(r.possible_duplicate),
      owner: null,
    });
    const name = s(r.owner_name);
    if (!name) return;
    const key = [r.owner_name, r.mail_address, r.mail_city, r.mail_state, r.mail_zip].map(norm).join('|');
    let o = plan.owners.get(key);
    if (!o) plan.owners.set(key, o = {
      key, props: [], n: name, firstName: sN(r.owner_first_name), lastName: sN(r.owner_last_name), phones: [], emails: [],
      mailAddr: sN(r.mail_address), mailCity: sN(r.mail_city), mailState: sN(r.mail_state), mailZip: sN(r.mail_zip),
    });
    o.props.push(pid);
    for (const c of ['primary_phone', 'primary_mobile', 'secondary_phone', 'secondary_mobile']) {
      const ph = phone(r[c]);
      if (s(r[c]) && !ph) warn(`${c} "${s(r[c])}" is not a 10 digit number, skipped`);
      if (ph && !o.phones.includes(ph)) o.phones.push(ph);
    }
    for (const c of ['primary_email', 'secondary_email']) {
      const e = email(r[c]);
      if (s(r[c]) && !e) warn(`${c} "${s(r[c])}" is not an email, skipped`);
      if (e && !o.emails.includes(e)) o.emails.push(e);
    }
  });
  if (!plan.reports.length) plan.fileError = 'The file has a header but no rows';
  return plan;
}

/** The plan against the database: what is new, what is updated, and the writes. Reads only. */
export type Analysis = {
  summary: Summary; reports: RowReport[];
  writes: { propOps: AnyBulkWriteOperation<Document>[]; ctOps: AnyBulkWriteOperation<Document>[]; phOps: AnyBulkWriteOperation<Document>[]; maxProp: number; nextCt: number };
};
export async function analyze(db: Db, plan: Plan): Promise<Analysis> {
  const P = db.collection<Document>('properties'), CT = db.collection<Document>('contacts'), PH = db.collection<Document>('phone_numbers');
  const { props, owners } = plan;
  const oldProps = new Set((await P.find({ _id: { $in: props.map(p => p._id) } }, { projection: { _id: 1 } }).toArray()).map(d => d._id as string));
  const oldCts = await CT.find({}, { projection: { _id: 1, ownerKey: 1, props: 1, prop: 1, email: 1, emails: 1 } }).toArray();
  const byKey = new Map(oldCts.filter(d => d.ownerKey).map(d => [d.ownerKey as string, d]));
  const oldPh = await PH.find({}, { projection: { ct: 1, idx: 1, n: 1 } }).toArray();
  const phOf = new Map<string, { n: string; idx: number }[]>();
  for (const d of oldPh) (phOf.get(d.ct) || phOf.set(d.ct, []).get(d.ct)!).push({ n: d.n, idx: d.idx });
  let nextCt = Math.max(CT_FROM, ...oldCts.map(d => num(d._id as string) + 1));

  // Contact ids: a known owner keeps its id, a new one gets the next free number (in file order)
  const ctOps: AnyBulkWriteOperation<Document>[] = [], phOps: AnyBulkWriteOperation<Document>[] = [];
  let ctNew = 0, ctUpd = 0, phNew = 0;
  const propById = new Map(props.map(p => [p._id, p]));
  for (const o of owners.values()) {
    const old = byKey.get(o.key);
    o.id = old ? (old._id as string) : `C-${nextCt++}`;
    for (const pk of o.props) propById.get(pk)!.owner = o.id;
    const allProps = [...new Set([...((old?.props as string[]) || (old?.prop ? [old.prop as string] : [])), ...o.props])];
    const oldEmails = old ? [old.email as string, ...((old.emails as string[]) || [])].filter(Boolean) : [];
    const mails = [...new Set([...oldEmails, ...o.emails])];
    const ident = {
      n: o.n, firstName: o.firstName, lastName: o.lastName, ownerKey: o.key, props: allProps, email: mails[0] || '', emails: mails.slice(1),
      mailAddr: o.mailAddr, mailCity: o.mailCity, mailState: o.mailState, mailZip: o.mailZip,
    };
    if (old) { ctUpd++; ctOps.push({ updateOne: { filter: { _id: o.id }, update: { $set: ident } } }); }
    else {
      ctNew++;
      ctOps.push({ insertOne: { document: { _id: o.id, prop: allProps[0], ...ident, role: 'Primary owner', out: null, lastAt: null, nextAt: null, att: 0, rep: null, dnc: false, supp: false, stop: null, note: '' } } });
    }
    const have = phOf.get(o.id) || [];
    let idx = have.length ? Math.max(...have.map(x => x.idx)) + 1 : 0;
    for (const n of o.phones) if (!have.some(x => x.n === n)) { phNew++; phOps.push({ insertOne: { document: { _id: `${o.id}#${idx}`, ct: o.id, idx, n, st: 'untested' } } }); idx++; }
  }
  // Properties: the file's data is set; what the app changes (outreach) is only set on insert
  const APP_OWNED = ['inPipe', 'lead', 'ext', 'started'];
  const propOps: AnyBulkWriteOperation<Document>[] = props.map(p => {
    const set: Record<string, unknown> = {}, onInsert: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(p)) if (k !== '_id') (APP_OWNED.includes(k) ? onInsert : set)[k] = v;
    return { updateOne: { filter: { _id: p._id }, update: { $set: set, $setOnInsert: onInsert }, upsert: true } };
  });

  for (const rep of plan.reports) if (!rep.error) rep.action = oldProps.has(`P-${rep.id}`) ? 'update' : 'new';
  const hasPh = (o: Owner) => o.phones.length > 0 || (phOf.get(o.id!) || []).length > 0;
  const multi = [...owners.values()].filter(o => o.props.length > 1);
  const ownerOf = new Map([...owners.values()].flatMap(o => o.props.map(pk => [pk, o] as const)));
  const aud: Record<string, Summary['byAudience'][number]> = {};
  const row = (a: AudKey) => (aud[AUD_NAME[a]] ||= { name: AUD_NAME[a], props: 0, withPhone: 0, noPhone: 0, noOwner: 0, ctWithPhone: 0, ctWithoutPhone: 0 });
  for (const p of props) {
    const a = row(p.aud), o = ownerOf.get(p._id);
    a.props++;
    if (!o) a.noOwner++; else if (hasPh(o)) a.withPhone++; else a.noPhone++;
  }
  for (const o of owners.values()) { const a = row(propById.get(o.props[0])!.aud); if (hasPh(o)) a.ctWithPhone++; else a.ctWithoutPhone++; }
  const skipped = plan.reports.filter(r => r.error).length;
  const summary: Summary = {
    rows: plan.reports.length, skipped, warnings: plan.reports.reduce((n, r) => n + r.warnings.length, 0),
    properties: {
      total: props.length, new: props.length - oldProps.size, updated: oldProps.size, noContact: props.filter(p => !p.owner).length,
      possibleDup: props.filter(p => p.possibleDup).length, potentialLead: props.filter(p => p.inPipe).length,
    },
    empty: { lot: props.filter(p => p.lot == null).length, prior: props.filter(p => p.prior == null).length, built: props.filter(p => p.built == null).length, since: props.filter(p => p.since == null).length },
    contacts: {
      total: owners.size, new: ctNew, updated: ctUpd, multi: multi.length, maxProps: Math.max(0, ...multi.map(o => o.props.length)),
      withPhone: [...owners.values()].filter(o => o.phones.length).length, withoutPhone: [...owners.values()].filter(o => !o.phones.length).length,
    },
    phonesNew: phNew, byAudience: Object.values(aud),
  };
  return { summary, reports: plan.reports, writes: { propOps, ctOps, phOps, maxProp: Math.max(0, ...props.map(p => num(p._id))), nextCt } };
}

/** Writes the analysis: one transaction, batches of BATCH, and moves the id counters past the new ids. */
/** ensure: also create or update every collection's validator and indexes (the script does; the page does not need it, and it is slow). */
export async function commit(client: MongoClient, db: Db, a: Analysis, ensure = true) {
  if (ensure) await ensureCollections(db);
  const P = db.collection<Document>('properties'), CT = db.collection<Document>('contacts'), PH = db.collection<Document>('phone_numbers'), META = db.collection<Document>('app_meta');
  const { propOps, ctOps, phOps, maxProp, nextCt } = a.writes;
  const session = client.startSession();
  try {
    await session.withTransaction(async () => {
      for (const [c, ops] of [[P, propOps], [CT, ctOps], [PH, phOps]] as const)
        for (let i = 0; i < ops.length; i += BATCH) await c.bulkWrite(ops.slice(i, i + BATCH), { ordered: true, session });
      const meta = await META.findOne({ _id: 'state' }, { session });
      const seq = { prop: 1001, ct: 5001, call: 90001, lead: 2020, ...(meta?.seq as object) } as Record<string, number>;
      seq.prop = Math.max(seq.prop, maxProp + 1);
      seq.ct = Math.max(seq.ct, nextCt);
      await META.updateOne({ _id: 'state' }, { $set: { seq } }, { upsert: true, session });
    }, { readConcern: { level: 'snapshot' }, writeConcern: { w: 'majority' } });
  } finally {
    await session.endSession();
  }
}
