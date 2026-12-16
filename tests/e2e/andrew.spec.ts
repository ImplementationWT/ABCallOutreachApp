/* feat/andrew-feedback, end to end on calloutreach_e2e: UI -> API -> MongoDB. No email is sent and
 * monday is never called: the jobs only answer what n8n would send. */
import { expect, test, type Browser, type Page } from '@playwright/test';
import { createSession, ensureTeamUsers } from '../../lib/db/auth-core';
import { DEMO_TEAM } from '../../lib/domain/demo';
import { N8N_SECRET, resetUsers, reseed, withDb } from './db';
import { fixClock } from './targets';

const DAY = '2026-11-02', NOW = `${DAY}T09:00`, BASE = 'http://localhost:3217';
const cookie = (token: string) => ({ cookies: [{ name: 'ab_session', value: token, domain: 'localhost', path: '/', expires: -1, httpOnly: true, secure: false, sameSite: 'Lax' as const }], origins: [] });
const token = (user: string) => withDb(db => createSession(db, user));
const one = (c: string, _id: string) => withDb(db => db.collection(c).findOne({ _id: _id as never }));

test.describe.configure({ mode: 'serial' });
test.beforeAll(async () => {
  await reseed();
  await withDb(async db => { await ensureTeamUsers(db, DEMO_TEAM); await db.collection('users').updateMany({}, { $set: { mustChange: false } }); });
});
test.afterAll(async () => { await resetUsers(); await reseed(); });

async function page(browser: Browser, user: string, path: string): Promise<Page> {
  const p = await browser.newPage({ storageState: cookie(await token(user)), viewport: { width: 1440, height: 900 } });
  await fixClock(p);
  await p.goto(path);
  await p.waitForLoadState('networkidle');
  return p;
}
const saved = async (p: Page, text: string) => { await expect(p.locator('#toast')).toContainText(text); await p.waitForLoadState('networkidle'); };

test('Campaign Management: an audience with AND / OR, its live count, and its script and offer', async ({ browser }) => {
  const a = await page(browser, 'andrew', '/mgr/camp');
  await expect(a.locator('[data-ini]')).toHaveCount(4);
  await a.click('[data-act=newaud]');
  const save = a.locator('[data-act=audsave]');
  await expect(save).toBeDisabled();
  await a.fill('#audn', 'Palisades permit holders');
  await a.locator('[data-cond="0|0"]').getByRole('button', { name: 'Pacific Palisades' }).click();
  const before = await a.locator('[data-audcount] b').first().textContent();
  await a.click('[data-act=audaddc]');
  await a.locator('[data-cond="0|1"]').getByLabel('Field').selectOption('permit');
  await a.locator('[data-cond="0|1"]').getByRole('button', { name: 'Permit Issued' }).click();
  expect(Number(await a.locator('[data-audcount] b').first().textContent())).toBeLessThan(Number(before));
  await a.click('[data-act=audaddg]');
  await expect(save).toBeDisabled(); // the new group has no value yet
  await a.locator('[data-cond="1|0"]').getByLabel('Field').selectOption('permitDate');
  await a.locator('[data-cond="1|0"]').getByLabel('Condition', { exact: true }).selectOption('last');
  await a.locator('[data-cond="1|0"]').getByLabel('Value of Permit date').fill('30');
  await a.getByRole('button', { name: 'Newest permit first' }).click();
  await a.fill('#audscript', 'Hello {first_name}, {rep} here, about {address}.');
  await a.fill('#audoffer', 'Free plan review');
  await save.click();
  await saved(a, 'Palisades permit holders created');
  expect(await one('audiences', 'A-001')).toMatchObject({
    n: 'Palisades permit holders', ini: 'Fire Rebuild', active: true, order: ['rank', 'waited', 'permit'], offer: 'Free plan review',
    any: [[{ f: 'zone', op: 'is', v: ['pp'] }, { f: 'permit', op: 'is', v: ['Permit Issued'] }], [{ f: 'permitDate', op: 'last', v: ['30'] }]],
  });
  await expect(a.locator('[data-audience="A-001"]')).toContainText('Permit status is any of Permit Issued; or Permit date in the last (days) 30');
  // in a campaign, with the two zones Maya already works
  await a.click('[data-camp=C-PPSM] [data-act=campedit]');
  await a.click('.modal [data-act=ncaud][data-v=A-001]');
  await a.click('[data-act=ncsave]');
  await saved(a, 'saved');
  expect((await one('campaigns', 'C-PPSM'))!.auds).toEqual(['pp', 'sm', 'A-001']);
});

