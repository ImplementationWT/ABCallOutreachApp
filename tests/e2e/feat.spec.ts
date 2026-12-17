/* feat/campaign-filtering (Andrew's round 1), end to end on calloutreach_e2e: UI -> API -> MongoDB.
 * Users: maya (rep) and admin. Day: the seed's demo day, Mon Nov 2, 2026 (browser clock fixed). */
import { expect, test, type APIRequestContext, type Browser, type Page } from '@playwright/test';
import { createSession, ensureTeamUsers } from '../../lib/db/auth-core';
import { DEMO_TEAM } from '../../lib/domain/demo';
import { resetUsers, reseed, withDb } from './db';
import { runMigrations } from '../../lib/db/migrations';
import { choose, fixClock, switchApp } from './targets';
import { oldPaths } from '../../lib/state/pages';

const DAY = '2026-11-02';
const NOW = `${DAY}T09:00`;
const BASE = 'http://localhost:3217';
const cookie = (token: string) => ({ cookies: [{ name: 'ab_session', value: token, domain: 'localhost', path: '/', expires: -1, httpOnly: true, secure: false, sameSite: 'Lax' as const }], origins: [] });
const token = (user: string) => withDb(db => createSession(db, user));

test.describe.configure({ mode: 'serial' });
test.beforeAll(async () => {
  await reseed();
  await withDb(async db => { await ensureTeamUsers(db, DEMO_TEAM); await db.collection('users').updateMany({}, { $set: { mustChange: false } }); });
});
test.afterAll(async () => { await resetUsers(); await reseed(); });

async function page(browser: Browser, user: string, path = '/today'): Promise<Page> {
  const p = await browser.newPage({ storageState: cookie(await token(user)), viewport: { width: 1440, height: 900 } });
  await fixClock(p);
  await p.goto(path);
  await p.waitForLoadState('networkidle');
  const start = p.locator('[data-act=startday]');
  if (path === '/today' && await start.count()) { await start.click(); await expect(p.locator('#toast')).toContainText('Workday started'); await p.waitForLoadState('networkidle'); }
  return p;
}
async function api(pw: { request: { newContext: (o: object) => Promise<APIRequestContext> } }, user: string) {
  return pw.request.newContext({ baseURL: BASE, storageState: cookie(await token(user)) });
}
/** A contact of Maya's list today, not documented yet, that is its own document (not a second property slot). */
const mayaOpen = () => withDb(async db => {
  const r = await db.collection('reservations').find({ date: DAY, rep: 'may', done: null }).toArray();
  return String(r.find(x => !String(x.ct).includes('@'))!.ct);
});

test.describe('1. Wrong Number', () => {
  test('it is not an attempt; the number dialed is marked wrong; a wrong number cannot be the one saved', async ({ playwright }) => {
    expect(await withDb(db => db.collection('outcomes').findOne({ _id: 'Wrong Number' as never }))).toMatchObject({ countsAsAttempt: false });
    const ct = await mayaOpen();
    // the contact's numbers: only the first one, plus a second number the rep dials
    await withDb(async db => { await db.collection('phone_numbers').deleteMany({ ct, idx: { $ne: 0 } }); await db.collection('phone_numbers').updateOne({ ct, idx: 0 }, { $set: { st: 'untested' } }); await db.collection('phone_numbers').insertOne({ _id: `${ct}#1` as never, ct, idx: 1, n: '(310) 555-0999', st: 'untested' }); });
    const att = (await withDb(db => db.collection('contacts').findOne({ _id: ct as never })))!.att;
    const maya = await api(playwright, 'maya');
    const res = await maya.post('/api/work', { data: { action: 'save', rep: 'may', ct, out: 'Wrong Number', ph: 1, now: NOW } });
    expect(res.status()).toBe(200);
    const phones = await withDb(db => db.collection('phone_numbers').find({ ct }).sort({ idx: 1 }).toArray());
    expect(phones[1].st).toBe('bad');
    expect(phones[0].st).not.toBe('bad');
    expect((await withDb(db => db.collection('contacts').findOne({ _id: ct as never })))!.att).toBe(att);
    expect(await withDb(db => db.collection('call_log').findOne({ ct, out: 'Wrong Number' }))).toMatchObject({ ph: '(310) 555-0999' });
    // saving again on the number already marked wrong is refused
    const again = await maya.post('/api/work', { data: { action: 'save', rep: 'may', ct, out: 'Left VM', ph: 1, now: NOW } });
    expect(again.status()).toBe(400);
    expect((await again.json()).error).toBe('That number is marked wrong: call another one');
  });
  test('with no other valid number the contact leaves the pool (Contacts: on hold, no number)', async ({ playwright }) => {
    const ct = await mayaOpen();
    await withDb(db => db.collection('phone_numbers').deleteMany({ ct, idx: { $ne: 0 } }));
    const maya = await api(playwright, 'maya');
    expect((await maya.post('/api/work', { data: { action: 'save', rep: 'may', ct, out: 'Wrong Number', now: NOW } })).status()).toBe(200);
    expect(await withDb(db => db.collection('phone_numbers').findOne({ ct, idx: 0 }))).toMatchObject({ st: 'bad' });
    expect(await withDb(db => db.collection('contacts').findOne({ _id: ct as never }))).toMatchObject({ out: 'Wrong Number', nextAt: null });
  });
});

