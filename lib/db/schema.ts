/* MongoDB collections of the Call Center: JSON Schema validators and indexes.
 * The model follows the app's own data model (Data > Tables) plus what the engine keeps between
 * requests (workdays, daily metrics, sync log, clock and counters). No driver here, so the seed
 * script and the tests can use it outside Next. */
import type { Db, IndexDescription } from 'mongodb';
import { AUDK, PRIS, type CollectionName } from '@/lib/domain';

type Schema = Record<string, unknown>;
const str = { bsonType: 'string' };
const strN = { bsonType: ['string', 'null'] };
const num = { bsonType: 'number' };
const numN = { bsonType: ['number', 'null'] };
const bool = { bsonType: 'bool' };
const date = { bsonType: 'string', pattern: '^\\d{4}-\\d{2}-\\d{2}$' };
const dateTime = { bsonType: 'string', pattern: '^\\d{4}-\\d{2}-\\d{2}T\\d{2}:\\d{2}$' };
const enumOf = (v: readonly string[], nullable = false) => ({ enum: nullable ? [...v, null] : [...v] });
/* Reps and people are keys of the `reps` collection (lib/db/reps.ts): any string, never a list fixed here. */
const obj = (required: string[], properties: Schema): Schema => ({ bsonType: 'object', required: ['_id', ...required], properties });

/** A rep's profile in the rules. The priorities are optional here: what makes a profile valid is checked
 * by profileError, and a draft from before them is still accepted. */
const PROFILE: Schema = { bsonType: 'object', required: ['cap', 'batch', 'on'], properties: { cap: num, batch: num, on: bool, pct: { bsonType: 'object' },
  priorities: { bsonType: 'array', minItems: 5, maxItems: 5, items: { bsonType: 'object', required: ['aud', 'pct'], properties: { aud: strN, pct: { bsonType: 'number', minimum: 0, maximum: 100 } } } } } };