test('Initiatives can be renamed and added; their audiences follow', async ({ browser }) => {
  const a = await page(browser, 'andrew', '/mgr/camp');
  await a.click('[data-act=iniedit]');
  await a.getByLabel('Initiative 1', { exact: true }).fill('Fire Rebuild LA');
  await a.click('[data-act=iniadd]');
  await a.getByLabel('Initiative 5', { exact: true }).fill('Test');
  await a.click('[data-act=inisave]');
  await saved(a, 'Initiatives saved');
  expect((await one('rules', 'default'))!.inis).toEqual(['Fire Rebuild LA', 'Construction Intent Signals', 'Referral & Brand', 'Acquisition', 'Test']);
  expect((await one('audiences', 'pp'))!.ini).toBe('Fire Rebuild LA');
});

test('Assignment by rep: not active until the percentages add up to 100%, on the screen and on the server', async ({ browser }) => {
  const a = await page(browser, 'andrew', '/mgr/rules');
  await a.click('[data-profile=may] [data-act=profedit]');
  await a.getByLabel('Percentage of Pacific Palisades').fill('50');
  const on = a.locator('[data-act=profsave][data-v=on]');
  await expect(on).toBeDisabled();
  await expect(a.locator('.modal .mf')).toContainText('The percentages add up to 50%, not 100%');
  await a.getByLabel('Percentage of Palisades permit holders').fill('50');
  await expect(a.locator('[data-pcttotal]')).toHaveText('100%');
  await a.fill('#profcap', '60'); await a.fill('#profbatch', '25');
  await on.click();
  await saved(a, 'Percentages of Maya Torres active');
  await expect(a.locator('[data-profile=may]')).toContainText('Active');
  const r = (await one('rules', 'default'))!;
  expect(r.reps.may).toEqual({ cap: 60, batch: 25, pct: { pp: 50, sm: 0, 'A-001': 50 }, on: true });
  const bad = await a.request.post('/api/state', { data: { changes: { rules: { upsert: [{ ...r, reps: { may: { ...r.reps.may, pct: { pp: 60 } } } }] } } } });
  expect([bad.status(), (await bad.json()).error]).toEqual([400, 'The percentages add up to 60%, not 100%']);
  const worse = await a.request.post('/api/state', { data: { changes: { audiences: { upsert: [{ _id: 'A-009', n: 'x', ini: 'y', any: [[{ f: 'nope', op: 'is', v: ['1'] }]], order: [], active: true, pos: 9 }] } } } });
  expect(worse.status()).toBe(400);
});

test('The rep: main audience and the others, offer and script, and one wrong number without losing the contact', async ({ browser }) => {
  // the morning again, now with Maya's percentages
  await withDb(async db => { for (const c of ['workdays', 'reservations', 'property_locks']) await db.collection(c).deleteMany({ date: DAY }); });
  const m = await page(browser, 'maya', '/rep/today');
  await m.click('[data-act=startday]');
  await saved(m, 'Workday started');
  const list = await withDb(db => db.collection('reservations').find({ date: DAY, rep: 'may' }).sort({ order: 1 }).toArray());
  expect(new Set(list.map(x => x.aud).filter(Boolean))).toEqual(new Set(['pp', 'A-001']));
  const laura = (await withDb(db => db.collection('contacts').findOne({ n: 'Laura Whitfield' })))!, id = String(laura._id);
  expect(list[0].ct).toBe(id); // her own follow-up first
  await m.click(`.qi[data-hl="${id}"]`);
  await expect(m.locator('.wdet')).toContainText('Also in Palisades permit holders');
  await m.locator(`[data-act=phbad][data-v="${id}|0"]`).click();
  await saved(m, '(310) 555-0142 marked wrong');
  const ph = await withDb(db => db.collection('phone_numbers').find({ ct: id }).sort({ idx: 1 }).toArray());
  expect(ph.map(x => x.st)).toEqual(['bad', 'untested']);
  expect(await one('contacts', id)).toMatchObject({ out: 'Follow Up', att: laura.att });
  await expect(m.locator(`.qi[data-hl="${id}"]`)).not.toHaveClass(/done/);
  await expect(m.locator('[data-act=phbad]')).toHaveCount(0); // one number left: it is closed with the result
  // a contact that came from the new audience shows its offer and script
  const ct = list.find(x => x.aud === 'A-001')!.ct;
  await m.click(`.qi[data-hl="${ct}"]`);
  await expect(m.locator('[data-offer]')).toContainText('Free plan review');
  await m.click('[data-act=togscript]');
  await expect(m.locator('.script')).toContainText(/^Hello \w+, Maya here, about \d+ /);
  const res = await m.request.post('/api/work', { data: { action: 'save', rep: 'may', ct, out: 'Left VM', now: NOW } });
  expect(res.status()).toBe(200);
  expect(await withDb(db => db.collection('call_log').findOne({ ct, live: true }, { sort: { _id: -1 } }))).toMatchObject({ aud: 'A-001' });
  // not their contact
  const other = (await withDb(db => db.collection('reservations').findOne({ date: DAY, rep: { $ne: 'may' } })))!.ct;
  expect((await m.request.post('/api/work', { data: { action: 'badphone', rep: 'may', ct: other, ph: 0, now: NOW } })).status()).toBe(403);
});