test.describe('2. Permanent campaigns', () => {
  test('migration: the daily campaigns that exist are ended with their history; running it again changes nothing', async () => {
    await withDb(async db => {
      await db.collection('campaigns').insertOne({ _id: 'C-0915-Z' as never, date: '2026-09-15', auds: ['pp'], reps: ['may'], goal: 1, pos: 50 });
      await db.collection('migrations').deleteOne({ _id: '2026-11-permanent-campaigns' as never });
      const r = await runMigrations(db);
      expect(r.find(x => x.name === '2026-11-permanent-campaigns')).toMatchObject({ skipped: false, result: '1 daily campaign ended' });
      expect(await db.collection('campaigns').findOne({ _id: 'C-0915-Z' as never })).toMatchObject({ status: 'ended', since: '2026-09-15', date: '2026-09-15', auds: ['pp'] });
      expect(await db.collection('campaigns').countDocuments({ status: 'active' })).toBe(2);
      expect((await runMigrations(db)).every(x => x.skipped)).toBe(true);
      await db.collection('campaigns').deleteOne({ _id: 'C-0915-Z' as never });
    });
  });
  test('Campaign Management: the audiences first, then one list (not grouped): active, then paused, then ended', async ({ browser }) => {
    const p = await page(browser, 'admin', '/campaigns');
    const y = async (s: string) => (await p.locator(s).first().boundingBox())!.y;
    expect(await y('[data-audiences]')).toBeLessThan(await y('[data-camps]'));
    await expect(p.locator('[data-camps] [data-camp]')).toHaveCount(5);
    const order = await p.locator('[data-camps] [data-camp]').evaluateAll(els => els.map(e => e.getAttribute('data-camp')));
    expect(order.slice(0, 2).sort()).toEqual(['C-ADMB', 'C-PPSM']);
    await expect(p.locator('[data-camp=C-PPSM]')).toContainText('Active');
    await expect(p.locator('[data-camps]')).toContainText('Daily campaign of');
    await expect(p.locator('[data-camps] .grp-h')).toHaveCount(0); // no groups
  });
  test('filter by audience', async ({ browser }) => {
    const p = await page(browser, 'admin', '/campaigns');
    const aud = p.getByLabel('Filter by audience'), n = await withDb(db => db.collection('audiences').countDocuments());
    await aud.click(); await expect(p.locator('[role=option]')).toHaveCount(n + 1); await p.keyboard.press('Escape'); // every audience there is, and All
    // fewer rows: the page does not move or change its width
    await p.setViewportSize({ width: 1280, height: 620 });
    await p.locator('#main').evaluate(e => { e.scrollTop = e.scrollHeight; });
    const at = await aud.boundingBox();
    await choose(aud, 'mb');
    expect(await aud.boundingBox()).toEqual(at);
    await expect(p.locator('[data-camps] [data-camp]')).toHaveCount(2); // Altadena and Malibu: active and its old daily one
    for (const t of await p.locator('[data-camps] [data-camp]').allTextContents()) expect(t).toContain('Malibu');
    await choose(aud, 'all');
    await expect(p.locator('[data-camps] [data-camp]')).toHaveCount(5);
  });
  test('row actions say what they do; pause turns into resume; edit changes audiences and reps', async ({ browser }) => {
    const p = await page(browser, 'admin', '/campaigns');
    const row = p.locator('[data-camp=C-ADMB]');
    await expect(row.locator('button')).toHaveText(['Edit', 'Pause', 'End']);
    for (const b of await row.locator('button').all()) expect(await b.getAttribute('aria-label')).toBeTruthy();
    expect(await row.locator('[data-act=campend]').evaluate(e => getComputedStyle(e).color)).not.toBe(await row.locator('[data-act=campedit]').evaluate(e => getComputedStyle(e).color)); // red
    await row.locator('[data-act=camppause]').click();
    await expect(row).toContainText('Paused');
    await expect(row.locator('[data-act=camppause]')).toHaveCount(0);
    await row.locator('[data-act=campresume]').click();
    await expect(row).toContainText('Active');
    await row.locator('[data-act=campedit]').click();
    await expect(p.locator('.modal')).toContainText('Edit campaign');
    await p.click('.modal [data-act=ncaud][data-v=mb]'); // Altadena only
    await p.click('.modal [data-act=ncrep][data-v=may]'); // and Maya too
    await p.click('.modal [data-act=ncsave]');
    await expect(p.locator('#toast')).toContainText('saved');
    await p.waitForTimeout(800);
    expect(await withDb(db => db.collection('campaigns').findOne({ _id: 'C-ADMB' as never }))).toMatchObject({ status: 'active', auds: ['ad'], reps: ['dan', 'pri', 'may'] });
    await withDb(db => db.collection('campaigns').updateOne({ _id: 'C-ADMB' as never }, { $set: { auds: ['ad', 'mb'], reps: ['dan', 'pri'] } }));
  });
  test('ending a campaign stops its assignments and keeps its history; the rep sees "No active campaigns"', async ({ browser }) => {
    const calls = await withDb(db => db.collection('call_log').countDocuments({ rep: 'may' }));
    const a = await page(browser, 'admin', '/campaigns');
    await a.locator('[data-camp=C-PPSM] [data-act=campend]').click();
    await expect(a.locator('.modal')).toContainText('Ending is final');
    await a.locator('.modal [data-act=campenddone]').click();
    await expect(a.locator('#toast')).toContainText('ended. Its history is kept');
    await expect(a.locator('[data-camp=C-PPSM]')).toContainText('Ended');
    await expect(a.locator('[data-camp=C-PPSM] [data-act=campresume], [data-camp=C-PPSM] [data-act=camppause]')).toHaveCount(0);
    await a.waitForTimeout(800);
    expect(await withDb(db => db.collection('campaigns').findOne({ _id: 'C-PPSM' as never }))).toMatchObject({ status: 'ended', since: DAY });
    expect(await withDb(db => db.collection('call_log').countDocuments({ rep: 'may' }))).toBe(calls);
    // Maya's day not started and her list empty: her start screen says why
    await withDb(async db => { await db.collection('reservations').deleteMany({ date: DAY, rep: 'may' }); await db.collection('workdays').updateOne({ _id: `${DAY}:may` as never }, { $set: { st: 'reserved', startedAt: null } }); });
    const m = await page(browser, 'maya', '/today?no-start');
    await expect(m.locator('.startw [data-empty=nocamp]')).toContainText('No active campaigns');
    await expect(m.locator('.startw')).not.toContainText('No campaign today');
    await withDb(db => db.collection('campaigns').updateOne({ _id: 'C-PPSM' as never }, { $set: { status: 'active', since: null } }));
  });
  test('a manager creates a campaign without a date: it is active at once', async ({ browser }) => {
    const a = await page(browser, 'admin', '/campaigns');
    await a.click('[data-act=newcamp]');
    await a.fill('#ncname', 'Malibu permits');
    await a.click('[data-act=ncaud][data-v=pp]'); await a.click('[data-act=ncaud][data-v=mb]');
    await a.click('.modal [data-act=ncsave]');
    await expect(a.locator('#toast')).toContainText('Campaign created: Malibu permits is active');
    await a.waitForTimeout(800);
    const c = await withDb(db => db.collection('campaigns').findOne({ n: 'Malibu permits' }));
    expect(c).toMatchObject({ status: 'active', auds: ['mb'], created: DAY });
    expect(c).not.toHaveProperty('date');
    await withDb(db => db.collection('campaigns').deleteOne({ _id: c!._id }));
  });
});