export const SCHEMAS: Record<CollectionName, Schema> = {
  // lot, prior, built and since are null when the data load did not have them. sourceId and the rest
  // after `lead` come from the New Property Database load (scripts/import-properties.mts).
  properties: obj(['aud', 'addr', 'permit', 'started', 'lot', 'prior', 'built', 'since', 'src'], {
    _id: str, aud: enumOf(AUDK), addr: str, permit: enumOf(['None', 'Plans Submitted', 'Permit Issued']), permitDate: date,
    started: enumOf(['Yes', 'No']), lot: numN, prior: numN, built: numN, since: numN, src: str, inPipe: strN, lead: strN,
    owner: strN, sourceId: num, city: str, state: str, zip: str, outreachStatus: str, propType: str, purchaseDate: { bsonType: ['string', 'null'], pattern: date.pattern },
    purchaseType: strN, purchaseAmount: numN, mortgageAmount: numN, cashBuyer: bool, possibleDup: bool,
    mnd: strN, // found in monday, written only by the server (lib/db/monday.ts)
  }),
  // One document per person. `props`: every property they own (`prop`, the first, holds the top-level
  // outreach state; `pst` holds the state of the others, by property). ownerKey: owner name and mailing
  // address, normalized, so a load never creates the same owner twice.
  contacts: obj(['prop', 'n', 'role', 'email', 'att', 'dnc', 'supp'], {
    _id: str, prop: str, n: str, role: str, other: str, email: str, out: strN, lastAt: strN, nextAt: strN,
    att: num, rep: strN, dnc: bool, supp: bool, stop: { bsonType: ['object', 'null'] }, note: str, fuAt: { bsonType: ['string', 'null'], pattern: dateTime.pattern }, react: numN,
    props: { bsonType: 'array', minItems: 1, items: str }, pst: { bsonType: 'object' }, ownerKey: str,
    firstName: strN, lastName: strN, emails: { bsonType: 'array', items: str },
    mailAddr: strN, mailCity: strN, mailState: strN, mailZip: strN,
    // Hand-off to sales by property (lib/domain/handoff.ts), written only by the server
    handoff: { bsonType: 'object' },
    mnd: strN, // found in monday, also server only (lib/db/monday.ts)
  }),
  phone_numbers: obj(['ct', 'idx', 'n', 'st'], { _id: str, ct: str, idx: num, n: str, st: enumOf(['untested', 'ok', 'bad']) }),
  // Permanent campaigns: active until paused or ended. `date` only on the daily campaigns from before
  // (history). status is not required, so a campaign written by an older version is still accepted.
  campaigns: obj(['auds', 'reps', 'goal', 'pos'], { _id: str, n: str, status: enumOf(['active', 'paused', 'ended']), date, created: date, since: { bsonType: ['string', 'null'], pattern: date.pattern }, auds: { bsonType: 'array', items: str }, reps: { bsonType: 'array', items: str }, goal: num, past: bool, pos: num }),
  reservations: obj(['ct', 'rep', 'date', 'order'], { _id: str, ct: str, rep: str, date, order: num, done: numN, aud: str, pri: enumOf(PRIS) }),
  workdays: obj(['rep', 'date', 'st', 'batches'], { _id: str, rep: str, date, st: enumOf(['reserved', 'started', 'ended', 'off']), startedAt: strN, endedAt: strN, batches: { bsonType: 'array' } }),
  call_log: obj(['ct', 'rep', 'at', 'out', 'ph'], { _id: num, ct: str, rep: str, at: dateTime, out: str, note: str, ph: str, live: bool, fx: { bsonType: 'array', items: str }, key: str, aud: str }),
  hand_offs: obj(['prop', 'ct', 'rep', 'at', 'out', 'src', 'pos'], { _id: str, prop: str, ct: str, rep: str, at: dateTime, out: str, note: str, src: enumOf(['Outbound', 'Inbound']), fresh: bool, pos: num }),
  reps: obj(['n', 'i', 'r'], { _id: str, n: str, i: str, c: str, r: str, rep: bool, active: bool }),
  rules: obj(['first', 'more', 'scale', 'maxAtt', 'refresh', 'endDay', 'hours'], { _id: enumOf(['default']), first: num, more: num, scale: num, maxAtt: num, refresh: enumOf(['daily', 'weekly']), endDay: enumOf(['pool', 'keep']), rc: { bsonType: 'object' }, reactivateReset: bool, hours: str, reps: { bsonType: 'object', additionalProperties: PROFILE }, inis: { bsonType: 'array', items: str }, mail: { bsonType: 'object' } }),
  daily_metrics: obj(['day', 'rep', 'calls', 'con', 'conv', 'leads'], { _id: str, day: date, rep: str, calls: num, con: num, conv: num, leads: num }),
  sync_log: obj(['at', 'board', 'item', 'what'], { _id: num, at: dateTime, board: str, item: str, what: str }),
  app_meta: obj(['seq'], { _id: enumOf(['state']), seq: { bsonType: 'object' } }),
  // Audiences: filters over properties and contacts (lib/domain/audiences.ts), edited in Campaign Management
  audiences: obj(['n', 'ini', 'any', 'active', 'pos'], { _id: str, n: { bsonType: 'string', minLength: 1 }, ini: str, any: { bsonType: 'array', minItems: 1, items: { bsonType: 'array', minItems: 1 } }, order: { bsonType: 'array', items: str }, script: str, offer: str, active: bool, pos: num }),
  // `pri` is from when an outcome had a fixed priority: optional and not used any more.
  // The call outcome catalog (lib/domain/outcomes.ts): edited by an administrator, never hardcoded.
  outcomes: obj(['active', 'countsAsAttempt', 'recallDays', 'calendarDays', 'propagates', 'needsFollowUp', 'lead', 'final', 'sameRep', 'group', 'status', 'phone', 'pos'], {
    _id: { bsonType: 'string', minLength: 1, maxLength: 60 }, active: bool, countsAsAttempt: bool, recallDays: { bsonType: 'number', minimum: 1 }, calendarDays: bool,
    propagates: enumOf(['none', 'property', 'person']), needsFollowUp: bool, lead: bool, final: bool, sameRep: bool, pri: enumOf(['P1', 'P3', 'P4'], true),
    group: enumOf(['none', 'con', 'conv']), status: enumOf(['Not Contacted', 'Contacted', 'Not Interested', 'Potential Lead']), phone: enumOf(['bad', 'ok', 'keep']),
    started: bool, proposed: bool, connect: bool, text: bool, tone: str, hint: str, pos: num,
  }),
};