test('Reports: the day by initiative and audience', async ({ browser }) => {
  const a = await page(browser, 'andrew', '/mgr/reports');
  const t = a.locator('[data-report-audiences]');
  await expect(t).toContainText('Fire Rebuild LA');
  await expect(t.locator('[data-aud-row="A-001"] td').nth(1)).toHaveText('1');
});

test('Waiting time of a call result, and the daily emails', async ({ browser, playwright }) => {
  const a = await page(browser, 'andrew', '/mgr/rules');
  await a.getByLabel('Days to wait after Left VM').fill('5'); await a.getByLabel('Days to wait after Left VM').blur();
  await saved(a, 'Left VM: waiting time saved');
  expect(await one('outcomes', 'Left VM')).toMatchObject({ recallDays: 5, calendarDays: false });

  const job = async (kind: string, secret = N8N_SECRET) => { const c = await playwright.request.newContext({ baseURL: BASE, storageState: { cookies: [], origins: [] } }); const r = await c.post('/api/jobs', { data: { kind }, headers: { 'X-Webhook-Secret': secret } }); return { status: r.status(), body: await r.json() }; };
  expect((await job('summary', 'nope')).status).toBe(401);
  expect((await job('summary')).body).toMatchObject({ ok: true, emails: [], note: 'The daily summary is off' });
  expect((await job('lists')).body).toMatchObject({ ok: true, emails: [] });
  // without the monday token nothing is read or changed
  expect((await job('monday')).status).toBe(503);

  await a.click('[data-act=mailset][data-v="summary|1"]');
  await expect(a.locator('#toast')).toContainText('Write who gets the summary first');
  await a.fill('#mailto', 'boss@example.com'); await a.locator('#mailto').blur();
  await saved(a, 'Daily emails saved');
  await a.click('[data-act=mailset][data-v="summary|1"]'); await a.click('[data-act=mailset][data-v="lists|1"]');
  await expect.poll(async () => (await one('rules', 'default'))!.mail).toEqual({ summary: true, lists: true, to: ['boss@example.com'] });
  const s = (await job('summary')).body.emails;
  expect(s).toHaveLength(1);
  expect(s[0]).toMatchObject({ to: 'boss@example.com' }); expect(s[0].html).toContain('New Leads');

  await a.goto('/mgr/users'); await a.waitForLoadState('networkidle');
  await a.locator('[data-user=maya]').getByRole('button', { name: 'Edit' }).click();
  await a.fill('#u-email', 'maya@example.com');
  await a.getByRole('button', { name: 'Save', exact: true }).click();
  await saved(a, 'Maya Torres saved');
  const l = (await job('lists')).body;
  expect(l.emails.map((x: { to: string }) => x.to)).toEqual(['maya@example.com']);
  expect(l.note).toMatch(/Without an email/);
});

test('A contact found in monday keeps its mark when a manager edits it', async ({ browser }) => {
  const c = (await withDb(db => db.collection('contacts').findOne({ n: 'Michael Brandt' })))!, id = String(c._id);
  const a = await page(browser, 'andrew', '/prp/cts');
  await withDb(db => db.collection('contacts').updateOne({ _id: id as never }, { $set: { mnd: 'Active Leads: Brandt' } }));
  await a.fill('#srcts', 'Michael Brandt');
  await a.click(`[data-ct="${id}"]`);
  await a.fill('#ctemail', 'mb@example.com');
  await a.click('[data-act=ctsave]');
  await expect.poll(async () => (await one('contacts', id))!.email).toBe('mb@example.com');
  expect((await one('contacts', id))!.mnd).toBe('Active Leads: Brandt');
  await a.reload(); await a.waitForLoadState('networkidle');
  await a.selectOption('#ctfilter', 'pipe');
  await expect(a.locator(`[data-ct="${id}"]`)).toContainText('sales pipeline: Active Leads');
});
