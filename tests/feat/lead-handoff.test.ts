/* feat/lead-handoff, points 2 and 3, on the domain and the sender (n8n simulated by a local HTTP
 * server, the database by an in-memory collection): what is sent, the state kept on the contact,
 * the retries waiting longer each time, the error kept after them, and never twice. */
import { createServer, type IncomingMessage, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import type { Db } from 'mongodb';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  C, CALLS, OUT, P, RETRIES, canRetry, fmtPT, fromDocs, fullAddress, handoffFromReply, handoffOf, hasDeal, leadPayload, retryDelays,
  saveOutcome, setHandoff, setToday, toDocs, type Handoff,
} from '../../lib/domain';
import { DAY0, ct, load, prop, started } from '../sprint18/fixture';

vi.mock('server-only', () => ({}));
const { deliver } = await import('../../lib/db/handoff');

function world() {
  load({ props: [prop('P-1', 'pp', { addr: '1234 Linda Vista Ave', city: 'Altadena', state: 'CA', zip: '91001' }), prop('P-2', 'pp', { addr: '55 Mariposa St' })], contacts: [ct('C-1', 'P-1', { n: 'Linda Navarro', email: 'linda@example.com', props: ['P-1', 'P-2'] })], workdays: started() });
  C('C-1').phones.push({ n: '626.555.0100', st: 'untested' }, { n: '(213) 555-0000', st: 'bad' });
}
beforeEach(() => { setToday(DAY0); world(); });

describe('what the app sends', () => {
  it('outcomes that create a lead are the catalog ones (Working on Plans, Interested)', () => {
    expect(Object.keys(OUT).filter(k => OUT[k].lead).sort()).toEqual(['Interested', 'Working on Plans']);
  });
  it('ids, the property name and full address, the contact with valid numbers normalized, rep, outcome, Pacific time, notes newest first and the link', () => {
    saveOutcome('C-1', 'dan', 'Undecided', 'Call after 5');
    CALLS[CALLS.length - 1].at = '2026-11-01T09:00';
    saveOutcome('C-1', 'may', 'Interested', 'Wants to rebuild');
    CALLS[CALLS.length - 1].at = '2026-11-02T10:05';
    const p = leadPayload(C('C-1'), { rep: 'may', outcome: 'Interested', at: '2026-11-02T10:05', lead: P('P-1').lead, appUrl: 'https://outreach.example/' });
    expect(p).toMatchObject({
      contact_id: 'C-1', property_id: 'P-1', property_name: '1234 Linda Vista Ave', address: '1234 Linda Vista Ave, Altadena, CA 91001',
      contact_name: 'Linda Navarro', first_name: 'Linda', last_name: 'Navarro', email: 'linda@example.com',
      rep: 'Maya Torres', outcome: 'Interested', at: '2026-11-02T10:05', at_pt: 'Nov 2, 2026, 10:05 AM PT',
      contact_url: 'https://outreach.example/properties/P-1#ct=C-1', dry_run: false,
    });
    expect(p.lead_id).toMatch(/^L-/);
    expect(p.phones).toEqual(['+13105551000', '+16265550100']);
    expect(p.notes.map(n => n.note)).toEqual(['Wants to rebuild', 'Call after 5']);
    expect(p.notes[1]).toMatchObject({ at: 'Nov 1, 2026, 9:00 AM', outcome: 'Undecided' });
    expect(p.notes_text.split('\n')[0]).toBe('Nov 2, 2026, 10:05 AM, Maya Torres, Interested: Wants to rebuild');
  });
  it('the second property of an owner: its own property and link, the same person', () => {
    const p = leadPayload(C('C-1@P-2'), { rep: 'may', outcome: 'Interested', at: '2026-11-02T10:05', lead: null, appUrl: 'https://x' });
    expect(p).toMatchObject({ contact_id: 'C-1', property_id: 'P-2', property_name: '55 Mariposa St', contact_url: 'https://x/properties/P-2#ct=C-1%40P-2' });
    expect(fullAddress(P('P-2'))).toBe('55 Mariposa St');
  });
  it('fmtPT', () => {
    expect(fmtPT('2026-11-27T00:30')).toBe('Nov 27, 2026, 12:30 AM');
    expect(fmtPT('2026-11-27T12:00')).toBe('Nov 27, 2026, 12:00 PM');
    expect(fmtPT('2026-11-27T23:59')).toBe('Nov 27, 2026, 11:59 PM');
  });
});

