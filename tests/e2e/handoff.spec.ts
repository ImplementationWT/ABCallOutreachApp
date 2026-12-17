/* feat/lead-handoff, end to end on calloutreach_e2e with a simulated n8n (no monday): UI -> API ->
 * MongoDB -> POST to n8n. A lead is sent with its data; other outcomes are not; the rep's save never
 * waits for n8n and is kept when it fails; the retries; the monday column of Hand-offs to sales with Retry; never twice. */
import { createServer, type Server } from 'node:http';
import { expect, test, type APIRequestContext } from '@playwright/test';
import { createSession, ensureTeamUsers } from '../../lib/db/auth-core';
import { DEMO_TEAM } from '../../lib/domain/demo';
import { N8N_PORT, N8N_SECRET, resetUsers, reseed, withDb } from './db';
import { fixClock } from './targets';

const DAY = '2026-11-02';
const NOW = `${DAY}T09:00`;
const BASE = 'http://localhost:3217';
const cookie = (token: string) => ({ cookies: [{ name: 'ab_session', value: token, domain: 'localhost', path: '/', expires: -1, httpOnly: true, secure: false, sameSite: 'Lax' as const }], origins: [] });

/* ----- The simulated n8n: answers each request with the next reply queued (created by default) ----- */
type Reply = { code: number; body: unknown; delay?: number };
const n8n = { replies: [] as Reply[], got: [] as { secret: string; body: Record<string, unknown> }[], deal: 100 };
let server: Server;

test.describe.configure({ mode: 'serial' });
test.beforeAll(async () => {
  server = createServer((req, res) => {
    let s = '';
    req.on('data', c => { s += c; });
    req.on('end', async () => {
      const body = JSON.parse(s || '{}');
      n8n.got.push({ secret: String(req.headers['x-webhook-secret'] ?? ''), body });
      const r = n8n.replies.shift() ?? { code: 200, body: { status: 'created', deal_id: String(++n8n.deal), contact_id: 'M-' + n8n.deal } };
      if (r.delay) await new Promise(ok => setTimeout(ok, r.delay));
      res.writeHead(r.code, { 'Content-Type': 'application/json' }).end(JSON.stringify(r.body));
    });
  });
  await new Promise<void>(ok => server.listen(N8N_PORT, '127.0.0.1', ok));
  await reseed();
  await withDb(async db => { await ensureTeamUsers(db, DEMO_TEAM); await db.collection('users').updateMany({}, { $set: { mustChange: false } }); });
});
test.afterAll(async () => { await new Promise<void>(ok => server.close(() => ok())); await resetUsers(); await reseed(); });
test.beforeEach(() => { n8n.replies = []; n8n.got = []; });

async function api(pw: { request: { newContext: (o: object) => Promise<APIRequestContext> } }, user: string) {
  return pw.request.newContext({ baseURL: BASE, storageState: cookie(await withDb(db => createSession(db, user))) });
}
/** Contacts of Maya's list today, not documented, each its own document, each on a different property. */
const mayaOpen = () => withDb(async db => {
  const r = await db.collection('reservations').find({ date: DAY, rep: 'may', done: null }).sort({ order: 1 }).toArray();
  const out: { ct: string; prop: string }[] = [], props = new Set<string>();
  for (const x of r) {
    if (String(x.ct).includes('@')) continue;
    const c = await db.collection('contacts').findOne({ _id: x.ct as never });
    if (c && !props.has(c.prop)) { props.add(c.prop); out.push({ ct: String(x.ct), prop: c.prop }); }
  }
  return out;
});
const handoff = (ct: string, prop: string) => withDb(async db => ((await db.collection('contacts').findOne({ _id: ct as never }))?.handoff ?? {})[prop] ?? null);
const save = (rq: APIRequestContext, ct: string, out: string, note = '') => rq.post('/api/work', { data: { action: 'save', rep: 'may', ct, out, note, now: NOW } });

test('a lead goes to n8n with its data, after the response: the rep does not wait', async ({ playwright }) => {
  const [a] = await mayaOpen();
  const maya = await api(playwright, 'maya');
  await save(maya, a.ct, 'Left VM', 'No answer, left a message');
  n8n.got = [];
  // n8n takes 5 s to answer: the save answers before that, with the send still pending
  n8n.replies = [{ code: 200, body: { status: 'created', deal_id: '7001', contact_id: '9001' }, delay: 5000 }];
  const t0 = Date.now();
  const res = await save(maya, a.ct, 'Interested', 'Wants a quote for spring');
  expect(res.status()).toBe(200);
  expect(Date.now() - t0).toBeLessThan(5000);
  expect(await res.json()).toMatchObject({ ok: true, handoff: 'pending' });
  expect(await handoff(a.ct, a.prop)).toMatchObject({ st: 'pending', deal: null, rep: 'may', out: 'Interested' });
  await expect.poll(() => handoff(a.ct, a.prop), { timeout: 15_000 }).toMatchObject({ st: 'sent', deal: '7001', mc: '9001', tries: 1, err: null });

  expect(n8n.got).toHaveLength(1);
  const { secret, body } = n8n.got[0];
  expect(secret).toBe(N8N_SECRET);
  const { p, c, phones } = await withDb(async db => ({
    p: (await db.collection('properties').findOne({ _id: a.prop as never }))!,
    c: (await db.collection('contacts').findOne({ _id: a.ct as never }))!,
    phones: await db.collection('phone_numbers').find({ ct: a.ct, st: { $ne: 'bad' } }).sort({ idx: 1 }).toArray(),
  }));
  expect(body).toMatchObject({
    contact_id: a.ct, property_id: a.prop, property_name: p.addr, contact_name: c.n, rep: 'Maya Torres', outcome: 'Interested',
    at: NOW, at_pt: 'Nov 2, 2026, 9:00 AM PT', contact_url: `${BASE}/properties/${a.prop}#ct=${a.ct}`, dry_run: false,
  });
  expect(String(body.address)).toContain(p.addr);
  expect(body.phones).toEqual(phones.map(x => '+1' + String(x.n).replace(/\D/g, '').slice(-10)));
  expect((body.notes as { note: string }[]).map(n => n.note).slice(0, 2)).toEqual(['Wants a quote for spring', 'No answer, left a message']);
  // the call result is saved like any other
  expect(await withDb(db => db.collection('call_log').findOne({ ct: a.ct, out: 'Interested' }))).toBeTruthy();
});