test.describe('3. Manual dialing', () => {
  test('one click from the list and from the contact card: a tel: link with the normalized number, and the result is recorded in the same view', async ({ browser }) => {
    await withDb(async db => { await db.collection('reservations').deleteMany({ date: DAY, rep: 'may' }); await db.collection('workdays').updateOne({ _id: `${DAY}:may` as never }, { $set: { st: 'reserved', startedAt: null } }); });
    const p = await page(browser, 'maya');
    const row = p.locator('.qi[data-act=qsel]:not(.done)').nth(1);
    const ck = (await row.getAttribute('data-v'))!;
    const link = row.locator('a.qcall');
    const href = (await link.getAttribute('href'))!;
    expect(href).toMatch(/^tel:\+1\d{10}$/);
    await link.click();
    // the contact is selected and on call, without leaving the view
    await expect(p).toHaveURL(/\/today$/);
    await expect(p.locator('.wdet .dh h2')).toHaveText((await row.locator('b').first().textContent())!);
    await expect(p.locator('.oncall')).toContainText('from your phone');
    const card = p.locator('.ph-r a[data-call]');
    expect(await card.first().getAttribute('href')).toMatch(/^tel:\+1\d{10}$/);
    await p.click(`[data-act=setout][data-v="${ck}|Left VM"]`);
    await p.click(`[data-act=saveout][data-v="${ck}"]`);
    await expect(p.locator('#toast')).toContainText('Left VM saved');
    expect(await withDb(db => db.collection('call_log').findOne({ ct: ck, out: 'Left VM', rep: 'may' }))).toBeTruthy();
  });
  test('a number marked wrong is not offered to call: no link in the card, and the list links the next valid one', async ({ browser }) => {
    const r = await withDb(db => db.collection('reservations').find({ date: DAY, rep: 'may', done: null }).toArray());
    const ct = String(r.find(x => !String(x.ct).includes('@'))!.ct);
    await withDb(async db => {
      await db.collection('phone_numbers').updateMany({ ct }, { $set: { st: 'bad' } });
      await db.collection('phone_numbers').insertOne({ _id: `${ct}#5` as never, ct, idx: 5, n: '(626) 555-0177', st: 'untested' });
    });
    const p = await page(browser, 'maya');
    await p.locator(`.qi[data-v="${ct}"]`).click();
    await expect(p.locator('.ph-r.bad')).not.toHaveCount(0);
    await expect(p.locator('.ph-r.bad a[data-call]')).toHaveCount(0);
    await expect(p.locator('.ph-r a[data-call]')).toHaveCount(1);
    expect(await p.locator(`.qi[data-v="${ct}"] a.qcall`).getAttribute('href')).toBe('tel:+16265550177');
  });
});

