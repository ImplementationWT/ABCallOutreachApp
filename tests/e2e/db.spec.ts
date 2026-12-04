/* What the app does is saved in MongoDB and comes back after a reload. */
import { expect, test } from '@playwright/test';
import { btn, idle, openApp } from './targets';
import { reseed, withDb } from './db';

test.beforeEach(async () => { await reseed(); });

test('a saved call, a new campaign and a rule survive a reload', async ({ page }) => {
  await openApp(page, '/');
  await expect(page).toHaveURL(/\/mgr\/reports$/);
  await btn(page, 'Open as Maya').click(); await idle(page);
  await btn(page, 'Start Workday').click(); await idle(page);
  await page.locator('.ob', { hasText: 'Left VM' }).first().click(); await idle(page);
  await page.locator('textarea.fld').first().fill('Saved in MongoDB');
  await btn(page, 'Save and next').click(); await idle(page);
  await expect(page.locator('.qhead b')).toHaveText('Today: 1 of 14 documented');
  await page.waitForTimeout(800);

  await withDb(async db => {
    const call = await db.collection('call_log').findOne({ note: 'Saved in MongoDB' });
    expect(call).toMatchObject({ rep: 'may', out: 'Left VM', live: true });
    expect(await db.collection('workdays').findOne({ _id: '2026-11-02:may' as never })).toMatchObject({ st: 'started' }); // the fixed demo day
    expect(await db.collection('contacts').findOne({ _id: call!.ct })).toMatchObject({ n: 'Laura Whitfield', out: 'Left VM', att: 3 });
  });

  await page.reload(); await page.waitForLoadState('networkidle');
  await expect(page.locator('.qhead b')).toHaveText('Today: 1 of 14 documented');
  await expect(page.locator('.qi.done')).toContainText('Left VM');

  await page.goto('/mgr/camp'); await page.waitForLoadState('networkidle');
  await btn(page, 'New campaign').click(); await idle(page);
  await btn(page, 'Create campaign').click(); await idle(page);
  await page.goto('/mgr/rules'); await page.waitForLoadState('networkidle'); // Global Assignment Rules
  await page.locator('#cfg-maxAtt').fill('4'); await page.locator('#cfg-maxAtt').blur(); await idle(page);
  await page.waitForTimeout(800);
  await page.reload(); await page.waitForLoadState('networkidle');
  await expect(page.locator('#cfg-maxAtt')).toHaveValue('4');
  await page.goto('/mgr/camp'); await page.waitForLoadState('networkidle');
  await expect(page.locator('[data-camp=C-0001]')).toContainText('Active');
  await withDb(async db => {
    expect(await db.collection('rules').findOne({})).toMatchObject({ maxAtt: 4 });
    expect(await db.collection('campaigns').countDocuments()).toBe(6);
  });
});

test('the database rejects a malformed document', async ({ request }) => {
  const res = await request.post('/api/state', { data: { changes: { hand_offs: { upsert: [{ _id: 'L-1', prop: 'P-1', ct: 'C-5001', rep: 'nobody', at: 'yesterday', out: 'Maybe', src: 'Outbound', pos: 0 }] } } } });
  expect(res.status()).toBe(500);
  // call results are only saved by the server (/api/work)
  const call = await request.post('/api/state', { data: { changes: { call_log: { upsert: [{ _id: 1, ct: 'C-5001', rep: 'may', at: '2026-11-02T09:00', out: 'Left VM', ph: '' }] } } } });
  expect(call.status()).toBe(403);
  const bad = await request.post('/api/state', { data: { changes: { users: { upsert: [{ _id: 'x' }] } } } });
  expect(bad.status()).toBe(400);
});

test('a new day: the first load runs the morning allocation for the active campaigns (a paused one gives nothing)', async ({ page }) => {
  await openApp(page, '/mgr/camp');
  // A new campaign starts with every active rep (feat/dynamic-reps): Priya is taken out, so it is Maya and Daniel
  await btn(page, 'New campaign').click(); await idle(page);
  await page.locator('.modal [data-act=ncrep]', { hasText: 'Priya Shah' }).click(); await idle(page);
  await btn(page, 'Create campaign').click(); await idle(page);
  // Priya's only campaign is paused: no list for her tomorrow
  await page.locator('[data-camp=C-ADMB] [data-act=camppause]').click(); await idle(page);
  await expect(page.locator('[data-camp=C-ADMB]')).toContainText('Paused');
  await expect(page.locator('[data-camp=C-ADMB] [data-act=campresume]')).toBeVisible();
  await page.waitForTimeout(800);
  expect(await withDb(db => db.collection('campaigns').findOne({ _id: 'C-ADMB' as never }))).toMatchObject({ status: 'paused', since: '2026-11-02' });
  await page.clock.setFixedTime(new Date(2026, 10, 3, 9, 0));
  await page.goto('/'); await page.waitForLoadState('networkidle');
  await expect(page).toHaveURL(/\/mgr\/reports$/);
  await expect(page.locator('.op-h p')).toContainText('Tue, Nov 3');
  await expect(page.locator('.repc', { hasText: 'Maya Torres' })).toContainText('Pacific Palisades');
  await expect(page.locator('.repc', { hasText: 'Priya Shah' })).toContainText('No active campaign');
  await page.waitForTimeout(800);
  await withDb(async db => {
    expect(await db.collection('workdays').countDocuments({ date: '2026-11-03' })).toBe(3);
    expect(await db.collection('reservations').countDocuments({ date: '2026-11-03', rep: 'may' })).toBeGreaterThan(0);
    expect(await db.collection('reservations').countDocuments({ date: '2026-11-03', rep: 'pri' })).toBe(0);
    expect(await db.collection('reservations').countDocuments({ date: '2026-11-02' })).toBe(42); // yesterday stays as history
  });
  await page.reload(); await page.waitForLoadState('networkidle');
  await expect(page.locator('.repc', { hasText: 'Maya Torres' })).toContainText(/0 of [1-9]\d* documented/);
  await expect(page.locator('.repc', { hasText: 'Maya Torres' })).toContainText('Not started');
});