describe('the state on the contact', () => {
  const h = (x: Partial<Handoff>): Handoff => ({ st: 'pending', at: '2026-11-02T10:05', deal: null, tries: 0, ...x });
  it('is kept on the person, one per property, and survives the documents round trip', () => {
    setHandoff(C('C-1@P-2'), h({ st: 'sent', deal: '700' }));
    setHandoff(C('C-1'), h({ st: 'error', err: 'boom', tries: 4 }));
    const docs = toDocs();
    expect((docs.contacts.find(d => d._id === 'C-1') as unknown as { handoff: Record<string, Handoff> }).handoff).toEqual({ 'P-2': h({ st: 'sent', deal: '700' }), 'P-1': h({ st: 'error', err: 'boom', tries: 4 }) });
    fromDocs(docs);
    expect(handoffOf(C('C-1@P-2'))!.deal).toBe('700');
    expect(handoffOf(C('C-1'))!.st).toBe('error');
  });
  it('n8n replies: created and skipped carry the deal; anything else is an error', () => {
    expect(handoffFromReply({ status: 'created', deal_id: 700, contact_id: 900 })).toEqual({ st: 'sent', deal: '700', mc: '900' });
    expect(handoffFromReply({ status: 'skipped', deal_id: '555' })).toEqual({ st: 'skipped', deal: '555', mc: null });
    expect(handoffFromReply({ status: 'error', step: 'monday: create deal', message: 'Column not found' })).toEqual({ err: 'n8n failed at monday: create deal: Column not found' });
    expect('err' in handoffFromReply({ status: 'dry_run' })).toBe(true);
    expect('err' in handoffFromReply({ status: 'created' })).toBe(true);
  });
  it('retry: 3 more attempts, each waiting twice as long; the manager can retry an error or a send left pending', () => {
    expect(RETRIES).toBe(3);
    expect(retryDelays(1000)).toEqual([1000, 2000, 4000]);
    expect(canRetry(h({ st: 'error' }), '2026-11-02T10:06')).toBe(true);
    expect(canRetry(h({ st: 'pending' }), '2026-11-02T10:08')).toBe(false);
    expect(canRetry(h({ st: 'pending' }), '2026-11-02T10:15')).toBe(true);
    expect(canRetry(h({ st: 'error', deal: '7' }), '2026-11-02T10:15')).toBe(false);
    expect(canRetry(h({ st: 'sent', deal: '7' }), '2026-11-02T10:15')).toBe(false);
    expect(hasDeal(h({ st: 'skipped', deal: '555' }))).toBe(true);
  });
});