test.describe('4. Metrics', () => {
  test('catalog: "counts as connect" and "creates a lead"; the migration fills connect on a catalog that does not have it', async () => {
    await withDb(async db => {
      const col = db.collection('outcomes');
      const lead = (await col.find({ lead: true }).toArray()).map(d => d._id);
      expect(lead.sort()).toEqual(['Interested', 'Working on Plans']);
      await col.updateMany({}, { $unset: { connect: '' } });
      await db.collection('migrations').deleteOne({ _id: '2026-11-outcome-connect' as never });
      const r = await runMigrations(db);
      expect(r.find(x => x.name === '2026-11-outcome-connect')).toMatchObject({ skipped: false, result: 'connect set on 12 outcomes' });
      const no = (await col.find({ connect: false }).toArray()).map(d => d._id).sort();
      expect(no).toEqual(['Left VM', 'Not Contacted', 'Text Sent', 'Wrong Number']);
    });
  });
  test('"counts as connect" stays configurable through the catalog API (the screen was removed)', async ({ playwright }) => {
    const a = await api(playwright, 'andrew');
    expect((await a.post('/api/outcomes', { data: { action: 'update', name: 'Hung Up', connect: false } })).status()).toBe(200);
    expect(await withDb(db => db.collection('outcomes').findOne({ _id: 'Hung Up' as never }))).toMatchObject({ connect: false });
    await withDb(db => db.collection('outcomes').updateOne({ _id: 'Hung Up' as never }, { $set: { connect: true } }));
  });
  test('Reports: number tiles and charts for the day, from the recorded results, against last week', async ({ browser }) => {
    // last week's Monday: two calls by Daniel, one a connect
    await withDb(db => db.collection('call_log').insertMany([
      { _id: 800001 as never, ct: 'C-5001', rep: 'dan', at: '2026-10-26T10:00', out: 'Left VM', note: '', ph: '' },
      { _id: 800002 as never, ct: 'C-5001', rep: 'dan', at: '2026-10-26T10:05', out: 'Undecided', note: '', ph: '' },
    ]));
    const { calls, out } = await withDb(async db => ({
      calls: await db.collection('call_log').find({ at: { $regex: `^${DAY}` }, rep: { $in: ['may', 'dan', 'pri'] } }).toArray(),
      out: Object.fromEntries((await db.collection('outcomes').find({}).toArray()).map(o => [o._id, o])),
    }));
    const per = (rep?: string) => { const cs = calls.filter(c => !rep || c.rep === rep); return { calls: cs.length, con: cs.filter(c => out[c.out].connect).length, convos: cs.filter(c => out[c.out].group === 'conv').length, leads: cs.filter(c => out[c.out].lead).length }; };
    const p = await page(browser, 'admin', '/reports');
    await expect(p.locator('[data-report-day]')).toHaveText('Mon, Nov 2');
    await expect(p.locator('[data-report-vs]')).toHaveText('Compared with Mon, Oct 26');
    await expect(p.locator('[data-act=repnav][data-v="1"]')).toBeDisabled(); // nothing after today
    await expect(p.locator('#main')).not.toContainText('How each number is counted');
    const team = per();
    expect(team.calls).toBeGreaterThan(0);
    await expect(p.locator('[data-activity] [data-metric=calls] b')).toHaveText(String(team.calls));
    await expect(p.locator('[data-activity] [data-metric=connects] b')).toHaveText(String(team.con));
    await expect(p.locator('[data-activity] [data-metric=convos] b')).toHaveText(String(team.convos));
    await expect(p.locator('[data-activity] [data-metric=leads] b')).toHaveText(String(team.leads));
    await expect(p.locator('[data-activity] [data-metric=d2c] b')).toHaveText(Math.round(team.con * 100 / team.calls) + '%');
    // calls by rep: one bar per rep with its total; hover shows every metric of that rep
    for (const r of ['may', 'dan', 'pri']) await expect(p.locator(`[data-chart=calls-by-rep] [data-rep=${r}] .vval`)).toHaveText(String(per(r).calls));
    await p.locator('[data-chart=calls-by-rep] [data-rep=dan]').hover();
    const tip = p.locator('[data-chart=calls-by-rep] [data-chart-tip]');
    await expect(tip).toContainText('Daniel Brooks');
    for (const m of ['Calls Made', 'Connects', 'Conversations', 'New Leads', 'Dial to Connect', 'Connect to Lead']) await expect(tip).toContainText(m);
    // the team's trend: 14 days with a crosshair tooltip
    const svg = p.locator('[data-chart=team-trend] svg[role=img]');
    const bb = (await svg.boundingBox())!;
    await svg.hover({ position: { x: bb.width - 110, y: 60 } });
    await expect(p.locator('[data-chart=team-trend] [data-chart-tip]')).toContainText('Calls Made');
    await p.locator('[data-chart=team-trend] summary').click();
    await expect(p.locator('[data-chart=team-trend] .vtable tr')).toHaveCount(15);
    // the conversion rates by rep
    await expect(p.locator('[data-chart=rates-by-rep] [data-rep]')).toHaveCount(3);
    // against the same day last week (the seed's calls that day plus the two above)
    const prev = await withDb(db => db.collection('call_log').countDocuments({ at: { $regex: '^2026-10-26' }, rep: { $in: ['may', 'dan', 'pri'] } }));
    expect(prev).toBeGreaterThanOrEqual(2);
    await expect(p.locator('[data-activity] [data-metric=calls] .rtrend')).toContainText(/(vs|Same as) Oct 26$/);
    // gray while the day is open: it can still change
    await expect(p.locator('[data-activity] [data-metric=calls] .rtrend')).not.toHaveClass(/up|down/);
    await expect(p.locator('[data-activity] [data-metric=calls] .rtrend')).toHaveAttribute('data-trend', String(team.calls - prev));
    // the rep with the most calls is first
    const best = ['may', 'dan', 'pri'].sort((x, y) => per(y).calls - per(x).calls)[0];
    expect(await p.locator('[data-chart=calls-by-rep] [data-rep]').first().getAttribute('data-rep')).toBe(best);
    // the previous day
    await p.click('[data-act=repnav][data-v="-1"]');
    await expect(p.locator('[data-report-period]')).toHaveText('Sun, Nov 1');
    // the last 7 days: the tiles are the sum of the days, against the 7 days before
    const period = p.locator('[data-report-period]'), calls7 = await withDb(db => db.collection('call_log').countDocuments({ at: { $gte: '2026-10-27', $lt: '2026-11-03' }, rep: { $in: ['may', 'dan', 'pri'] } }));
    await period.click(); await p.click('[data-period="7d"]');
    await expect(period).toHaveText('Oct 27 – Nov 2');
    await expect(p.locator('[data-report-vs]')).toHaveText('Compared with Oct 20 – Oct 26');
    await expect(p.locator('[data-activity] [data-metric=calls] b')).toHaveText(String(calls7));
    await expect(p.locator('[data-chart=team-trend]')).toContainText('Calls, period before');
    await expect(p.locator('[data-chart=team-trend] .vtable tr')).toHaveCount(8);
    // a past day, and then a range, in the calendar
    await period.click(); await expect(p.locator('[data-day="2026-11-03"]')).toBeDisabled();
    await p.getByLabel('Previous month').click(); await p.click('[data-day="2026-10-26"]'); await p.getByRole('button', { name: 'Apply' }).click();
    await expect(period).toHaveText('Mon, Oct 26');
    await expect(p.locator('[data-chart=results] [data-out=Undecided]')).toBeVisible();
    await period.click(); await p.click('[data-day="2026-10-05"]'); await p.click('[data-day="2026-10-09"]'); await p.getByRole('button', { name: 'Apply' }).click();
    await expect(period).toHaveText('Oct 5 – Oct 9');
    // the control keeps its width whatever the dates are
    const width = (await period.boundingBox())!.width;
    await period.click(); await p.click('[data-period=today]');
    expect((await period.boundingBox())!.width).toBe(width);
    await expect(p.locator('[data-report-day]')).toHaveText('Mon, Nov 2');
    await withDb(db => db.collection('call_log').deleteMany({ _id: { $in: [800001, 800002] } as never }));
  });
  test('the Outreach Manager (manager) and an administrator see Reports; a rep does not', async ({ browser }) => {
    for (const u of ['andrew', 'admin']) {
      const m = await page(browser, u, '/reports');
      await expect(m.locator('.op-h h1'), u).toHaveText('Reports');
      await expect(m.locator('[data-activity] [data-metric=calls] b'), u).toBeVisible();
      await expect(m.locator('.sb [data-act=pg_mgr][data-v=reports]'), u).toHaveCount(1);
    }
    const r = await page(browser, 'maya', '/reports');
    await expect(r).toHaveURL(/\/today$/);
  });
});