export const INDEXES: Partial<Record<CollectionName, IndexDescription[]>> = {
  properties: [
    { key: { aud: 1 } }, { key: { addr: 1 } }, { key: { addr: 1, zip: 1 }, name: 'addr_zip' }, { key: { owner: 1 } },
    { key: { sourceId: 1 }, name: 'sourceId_unique', unique: true, partialFilterExpression: { sourceId: { $exists: true } } },
  ],
  contacts: [
    { key: { prop: 1 } }, { key: { rep: 1, nextAt: 1 } }, { key: { props: 1 } }, { key: { n: 1 } }, { key: { email: 1 } }, { key: { emails: 1 } },
    { key: { ownerKey: 1 }, name: 'ownerKey_unique', unique: true, partialFilterExpression: { ownerKey: { $exists: true } } },
  ],
  phone_numbers: [{ key: { ct: 1, idx: 1 }, unique: true }, { key: { n: 1 } }],
  reservations: [{ key: { date: 1, rep: 1, order: 1 } }, { key: { ct: 1 } }],
  workdays: [{ key: { date: 1, rep: 1 }, unique: true }],
  call_log: [{ key: { ct: 1 } }, { key: { rep: 1, at: -1 } }, { key: { at: -1 } }, { key: { key: 1 }, name: 'key_unique', unique: true, partialFilterExpression: { key: { $exists: true } } }],
  hand_offs: [{ key: { prop: 1 } }, { key: { at: -1 } }],
  daily_metrics: [{ key: { day: 1, rep: 1 }, unique: true }],
  sync_log: [{ key: { at: -1 } }],
};

/** Server-only collections (not part of the app's state): the property and phone locks of each day
 * (lib/db/server-state.ts; _id "date:property" or "date:tel:number" is unique, so each has one rep a
 * day) and the one-time migrations already run. */
const SERVER_SCHEMAS: Record<string, Schema> = {
  property_locks: obj(['date', 'prop', 'rep'], { _id: str, date, prop: str, rep: str }),
  // One-time data changes already applied (lib/db/migrations.ts)
  migrations: obj(['at', 'what', 'result'], { _id: str, at: str, what: str, result: str }),
  // The property loads written from the Data loads page (lib/db/data-loads.ts)
  data_loads: obj(['at', 'by', 'file', 'rows', 'skipped'], { _id: str, at: str, by: str, file: str, rows: num, skipped: num, warnings: num, props: { bsonType: 'object' }, contacts: { bsonType: 'object' }, phones: num }),
};
const SERVER_INDEXES: Record<string, IndexDescription[]> = { property_locks: [{ key: { date: 1, rep: 1 } }] };

/** Creates every collection with its validator (or updates the validator) and its indexes. */
export async function ensureCollections(db: Db) {
  const existing = new Set((await db.listCollections({}, { nameOnly: true }).toArray()).map(c => c.name));
  for (const [name, schema] of [...Object.entries(SCHEMAS), ...Object.entries(SERVER_SCHEMAS)] as [CollectionName, Schema][]) {
    const validator = { $jsonSchema: schema };
    if (existing.has(name)) await db.command({ collMod: name, validator, validationLevel: 'strict', validationAction: 'error' });
    else await db.createCollection(name, { validator, validationLevel: 'strict', validationAction: 'error' });
    const idx = INDEXES[name] ?? SERVER_INDEXES[name];
    if (idx?.length) await db.collection(name).createIndexes(idx);
  }
}