/* ----- The sender, against a simulated n8n ----- */
type Reply = { code: number; body: unknown; delay?: number };
let server: Server, url = '', replies: Reply[] = [], got: { secret: string | undefined; body: Record<string, unknown> }[] = [];
const readBody = (r: IncomingMessage) => new Promise<string>(ok => { let s = ''; r.on('data', c => { s += c; }); r.on('end', () => ok(s)); });
beforeAll(async () => {
  server = createServer(async (req, res) => {
    got.push({ secret: req.headers['x-webhook-secret'] as string | undefined, body: JSON.parse(await readBody(req)) });
    const r = replies.shift() ?? { code: 200, body: { status: 'created', deal_id: '700', contact_id: '900' } };
    if (r.delay) await new Promise(ok => setTimeout(ok, r.delay));
    res.writeHead(r.code, { 'Content-Type': 'application/json' }).end(JSON.stringify(r.body));
  });
  await new Promise<void>(ok => server.listen(0, '127.0.0.1', ok));
  url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/hook`;
});
afterAll(() => new Promise<void>(ok => server.close(() => ok())));

/** One contacts collection in memory: findOne and updateOne with $set of `handoff.<prop>`. */
function fakeDb(handoff: Record<string, Handoff> = {}) {
  const doc: { _id: string; handoff: Record<string, Handoff> } = { _id: 'C-1', handoff };
  const col = {
    findOne: async () => ({ ...doc, handoff: { ...doc.handoff } }),
    updateOne: async (_f: unknown, u: { $set: Record<string, Handoff> }) => { for (const [k, v] of Object.entries(u.$set)) doc.handoff[k.split('.')[1]] = v; return { modifiedCount: 1 }; },
  };
  return { db: { collection: () => col } as unknown as Db, doc };
}
const job = () => ({ person: 'C-1', prop: 'P-1', payload: leadPayload(C('C-1'), { rep: 'may', outcome: 'Interested', at: '2026-11-02T10:05', lead: 'L-1', appUrl: 'https://x' }) });
const o = (x: Partial<{ url: string; secret: string; baseMs: number; timeoutMs: number }> = {}) => ({ url, secret: 's3cret', baseMs: 20, timeoutMs: 2000, ...x });
beforeEach(() => { replies = []; got = []; });

describe('sending to n8n', () => {
  it('posts the payload with the shared secret and keeps sent, the deal id and the date', async () => {
    const { db, doc } = fakeDb();
    const h = await deliver(db, job(), o());
    expect(got).toHaveLength(1);
    expect(got[0].secret).toBe('s3cret');
    expect(got[0].body).toMatchObject({ contact_id: 'C-1', property_id: 'P-1', outcome: 'Interested' });
    expect(h).toMatchObject({ st: 'sent', deal: '700', mc: '900', tries: 1, err: null });
    expect(doc.handoff['P-1'].at).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/);
  });
  it('skipped: n8n found the deal; its id is kept', async () => {
    replies = [{ code: 200, body: { status: 'skipped', deal_id: '555' } }];
    const { db } = fakeDb();
    expect(await deliver(db, job(), o())).toMatchObject({ st: 'skipped', deal: '555' });
  });
  it('a failure is tried again up to 3 times, waiting longer each time; then it stays as an error', async () => {
    replies = Array.from({ length: 4 }, () => ({ code: 500, body: { status: 'error', step: 'monday: create deal', message: 'boom' } }));
    const { db, doc } = fakeDb();
    const t0 = Date.now();
    const h = await deliver(db, job(), o({ baseMs: 50 }));
    expect(got).toHaveLength(4);
    expect(Date.now() - t0).toBeGreaterThanOrEqual(50 + 100 + 200);
    expect(h).toMatchObject({ st: 'error', tries: 4, err: 'n8n failed at monday: create deal: boom' });
    expect(doc.handoff['P-1'].st).toBe('error');
  });
  it('succeeds on a retry: sent, with the attempts it took', async () => {
    replies = [{ code: 502, body: 'Bad gateway' }, { code: 401, body: {} }];
    const { db } = fakeDb();
    expect(await deliver(db, job(), o())).toMatchObject({ st: 'sent', deal: '700', tries: 3, err: null });
    expect(got).toHaveLength(3);
  });
  it('n8n down or too slow: an error with the reason', async () => {
    const { db } = fakeDb();
    expect(await deliver(db, job(), o({ url: 'http://127.0.0.1:9/none', baseMs: 1 }))).toMatchObject({ st: 'error', tries: 4 });
    replies = Array.from({ length: 4 }, () => ({ code: 200, body: {}, delay: 300 }));
    expect((await deliver(db, job(), o({ timeoutMs: 100, baseMs: 1 })))!.err).toBe('n8n did not answer in 0.1 s');
  });
  it('without N8N_LEAD_WEBHOOK_URL: an error at once, nothing sent', async () => {
    const { db } = fakeDb();
    expect(await deliver(db, job(), o({ url: '' }))).toMatchObject({ st: 'error', err: 'N8N_LEAD_WEBHOOK_URL is not set on the server' });
    expect(got).toHaveLength(0);
  });
  it('never twice: a contact with a deal for this property is not sent, and the same one is not sent twice at the same time', async () => {
    const { db } = fakeDb({ 'P-1': { st: 'sent', at: '2026-11-02T10:05', deal: '700', tries: 1 } });
    expect(await deliver(db, job(), o())).toMatchObject({ deal: '700' });
    expect(got).toHaveLength(0);
    const two = fakeDb();
    replies = [{ code: 200, body: { status: 'created', deal_id: '701', contact_id: '9' }, delay: 100 }];
    const [a, b] = await Promise.all([deliver(two.db, job(), o()), deliver(two.db, job(), o())]);
    expect(got).toHaveLength(1);
    expect([a?.deal, b]).toEqual(['701', null]);
  });
});
