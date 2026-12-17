/* feat/andrew-feedback, end to end on calloutreach_e2e: UI -> API -> MongoDB. No email is sent and
 * monday is never called: the jobs only answer what n8n would send. */
import { expect, test, type Browser, type Page } from '@playwright/test';
import { createSession, ensureTeamUsers } from '../../lib/db/auth-core';
import { runMigrations } from '../../lib/db/migrations';
import { DEMO_TEAM } from '../../lib/domain/demo';
import { N8N_SECRET, resetUsers, reseed, withDb } from './db';
import { choose, fixClock } from './targets';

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
const saved = async (p: Page, text: string) => { await expect(p.locator('#toast')).toContainText(text); await p.waitForTimeout(800); }; // the toast shows before the save reaches the database

test('Campaign Management: an audience with AND / OR, and its live count', async ({ browser }) => {
  const a = await page(browser, 'andrew', '/campaigns');
  await expect(a.locator('[data-audiences] .rows')).toHaveCount(1); // one table, with the initiative of each audience
  await expect(a.locator('[data-audience=pp]')).toContainText('Fire Rebuild');
  await expect(a.locator('.op-h .acts button')).toHaveText(['New audience', 'New campaign']);
  await a.click('[data-act=newaud]');
  const save = a.locator('[data-act=audsave]');
  await expect(save).toBeDisabled();
  await a.fill('#audn', 'Palisades permit holders');
  await a.locator('[data-cond="0|0"]').getByRole('button', { name: 'Pacific Palisades' }).click();
  const before = await a.locator('[data-audcount] b').first().textContent();
  await a.click('[data-act=audaddc]');
  await choose(a.locator('[data-cond="0|1"]').getByLabel('Field'), 'permit');
  await a.locator('[data-cond="0|1"]').getByRole('button', { name: 'Permit Issued' }).click();
  expect(Number(await a.locator('[data-audcount] b').first().textContent())).toBeLessThan(Number(before));
  await a.click('[data-act=audaddg]');
  await expect(save).toBeDisabled(); // the new group has no value yet
  await choose(a.locator('[data-cond="1|0"]').getByLabel('Field'), 'permitDate');
  await choose(a.locator('[data-cond="1|0"]').getByLabel('Condition', { exact: true }), 'last');
  await a.locator('[data-cond="1|0"]').getByLabel('Value of Permit date').fill('30');
  await expect(a.locator('.modal textarea')).toHaveCount(0); // no script or offer
  await save.click();
  await saved(a, 'Palisades permit holders created');
  expect(await one('audiences', 'A-001')).toMatchObject({
    n: 'Palisades permit holders', ini: 'Fire Rebuild', active: true,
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
  const a = await page(browser, 'andrew', '/campaigns');
  // a new one, written in the audience it is for; then the list, and back to the audience as it was
  await a.click('[data-audience=ad] [data-act=audedit]');
  await choose(a.getByLabel('Initiative', { exact: true }), '+');
  await expect(a.locator('[data-act=audsave]')).toBeDisabled();
  await a.getByLabel('New initiative').fill('Test'); await a.click('[data-act=audsave]');
  await saved(a, 'Altadena saved');
  expect((await one('audiences', 'ad'))!.ini).toBe('Test');
  await a.click('[data-audience=ad] [data-act=audedit]');
  await a.fill('#audn', 'Altadena north');
  await choose(a.getByLabel('Initiative', { exact: true }), '~');
  await a.getByLabel('Initiative 1', { exact: true }).fill('Fire Rebuild LA');
  await a.click('[data-act=inisave]');
  await saved(a, 'Initiatives saved');
  await expect(a.locator('#audn')).toHaveValue('Altadena north'); await expect(a.getByLabel('Initiative', { exact: true })).toHaveAttribute('data-value', 'Test');
  await choose(a.getByLabel('Initiative', { exact: true }), 'Fire Rebuild LA'); await a.fill('#audn', 'Altadena'); await a.click('[data-act=audsave]');
  await saved(a, 'Altadena saved');
  expect((await one('rules', 'default'))!.inis).toEqual(['Fire Rebuild LA', 'Construction Intent Signals', 'Referral & Brand', 'Acquisition', 'Test']);
  expect((await one('audiences', 'pp'))!.ini).toBe('Fire Rebuild LA');
  await expect(a.locator('[data-audience=pp]')).toContainText('Fire Rebuild LA');
});

test('The priorities of each rep: the matrix, what is not valid, discard and save', async ({ browser }) => {
  const a = await page(browser, 'andrew', '/assignment-rules');
  const aud = (p: string) => a.getByLabel(`Maya Torres, ${p}: audience`), pct = (p: string) => a.getByLabel(`Maya Torres, ${p}: percentage`);
  const save = a.locator('[data-act=amsave]'), discard = a.locator('[data-act=amdiscard]'), total = a.locator('[data-total=may]');
  await expect(a.locator('.am-rep')).toHaveText([/Maya Torres/, /Daniel Brooks/, /Priya Shah/]);
  // an audience outside her campaigns is listed, with the reason, and cannot be picked
  const list = a.locator('[role=listbox]'), opts = list.locator('[role=option]');
  await aud('P1').click();
  await expect(list).toContainText('Add to one of their campaigns first');
  await list.locator('[data-value=ad]').click({ force: true }); // not available: the click does nothing
  await expect(list).toBeVisible();
  await a.keyboard.press('Escape');
  await expect(list).toHaveCount(0); await expect(aud('P1')).toHaveAttribute('data-value', 'pp');
  await expect(a.locator('.am-tag')).toHaveText(['P1', 'P2', 'P3', 'P4', 'P5']);
  await expect(total).toContainText('100%'); await expect(total).toContainText('Valid allocation');
  await expect(a.locator('[data-am-all]')).toHaveText('All allocations total 100%');
  await expect(save).toBeDisabled(); await expect(discard).toBeDisabled();
  // only the audiences of her campaigns, none twice; an unassigned priority takes no percentage
  await aud('P3').click();
  await expect(opts).toHaveText(['Unassigned', 'Pacific PalisadesIn P1', 'Sunset MesaIn P2', 'Palisades permit holders', 'Malibu', 'Altadena']);
  await expect(opts.nth(2)).toHaveAttribute('aria-disabled', 'true');
  // the keyboard skips what is not available
  await a.keyboard.press('ArrowDown'); await a.keyboard.press('Enter');
  await expect(aud('P3')).toHaveText('Palisades permit holders');
  await choose(aud('P3'), '');
  await expect(pct('P3')).toBeDisabled();
  await pct('P1').fill('50');
  await expect(total).toContainText('Total is 90%, it must be 100%');
  await expect(a.locator('[data-am-all]')).toHaveText('1 rep without a valid allocation');
  await expect(save).toBeDisabled();
  await discard.click();
  await expect(pct('P1')).toHaveValue('60'); await expect(discard).toBeDisabled();
  await choose(aud('P1'), ''); // unassigned goes back to 0%
  await expect(pct('P1')).toHaveValue('0');
  await choose(aud('P1'), 'A-001'); await pct('P1').fill('50');
  await choose(aud('P2'), 'pp'); await pct('P2').fill('50');
  await a.getByLabel('Maya Torres: daily capacity').fill('60'); await a.getByLabel('Maya Torres: batch').fill('25');
  await save.click();
  await saved(a, 'Assignment rules saved for Maya Torres');
  const r = (await one('rules', 'default'))!, none = { aud: null, pct: 0 };
  expect(r.reps.may).toEqual({ cap: 60, batch: 25, priorities: [{ aud: 'A-001', pct: 50 }, { aud: 'pp', pct: 50 }, none, none, none], on: true });
  // the server checks the same
  const post = async (priorities: unknown[]) => { const x = await a.request.post('/api/state', { data: { changes: { rules: { upsert: [{ ...r, reps: { ...r.reps, may: { ...r.reps.may, priorities } } }] } } } }); return [x.status(), (await x.json()).error]; };
  expect(await post([{ aud: 'pp', pct: 60 }, none, none, none, none])).toEqual([400, 'Total is 60%, it must be 100%']);
  expect((await post([{ aud: 'pp', pct: 60 }, { aud: 'pp', pct: 40 }, none, none, none]))[0]).toBe(400);
  expect((await post([{ aud: 'pp', pct: 60 }, { aud: null, pct: 40 }, none, none, none]))[0]).toBe(400);
  expect((await post([{ aud: 'ad', pct: 100 }, none, none, none, none]))[0]).toBe(400); // not in her campaigns
  const worse = await a.request.post('/api/state', { data: { changes: { audiences: { upsert: [{ _id: 'A-009', n: 'x', ini: 'y', any: [[{ f: 'nope', op: 'is', v: ['1'] }]], active: true, pos: 9 }] } } } });
  expect(worse.status()).toBe(400);
});

test('The rep: main audience and the others, the script, and one wrong number without losing the contact', async ({ browser }) => {
  // the morning again, now with Maya's new priorities
  await withDb(async db => { for (const c of ['workdays', 'reservations', 'property_locks']) await db.collection(c).deleteMany({ date: DAY }); });
  const m = await page(browser, 'maya', '/today');
  await m.click('[data-act=startday]');
  await saved(m, 'Workday started');
  const list = await withDb(db => db.collection('reservations').find({ date: DAY, rep: 'may' }).sort({ order: 1 }).toArray());
  expect(new Set(list.map(x => x.aud).filter(Boolean))).toEqual(new Set(['pp', 'A-001']));
  const laura = (await withDb(db => db.collection('contacts').findOne({ n: 'Laura Whitfield' })))!, id = String(laura._id);
  expect(list[0].ct).toBe(id); // her own follow-up first
  await expect(m.locator(`.qi[data-hl="${id}"]`)).toContainText('Your follow-up');
  const cold = list.filter(x => x.pri).map(x => x.pri);
  expect(cold.length).toBeGreaterThan(0);
  expect(await m.locator('.qi .pr.p1').count()).toBeGreaterThan(0);
  await m.click(`.qi[data-hl="${id}"]`);
  await expect(m.locator('.wdet')).toContainText('Also in Palisades permit holders');
  await m.locator(`[data-act=phbad][data-v="${id}|0"]`).click();
  await saved(m, '(310) 555-0142 marked wrong');
  const ph = await withDb(db => db.collection('phone_numbers').find({ ct: id }).sort({ idx: 1 }).toArray());
  expect(ph.map(x => x.st)).toEqual(['bad', 'untested']);
  expect(await one('contacts', id)).toMatchObject({ out: 'Follow Up', att: laura.att });
  await expect(m.locator(`.qi[data-hl="${id}"]`)).not.toHaveClass(/done/);
  await expect(m.locator('[data-act=phbad]')).toHaveCount(0); // one number left: it is closed with the result
  // a contact that came from the new audience, with the draft script
  const ct = list.find(x => x.aud === 'A-001')!.ct;
  await m.click(`.qi[data-hl="${ct}"]`);
  await m.click('[data-act=togscript]');
  await expect(m.locator('.script')).toContainText(/^Hi \w+, this is Maya with Arzuman Brothers/);
  const res = await m.request.post('/api/work', { data: { action: 'save', rep: 'may', ct, out: 'Left VM', now: NOW } });
  expect(res.status()).toBe(200);
  expect(await withDb(db => db.collection('call_log').findOne({ ct, live: true }, { sort: { _id: -1 } }))).toMatchObject({ aud: 'A-001' });
  // not their contact
  const other = (await withDb(db => db.collection('reservations').findOne({ date: DAY, rep: { $ne: 'may' } })))!.ct;
  expect((await m.request.post('/api/work', { data: { action: 'badphone', rep: 'may', ct: other, ph: 0, now: NOW } })).status()).toBe(403);
});

test('The rep logs a text with the Save button at the top; the permit date and the map are in the header', async ({ browser }) => {
  const m = await page(browser, 'maya', '/today');
  const open = await withDb(async db => { const r = await db.collection('reservations').find({ date: DAY, rep: 'may', done: null }).toArray(); return db.collection('contacts').find({ _id: { $in: r.map(x => x.ct) } as never, stop: null }).toArray(); });
  const prop = await withDb(db => db.collection('properties').findOne({ _id: { $in: open.map(x => x.prop) } as never, permit: 'Permit Issued', permitDate: { $ne: null } }));
  const c = open.find(x => x.prop === String(prop!._id))!, id = String(c._id);
  await m.click(`.qi[data-hl="${id}"]`);
  await expect(m.locator('.wdet .pills').first()).toContainText(/Permit Issued \w{3} \d+, \d{4}/);
  const map = m.locator('[data-map]');
  await expect(map).toHaveAttribute('href', /^https:\/\/www\.google\.com\/maps\/place\/.+!1e3$/);
  await expect(map).toHaveAttribute('target', '_blank');
  const top = m.locator('.dcard h3 [data-act=saveout]');
  await expect(top).toBeDisabled();
  await m.locator('.ob', { hasText: 'Text Sent' }).click();
  await top.click();
  await saved(m, 'Text Sent saved');
  expect(await withDb(db => db.collection('call_log').findOne({ ct: id, live: true }, { sort: { _id: -1 } }))).toMatchObject({ out: 'Text Sent', rep: 'may' });
  expect((await one('contacts', id))!.att).toBe(c.att);
});

test('The migration adds Text Sent to a catalog that does not have it, after Left VM, once', async () => {
  await withDb(async db => {
    await db.collection('outcomes').deleteOne({ _id: 'Text Sent' as never });
    await db.collection('migrations').deleteOne({ _id: '2026-12-text-sent' as never });
    await runMigrations(db);
    const l = await db.collection('outcomes').find().sort({ pos: 1 }).toArray();
    expect(l.slice(0, 4).map(x => String(x._id))).toEqual(['Not Contacted', 'Left VM', 'Text Sent', 'Wrong Number']);
    expect(new Set(l.map(x => x.pos)).size).toBe(12);
    expect((await runMigrations(db)).every(x => x.skipped)).toBe(true);
  });
});

test('Reports: the day by initiative and audience', async ({ browser }) => {
  const a = await page(browser, 'andrew', '/reports');
  const t = a.locator('[data-report-audiences]');
  await expect(t).toContainText('Fire Rebuild LA');
  await expect(t.locator('[data-aud-row="A-001"] td').nth(1)).toHaveText('1');
});

test('Waiting time of a call result, and the daily emails', async ({ browser, playwright }) => {
  const a = await page(browser, 'andrew', '/assignment-rules');
  // only the number can be changed: business or calendar days is fixed
  await expect(a.locator('[data-area=outcomes] table button')).toHaveCount(0);
  await expect(a.locator('[data-outcome="Left VM"] [data-unit]')).toHaveText('business days'); await expect(a.locator('[data-outcome=Undecided] [data-unit]')).toHaveText('days');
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

  await a.goto('/users'); await a.waitForLoadState('networkidle');
  await a.locator('[data-user=maya]').getByRole('button', { name: 'Edit' }).click();
  await a.fill('#u-email', 'maya@example.com');
  await a.getByRole('button', { name: 'Save', exact: true }).click();
  await saved(a, 'Maya Torres saved');
  const l = (await job('lists')).body;
  expect(l.emails.map((x: { to: string }) => x.to)).toEqual(['maya@example.com']);
  expect(l.note).toMatch(/Without an email/);
});

test('A rep without priorities only has callbacks, and the matrix says so; a viewer cannot change it', async ({ browser }) => {
  await withDb(async db => { await db.collection('rules').updateOne({ _id: 'default' as never }, { $unset: { 'reps.pri': '' } }); await db.collection('users').updateOne({ _id: 'daniel' as never }, { $set: { role: 'viewer', perms: ['mgr.view', 'prp.view'] } }); });
  const a = await page(browser, 'andrew', '/assignment-rules');
  await expect(a.locator('[data-total=pri]')).toContainText('Set this rep’s priorities to start allocating');
  const v = await page(browser, 'daniel', '/assignment-rules');
  await expect(v.getByLabel('Maya Torres, P1: audience')).toBeDisabled();
  await expect(v.locator('[data-act=amsave]')).toHaveCount(0);
});

test('The migration turns percentages by audience into P1 to P5, once', async () => {
  await withDb(async db => {
    await db.collection('rules').updateOne({ _id: 'default' as never }, { $set: { 'reps.pri': { cap: 120, batch: 30, pct: { ad: 30, mb: 70 }, on: true } } });
    await db.collection('migrations').deleteOne({ _id: '2026-12-rep-priorities' as never });
    const r = (await runMigrations(db)).find(x => x.name === '2026-12-rep-priorities')!;
    expect(r.result).toBe('pri: P1 mb 70%, P2 ad 30%, P3 unassigned, P4 unassigned, P5 unassigned, active');
    expect((await db.collection('rules').findOne({ _id: 'default' as never }))!.reps.pri).toMatchObject({ cap: 120, on: true, priorities: [{ aud: 'mb', pct: 70 }, { aud: 'ad', pct: 30 }, { aud: null, pct: 0 }, { aud: null, pct: 0 }, { aud: null, pct: 0 }] });
    expect((await runMigrations(db)).every(x => x.skipped)).toBe(true);
  });
});

test('A contact found in monday keeps its mark when a manager edits it', async ({ browser }) => {
  const c = (await withDb(db => db.collection('contacts').findOne({ n: 'Michael Brandt' })))!, id = String(c._id);
  const a = await page(browser, 'andrew', '/contacts');
  await withDb(db => db.collection('contacts').updateOne({ _id: id as never }, { $set: { mnd: 'Active Leads: Brandt' } }));
  await a.fill('#srcts', 'Michael Brandt');
  await a.click(`[data-ct="${id}"]`);
  await a.fill('#ctemail', 'mb@example.com');
  await a.click('[data-act=ctsave]');
  await expect.poll(async () => (await one('contacts', id))!.email).toBe('mb@example.com');
  expect((await one('contacts', id))!.mnd).toBe('Active Leads: Brandt');
  await a.reload(); await a.waitForLoadState('networkidle');
  await choose(a.locator('#ctfilter'), 'pipe');
  await expect(a.locator(`[data-ct="${id}"]`)).toContainText('sales pipeline: Active Leads');
});