test('other outcomes are not sent', async ({ playwright }) => {
  const [, b] = await mayaOpen();
  const maya = await api(playwright, 'maya');
  for (const out of ['Left VM', 'Not Interested']) expect((await save(maya, b.ct, out)).status()).toBe(200);
  await new Promise(ok => setTimeout(ok, 800));
  expect(n8n.got).toHaveLength(0);
  expect(await handoff(b.ct, b.prop)).toBeNull();
});

test('n8n failing: the save is kept, 3 retries, then the error is in Hand-offs to sales with Retry', async ({ playwright, page }) => {
  const [, , c] = await mayaOpen();
  const maya = await api(playwright, 'maya');
  n8n.replies = Array.from({ length: 4 }, () => ({ code: 500, body: { status: 'error', step: 'monday: create deal', message: 'Column not found' } }));
  const res = await save(maya, c.ct, 'Working on Plans', 'Has an architect');
  expect(res.status()).toBe(200);
  expect(await withDb(db => db.collection('call_log').findOne({ ct: c.ct, out: 'Working on Plans' }))).toBeTruthy();
  await expect.poll(() => handoff(c.ct, c.prop), { timeout: 15_000 }).toMatchObject({ st: 'error', tries: 4, err: 'n8n failed at monday: create deal: Column not found' });
  expect(n8n.got).toHaveLength(4);

  // A rep cannot send it again
  expect((await maya.post('/api/work', { data: { action: 'handoff', rep: 'may', ct: c.ct, now: NOW } })).status()).toBe(403);

  // The manager sees it in Hand-offs to sales (monday sync was folded into it) and sends it again
  await fixClock(page);
  await page.goto('/hand-offs');
  await page.waitForLoadState('networkidle');
  await expect(page.locator('[data-handoff-alert]')).toContainText('not in monday yet');
  const row = page.locator(`[data-handoff="${c.ct}"]`);
  await expect(row).toHaveAttribute('data-st', 'error');
  await expect(row.locator('[data-handoff-err]')).toHaveText('The monday connection failed at monday: create deal: Column not found');
  await expect(row).toContainText('4 attempts');
  n8n.got = [];
  await row.locator('button', { hasText: 'Retry' }).click();
  await expect(page.locator('#toast')).toContainText('Sending to monday again');
  await expect.poll(() => handoff(c.ct, c.prop), { timeout: 10_000 }).toMatchObject({ st: 'sent', err: null });
  expect(n8n.got).toHaveLength(1);
  await page.locator('button', { hasText: 'Reload' }).click();
  await expect(row).toHaveAttribute('data-st', 'sent');
  await expect(row).toContainText('Deal created');
  await expect(row.locator('button', { hasText: 'Retry' })).toHaveCount(0);
  await expect(row.locator('[data-lead-monday="sent"]')).toContainText(/Deal created\s*Deal \d+/);

  // The old monday sync link lands on Hand-offs to sales
  await page.goto('/mgr/sync');
  await expect(page).toHaveURL(/\/hand-offs$/);
});

test('never twice: a contact with a deal is not sent again, by a save or by Retry', async ({ playwright }) => {
  const [a] = await mayaOpen().then(async () => withDb(async db => {
    const x = await db.collection('contacts').findOne({ 'handoff': { $exists: true } });
    return [{ ct: String(x!._id), prop: Object.keys(x!.handoff)[0] }];
  }));
  const admin = await api(playwright, 'admin');
  const r = await admin.post('/api/work', { data: { action: 'handoff', ct: a.ct, now: NOW } });
  expect(r.status()).toBe(409);
  expect((await r.json()).error).toBe('This contact already has a deal in monday');

  // A contact whose deal is already saved: saving a lead again sends nothing
  const [, , , d] = await mayaOpen();
  await withDb(db => db.collection('contacts').updateOne({ _id: d.ct as never }, { $set: { [`handoff.${d.prop}`]: { st: 'skipped', at: NOW, deal: '555', tries: 1 } } }));
  const maya = await api(playwright, 'maya');
  expect((await save(maya, d.ct, 'Interested')).status()).toBe(200);
  await new Promise(ok => setTimeout(ok, 800));
  expect(n8n.got).toHaveLength(0);
  expect(await handoff(d.ct, d.prop)).toMatchObject({ st: 'skipped', deal: '555' });

  // A manager's save of contacts from the browser does not overwrite the state the server keeps
  const doc = await withDb(db => db.collection('contacts').findOne({ _id: d.ct as never }));
  const stale = { ...doc, handoff: { [d.prop]: { st: 'pending', at: NOW, deal: null, tries: 0 } } };
  expect((await admin.post('/api/state', { data: { changes: { contacts: { upsert: [stale] } } } })).status()).toBe(200);
  expect(await handoff(d.ct, d.prop)).toMatchObject({ st: 'skipped', deal: '555' });
});