test.describe('5. Menu, Global Assignment Rules, and the removed pages', () => {
  test('the sidebar: Reports, Hand-offs, Campaign Management, Global Assignment Rules, Users; nothing removed is left', async ({ browser }) => {
    const a = await page(browser, 'admin', '/reports');
    const nav = (await a.locator('.sb button.nav').allTextContents()).map(t => t.trim());
    // Contact pool moved to Properties → Contacts (its filters) and monday sync to Hand-offs to sales
    expect(nav.filter(t => !/^Hand-offs/.test(t)).map(t => t.replace(/\d+$/, ''))).toEqual(['Reports', 'Campaign Management', 'Global Assignment Rules', 'Users']);
    for (const gone of ['The day by rep', 'How it works', 'Performance', 'Daily emails', 'Call outcomes', 'Contact pool', 'monday sync']) expect(nav, gone).not.toContain(gone);
    await a.locator('#appsel').click();
    await expect(a.locator('[role=menu] [role=menuitem]')).toHaveText([/^Rep Workspace/, /^Outreach Manager/, /^Properties/, /^Calling and AI/]);
  });
  test('Global Assignment Rules: the priorities of each rep, the other settings, then the rules that always apply; the waiting time of each result, without the old catalog screen', async ({ browser }) => {
    const a = await page(browser, 'admin', '/assignment-rules');
    await expect(a.locator('.op-h h1')).toHaveText('Global Assignment Rules');
    // the rules that always apply are folded until they are asked for
    await expect(a.locator('[data-area=elig]')).toBeHidden();
    await a.locator('[data-rules-part=fixed] > summary').click();
    for (const s of ['[data-act=cfgset][data-v="refresh|daily"]', '#cfg-maxAtt', '[data-area=priority]', '[data-area=global]', '[data-area=elig]', '[data-area=reps]', '[data-area=outcomes] [data-outcome="Left VM"]', '[data-area=mail]']) await expect(a.locator(s).first(), s).toBeVisible();
    // gone: the two fixed choices and the catalog, and the "Fixed in this version" title
    for (const s of ['#cfg-first', '#cfg-more', '[data-v^="endDay|"]', '[data-v^="reactivateReset|"]']) await expect(a.locator(s), s).toHaveCount(0);
    await expect(a.locator('#main')).not.toContainText('Fixed in this version');
    await expect(a.locator('#main')).not.toContainText('Call outcomes');
    await expect(a.locator('#main')).not.toContainText(/Manuel|pending with|n8n/);
    await expect(a.locator('[data-area=global]')).toContainText('goes back to the pool');
    await expect(a.locator('[data-area=elig]')).toContainText('keeps its attempts');
    await expect(a.locator('[data-area=priority]')).toContainText('Callbacks go first');
    // the criteria the priorities had are named nowhere
    await expect(a.locator('#main')).not.toContainText('Permit Status: Issued');
    // one block under the other, in this order
    const y = async (s: string) => (await a.locator(s).boundingBox())!.y, ys = [await y('[data-area=reps]'), await y('[data-area=attempts]'), await y('[data-area=outcomes]'), await y('[data-area=mail]'), await y('[data-rules-part=fixed]')];
    expect(ys).toEqual([...ys].sort((p, q) => p - q));
  });
  test('the removed pages: old links open Reports; Data and How it works are gone', async ({ browser }) => {
    const a = await page(browser, 'admin', '/mgr/perf');
    await expect(a.locator('.op-h h1')).toHaveText('Reports');
    // Contact pool and monday sync were folded into Contacts and Hand-offs to sales: their links land there
    await a.goto('/mgr/sync'); await a.waitForLoadState('networkidle'); await expect(a.locator('.op-h h1')).toHaveText('Hand-offs to sales');
    await a.goto('/mgr/pool'); await a.waitForLoadState('networkidle'); await expect(a.locator('.op-h h1')).toHaveText('Contacts');
    for (const p of ['/mgr/mail', '/mgr/live']) { await a.goto(p); await a.waitForLoadState('networkidle'); await expect(a.locator('.op-h h1'), p).toHaveText('Reports'); }
    // the addresses of before, in emails and in monday, lead to the new ones
    for (const { source, destination } of oldPaths().filter(x => !x.source.includes(':'))) { const r = await a.request.get(source, { maxRedirects: 0 }); expect([r.status(), r.headers().location], source).toEqual([307, destination]); }
    await a.goto('/prp/props/P-1003#ct=C-1'); await expect(a).toHaveURL(/\/properties\/P-1003(#ct=C-1)?$/); await expect(a.locator('.rh h1')).toHaveText('905 Arbolada Way');
    for (const p of ['/today', '/properties']) { await a.goto(p); await a.waitForLoadState('networkidle'); await expect(a.locator('.sb'), p).not.toContainText('How it works'); }
    expect((await a.goto('/data'))!.status()).toBe(404);
  });
  test('a setting changed in its area is saved: max attempts', async ({ browser }) => {
    const a = await page(browser, 'admin', '/assignment-rules');
    await a.locator('#cfg-maxAtt').fill('7'); await a.locator('#cfg-maxAtt').blur();
    await expect(a.locator('#toast')).toContainText('Rule saved');
    await a.waitForTimeout(800);
    expect(await withDb(db => db.collection('rules').findOne({ _id: 'default' as never }))).toMatchObject({ maxAtt: 7 });
    await withDb(db => db.collection('rules').updateOne({ _id: 'default' as never }, { $set: { maxAtt: 6 } }));
  });
  test('the old Call outcomes link lands in Global Assignment Rules; the manager changes the rules there', async ({ browser }) => {
    const a = await page(browser, 'admin', '/mgr/outc');
    await expect(a.locator('.op-h h1')).toHaveText('Global Assignment Rules');
    const m = await page(browser, 'andrew', '/assignment-rules');
    await expect(m.locator('#cfg-maxAtt')).not.toHaveAttribute('readonly', '');
  });
  test('a rep has no settings: Outreach Manager stays closed', async ({ browser }) => {
    const r = await page(browser, 'maya', '/assignment-rules');
    await expect(r).toHaveURL(/\/today$/);
  });
});

test.describe('6. Roles: the Outreach Manager (manager) does everything in Outreach Manager; a rep gets 403', () => {
  const NOW = `${DAY}T11:00`;
  const onHold = () => withDb(async db => String((await db.collection('contacts').findOne({ n: 'Raymond Varga' }))!._id));
  test('API: manager and admin edit the catalog, reassign and reactivate; a rep is refused', async ({ playwright }) => {
    const [maya, andrew, admin] = [await api(playwright, 'maya'), await api(playwright, 'andrew'), await api(playwright, 'admin')];
    // the outcome catalog
    expect((await maya.post('/api/outcomes', { data: { action: 'update', name: 'Left VM', hint: 'x' } })).status()).toBe(403);
    for (const u of [andrew, admin]) expect((await u.post('/api/outcomes', { data: { action: 'update', name: 'Left VM', hint: 'Voicemail left' } })).status()).toBe(200);
    // campaigns and rules (POST /api/state)
    const camp = await withDb(db => db.collection('campaigns').findOne({ _id: 'C-PPSM' as never }));
    expect((await maya.post('/api/state', { data: { changes: { campaigns: { upsert: [{ ...camp, status: 'paused' }] } } } })).status()).toBe(403);
    expect((await andrew.post('/api/state', { data: { changes: { campaigns: { upsert: [{ ...camp, goal: 2 }] } } } })).status()).toBe(200);
    expect((await andrew.post('/api/state', { data: { changes: { campaigns: { upsert: [camp] } } } })).status()).toBe(200);
    // Reassign
    expect((await maya.post('/api/work', { data: { action: 'reassign', rep: 'may', to: 'dan', n: 1, now: NOW } })).status()).toBe(403);
    expect((await andrew.post('/api/work', { data: { action: 'reassign', rep: 'dan', to: 'pri', n: 1, now: NOW } })).status()).toBe(200);
    // reactivate an on-hold contact assigned to Priya
    const ct = await onHold();
    const refused = await maya.post('/api/work', { data: { action: 'reactivate', ct, now: NOW } });
    expect(refused.status()).toBe(403);
    expect((await refused.json()).error).toBe('Only the rep assigned to this contact or the Outreach Manager can reactivate it');
    expect((await andrew.post('/api/work', { data: { action: 'reactivate', ct, now: NOW } })).status()).toBe(200);
    expect((await withDb(db => db.collection('contacts').findOne({ _id: ct as never })))!.react).toBe(6);
  });
  test('screens: the manager has every Outreach Manager area, the catalog and the Reactivate button; a rep is sent back to their list', async ({ browser }) => {
    await withDb(async db => { const ct = await db.collection('contacts').findOne({ n: 'Raymond Varga' }); await db.collection('contacts').updateOne({ _id: ct!._id }, { $set: { react: null } }); });
    const m = await page(browser, 'andrew', '/mgr/live');
    const nav = (await m.locator('.sb button.nav').allTextContents()).map(t => t.trim());
    for (const n of ['Reports', 'Campaign Management', 'Global Assignment Rules']) expect(nav, n).toContain(n);
    await m.goto('/campaigns'); await m.waitForLoadState('networkidle');
    await expect(m.locator('[data-camp=C-PPSM] [data-act=camppause]')).toBeVisible();
    // Contacts, filtered to max attempts: the contact's modal has Reactivate
    await m.goto('/contacts'); await m.waitForLoadState('networkidle');
    await choose(m.locator('#ctfilter'), 'max');
    await m.locator('#srcts').fill('Raymond Varga');
    await m.locator('[data-cts] .row', { hasText: 'Raymond Varga' }).click();
    await expect(m.locator('.modal [data-act=reactivate]')).toBeVisible();
    for (const path of ['/mgr/live', '/campaigns', '/assignment-rules', '/reports']) {
      const r = await page(browser, 'maya', path);
      await expect(r, path).toHaveURL(/\/today$/);
    }
  });
});

test.describe('7. Layout', () => {
  test('Reports: only the dates in the header, and room between the count and the progress bar of each rep', async ({ browser }) => {
    const a = await page(browser, 'admin', '/reports');
    await expect(a.locator('.op-h button')).toHaveCount(3);
    const card = a.locator('.repc').first();
    const gap = (await card.locator('.bar').boundingBox())!.y - ((await card.locator('.repc-prog').boundingBox())!.y + (await card.locator('.repc-prog').boundingBox())!.height);
    expect(gap).toBeGreaterThanOrEqual(7);
  });
  test('a manager in a rep’s list: the top bar keeps their own account, and a notice says whose list it is', async ({ browser }) => {
    const a = await page(browser, 'andrew', '/reports');
    await expect(a.locator('[data-rep-card=may] .foot button')).toHaveText(['See list', 'Reassign']); // no "Open as"
    await switchApp(a, 'Rep Workspace');
    await expect(a).toHaveURL(/\/today$/); await expect(a.locator('[data-viewing]')).toHaveCount(1); // the change of page has ended
    await expect(a.locator('[data-viewing]')).toHaveText('Viewing Maya Torres’s list');
    await expect(a.locator('#usermenu .av')).toHaveText('AV');
    const m = await page(browser, 'maya', '/follow-ups');
    await expect(m.locator('[data-viewing]')).toHaveCount(0);
    await expect(m.locator('#usermenu .av')).toHaveText('MT');
  });
  test('the top bar shows whose account it is: name and role', async ({ browser }) => {
    for (const [u, name, role] of [['admin', 'Administrator', 'Administrator'], ['andrew', 'Andrew Vaitkevicius', 'Manager'], ['maya', 'Maya Torres', 'Sales rep']]) {
      const p = await page(browser, u, u === 'maya' ? '/follow-ups' : '/mgr/live');
      await expect(p.locator('#usermenu [data-me] b'), u).toHaveText(name);
      await expect(p.locator('#usermenu [data-me] small'), u).toHaveText(role);
      await expect(p.locator('#usermenu [data-me]'), u).toBeVisible();
    }
  });
});

test.describe('8. Trend chart labels', () => {
  test('on a day with no calls the end labels stay inside the chart and do not overlap', async ({ browser }) => {
    const p = await page(browser, 'admin', '/reports');
    // 40 days back: no calls in the seed that far, so the three lines end at 0
    for (let i = 0; i < 40; i++) await p.click('[data-act=repnav][data-v="-1"]');
    const box = (await p.locator('[data-chart=team-trend] svg[role=img]').boundingBox())!;
    const labels = await p.locator('[data-chart=team-trend] text.vend').evaluateAll(els => els.map(e => { const r = e.getBoundingClientRect(); return { top: r.top, bottom: r.bottom, text: e.textContent }; }));
    expect(labels.map(l => l.text)).toEqual(['0 calls', '0 connects', '0 leads']);
    for (const l of labels) { expect(l.top).toBeGreaterThanOrEqual(box.y - 1); expect(l.bottom).toBeLessThanOrEqual(box.y + box.height + 1); }
    const sorted = [...labels].sort((a, b) => a.top - b.top);
    for (let i = 1; i < sorted.length; i++) expect(sorted[i].top).toBeGreaterThanOrEqual(sorted[i - 1].bottom - 1);
  });
});

test.describe('9. Contacts filters, the contact modal and the one-screen property record', () => {
  test('Contacts: the Contact pool filters in one dropdown, with their counts', async ({ browser }) => {
    const a = await page(browser, 'admin', '/contacts');
    await a.click('#ctfilter');
    const opts = await a.locator('[role=listbox] [role=option] > span').allTextContents();
    const n = Number((await a.locator('[role=option][data-value=lead] small').textContent())!.replace(/,/g, ''));
    await a.keyboard.press('Escape');
    expect(opts).toEqual(['All contacts', 'Eligible, not reserved', 'Reserved today', 'Not due yet', 'On hold, no number', 'On hold, max attempts', 'Removed by the property', 'Closed', 'Do Not Call or suppressed', 'In AB sales pipeline', 'Handed to sales']);
    await choose(a.locator('#ctfilter'), 'lead');
    expect(n).toBeGreaterThan(0);
    await expect(a.locator('.toolbar')).toContainText(`${n} contacts`);
    for (const t of await a.locator('[data-cts] .row:not(.head) .pill:last-child').allTextContents()) expect(t).toMatch(/sales|lead/i);
  });
  test('a contact opens its modal; the edit is saved for the person (name, email, phones)', async ({ browser }) => {
    const a = await page(browser, 'admin', '/contacts');
    await a.locator('#srcts').fill('Karen Brandt');
    const row = a.locator('[data-cts] .row:not(.head)').first();
    const ct = await row.getAttribute('data-ct');
    await row.click();
    await expect(a).toHaveURL(/\/contacts$/); // stays on Contacts
    const m = a.locator('.modal');
    await expect(m.locator(`[data-ctedit="${ct}"]`)).toBeVisible();
    await m.locator('#ctln').fill('Brandt-Hill');
    await m.locator('#ctemail').fill('karen.edit@example.com');
    await m.locator('[data-act=ctphadd]').click();
    await m.locator('[data-ctphones] input').last().fill('310 555 7788');
    await m.locator('[data-act=ctsave]').click();
    await expect(a.locator('#toast')).toContainText('Karen Brandt-Hill saved');
    await expect(m).toHaveCount(0);
    await expect.poll(() => withDb(db => db.collection('contacts').findOne({ _id: ct as never }))).toMatchObject({ n: 'Karen Brandt-Hill', lastName: 'Brandt-Hill', email: 'karen.edit@example.com' });
    await expect.poll(() => withDb(db => db.collection('phone_numbers').find({ ct }).sort({ idx: 1 }).toArray()).then(r => r.map(x => x.n))).toContain('(310) 555-7788');
    // An invalid phone is refused and nothing is saved
    await a.locator('[data-cts] .row:not(.head)').first().click();
    await m.locator('[data-act=ctphadd]').click();
    await m.locator('[data-ctphones] input').last().fill('555');
    await m.locator('[data-act=ctsave]').click();
    await expect(a.locator('#toast')).toContainText('555 is not a valid phone number');
    await expect(m).toHaveCount(1);
  });
  test('a rep cannot edit: the modal is read only', async ({ browser }) => {
    const r = await page(browser, 'maya', '/contacts');
    if (!await r.locator('[data-cts]').count()) return; // a rep may not open Properties at all
    await r.locator('[data-cts] .row:not(.head)').first().click();
    await expect(r.locator('.modal [data-act=ctsave]')).toHaveCount(0);
  });
  test('the property record is one screen: data first, then contacts and call history side by side; no tabs, no monday', async ({ browser }) => {
    const a = await page(browser, 'admin', '/properties/P-1003');
    await expect(a.locator('.rh h1')).toHaveText('905 Arbolada Way');
    await expect(a.locator('.jtabs')).toHaveCount(0);
    const info = (await a.locator('[data-prp-sec=info]').boundingBox())!, cts = (await a.locator('[data-prp-sec=cts]').boundingBox())!, hist = (await a.locator('[data-prp-sec=hist]').boundingBox())!;
    expect(cts.y).toBeGreaterThan(info.y + info.height - 1);
    expect(Math.abs(cts.y - hist.y)).toBeLessThan(2);
    expect(hist.x).toBeGreaterThan(cts.x + cts.width - 1);
    await expect(a.locator('[data-prp-sec=cts] .card')).toHaveCount(3);
    await expect(a.locator('#main')).not.toContainText('Fire Rebuild Properties');
    // The edit button of a contact card opens the same modal
    await a.locator('[data-prp-sec=cts] .card').first().locator('[data-act=openct]').click();
    await expect(a.locator('.modal [data-ctedit]')).toBeVisible();
  });
});
