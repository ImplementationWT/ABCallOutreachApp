/* A second walk over the actions the first one does not touch, again on both targets. */
import { expect, test, type Page } from '@playwright/test';
import { TOASTS, noPager, sprint18, btn, idle, openApp, openArtifact, toastText , openAsAndrew, openAsMaya, switchApp, userMenu } from './targets';
import { STORAGE, reseed } from './db';

test.beforeEach(async () => { await reseed(); });

async function walk(page: Page) {
  const log: string[] = [];
  const note = async (label: string, v: Promise<string | null> | string | null) => { log.push(`${label}: ${noPager((await v)?.replace(/\s+/g, '').replace(/\d{1,2}:\d{2}(AM|PM)/g, 'T') ?? '')}`); };
  const text = (sel: string) => page.locator(sel).first().textContent();

  // Rep: dial, follow up with the calendar, script
  await openAsMaya(page);
  await btn(page, 'Start Workday').click(); await idle(page);
  await note('start', toastText(page));
  // the artifact's Call is a button; the app's is a call link through the dialer (tel: with the normalized number)
  await page.locator('.ph-r button, .ph-r a[data-call]', { hasText: 'Call' }).first().click(); await idle(page);
  await note('on call', text('.oncall'));
  await page.locator('.ob', { hasText: 'Follow Up' }).first().click(); await idle(page);
  await note('save disabled', String(await btn(page, 'Save and next').isDisabled()));
  await page.locator('.dcard .pk-b').first().click(); await idle(page);
  await note('calendar', text('.pop.cal .ch'));
  await page.locator('.pop.cal button[data-act="calnav"]').last().click(); await idle(page);
  await note('calendar next', text('.pop.cal .ch'));
  await btn(page, 'Next week', '.pop').click(); await idle(page);
  // Sprint 18: in the app a follow-up also needs its time (the artifact only had the date)
  const time = page.locator('input[type=time]');
  if (await time.count()) { await time.first().fill('10:00'); await idle(page); }
  await note('effects', text('.effect'));
  await page.locator('textarea.fld').first().fill('Call after lunch');
  await btn(page, 'Save and next').click(); await idle(page);
  await note('save', toastText(page));
  await btn(page, 'Show', '.wdet').click(); await idle(page);
  await note('script', text('.script'));
  await page.locator('.qi').nth(3).click(); await idle(page);
  await note('picked', text('.wdet .dh'));

  // Follow-ups -> property record and its tabs
  await btn(page, 'My follow-ups', '.sb').click(); await idle(page);
  await page.locator('.row').first().click(); await idle(page);
  await note('record', text('.rh'));
  // The app's record is one screen: no monday tab, and the property data is shown first
  const art = page.url().startsWith('file:');
  if (art) { await btn(page, 'monday', '.jtabs').click(); await idle(page); await note('monday tab', text('.op .card')); await btn(page, 'Property data', '.jtabs').click(); await idle(page); }
  else await note('monday tab', 'removed');
  await note('data tab', text('.op .grid4'));
  // "Mark construction started" was removed from the app's record. Not clicked in the artifact either:
  // it takes the property's contacts out, which would change every later step
  await note('started', 'removed');

  // Contacts search and highlight, status filter, reopen
  await btn(page, 'Contacts', '.sb').click(); await idle(page);
  await page.locator('#srcts').fill('Brandt'); await idle(page);
  // the app's toolbar also has the filter dropdown (its options are text): only the count is compared
  await note('contacts found', art ? text('.toolbar') : page.locator('.toolbar > .sm.muted').last().textContent());
  await page.locator('.row:not(.head)').first().click(); await idle(page);
  // In the app a contact opens its own modal (to edit it) instead of the property
  if (art) await note('contact record', text('.rh h1'));
  else { await note('contact record', 'removed'); await page.keyboard.press('Escape'); await idle(page); }
  await btn(page, 'Properties', '.sb').click(); await idle(page);
  await page.locator('.stat', { hasText: 'Not Interested' }).click(); await idle(page);
  await note('filtered', text('.toolbar'));
  await page.locator('.row:not(.head)').first().click(); await idle(page);
  await note('no banner', text('.nextstep'));
  await btn(page, 'Reopen for outreach').click(); await idle(page);
  await note('reopen', toastText(page));

  // Data modes (the Data app was removed from the app: its steps are not compared)
  if (art) {
    await switchApp(page, 'Data');
    for (const m of ['Tables', 'Access by app', 'Where it runs']) { await btn(page, m, '.toolbar').click(); await idle(page); await note(m, text('.dbw')); }
    await btn(page, 'Process A to Z', '.toolbar').click(); await idle(page);
    await page.locator('.azr').first().click(); await idle(page);
    await note('az go', text('.op h1'));
  } else for (const m of ['Tables', 'Access by app', 'Where it runs', 'az go']) await note(m, 'removed');

  // Manager: list modal, open as, pool search
  await openAsAndrew(page);
  await btn(page, 'See list').click(); await idle(page);
  await note('list modal', text('.modal'));
  await page.keyboard.press('Escape'); await idle(page);
  await note('modal closed', String(await page.locator('.modal').count()));
  if (art) {
    await btn(page, 'Contact pool', '.sb').click(); await idle(page);
    await page.locator('.stat', { hasText: 'All contacts' }).click(); await idle(page);
    await page.locator('#srpool').fill('Marsh'); await idle(page);
    await note('pool search', text('.rows'));
  } else await note('pool search', 'removed');
  await btn(page, art ? 'The day by rep' : 'Reports', '.sb').click(); await idle(page);
  await btn(page, 'Open as Daniel').click(); await idle(page);
  await note('as daniel', text('.qhead'));
  await note('as daniel detail', text('.wdet .dh'));

  // Walkthrough list and "if there is time", collapse; theme
  await userMenu(page, 'tour');
  await page.locator('.tourp button[data-act="tourlist"]').click(); await idle(page);
  await note('tour list', text('.tourp .tb'));
  await page.locator('.tourp button[data-act="tourgo"]').nth(1).click(); await idle(page);
  await note('tour reassign', text('.modal .mh'));
  await note('tour collapsed', String(await page.locator('.tourp.col').count()));
  await page.keyboard.press('Escape'); await idle(page);
  await page.locator('.tourp button[data-act="tour"]').first().click(); await idle(page);
  await userMenu(page, 'theme');
  await note('theme', page.evaluate(() => document.documentElement.dataset.theme || ''));
  return log;
}

test('artifact and app agree on the remaining actions', async ({ browser }) => {
  const pa = await browser.newPage({ storageState: STORAGE }); await pa.addInitScript(TOASTS);
  await openArtifact(pa);
  const a = await walk(pa);
  const pb = await browser.newPage({ storageState: STORAGE }); await pb.addInitScript(TOASTS);
  await openApp(pb, '/');
  const b = await walk(pb);
  expect(b.length).toBe(a.length);
  // Sprint 18: the follow-up shows its time in the app ("on <day> at 10:00 AM")
  const same = (s: string) => s.startsWith('effects:') ? s.replace(/atT/g, '') : s;
  // Permanent campaigns (Andrew's round 1): the data model's Campaigns table has no date now
  const camp = (s: string) => s.replace('Campaigns1row=campaignofaday.5rowsinthedemo.DateDateAudiencesDropdown', 'Campaigns1row=campaign(activeuntilpausedorended).5rowsinthedemo.NameTextStatusActive,Paused,EndedAudiencesDropdown').replace('+Newcampaignfortomorrow', '+Newcampaign').replace('+Dailyemails:therep’smorningcampaign', '').replace('+mondaysync:whatwaspushedtoday', '').replace('+Data:theprocessfromAtoZandwhereitruns', '').replace('+Contactpool:whyeach', '+Contacts:whyeach').replace(/^(record:.*)Markconstructionstarted$/, '$1');
  for (let i = 0; i < a.length; i++) { if (b[i].endsWith(': removed')) continue; expect(same(b[i]), `step ${i}`).toBe(camp(sprint18(a[i]))); }
});

test('app: old #vista links, back button and the rename', async ({ page }) => {
  await openApp(page, '/#vista=mgr&pagina=rules');
  await expect(page).toHaveURL(/\/mgr\/rules$/);
  await expect(page.locator('.op-h h1')).toHaveText('Global Assignment Rules');
  await page.locator('.sb button', { hasText: 'Reports' }).click();
  await expect(page).toHaveURL(/\/mgr\/reports$/);
  await page.goBack();
  await expect(page).toHaveURL(/\/mgr\/rules$/);
  await expect(page.locator('.op-h h1')).toHaveText('Global Assignment Rules');
  await expect(page.locator('.op-h h1')).toHaveCount(1);
  await page.locator('#emp').dblclick();
  await page.keyboard.type('Acme Rebuild');
  await page.keyboard.press('Enter');
  await expect(page.locator('#emp')).toHaveText('Acme Rebuild');
  await expect(page).toHaveTitle('Acme Rebuild, call center demo v1');
  await page.reload();
  await expect(page.locator('#emp')).toHaveText('Acme Rebuild');
  await openApp(page, '/prp/props/P-1003');
  await expect(page.locator('.rh h1')).toHaveText('905 Arbolada Way');
});

async function drag(page: Page) {
  await userMenu(page, 'tour');
  const box = async () => { const b = (await page.locator('.tourp').boundingBox())!; return [Math.round(b.x), Math.round(b.y)]; };
  const h = (await page.locator('.tourp .th').boundingBox())!;
  const before = await box();
  await page.mouse.move(h.x + 60, h.y + h.height / 2);
  await page.mouse.down();
  await page.mouse.move(h.x - 340, h.y - 300, { steps: 8 });
  await page.mouse.up();
  const after = await box();
  await page.locator('.tourp button', { hasText: /^Next/ }).click(); await idle(page);
  return [before, after, await box()];
}
test('the walkthrough panel drags the same', async ({ browser }) => {
  const pa = await browser.newPage({ storageState: STORAGE }); await openArtifact(pa);
  const pb = await browser.newPage({ storageState: STORAGE }); await openApp(pb, '/');
  const a = await drag(pa), b = await drag(pb);
  expect(b).toEqual(a);
  expect(b[1][0]).toBeLessThan(b[0][0]);
});

test('app: no "To validate" labels on the rules', async ({ page }) => {
  await openApp(page, '/mgr/rules');
  await expect(page.locator('.op-h h1')).toHaveText('Global Assignment Rules');
  await expect(page.locator('.op')).not.toContainText('To validate');
});

test('app: Calling and AI is locked for everyone', async ({ page }) => {
  await openApp(page, '/p2/call');
  await expect(page).toHaveURL(/\/mgr\/reports$/);
  await page.locator('#appsel').click();
  await expect(page.locator('[data-app="p2"]')).toHaveAttribute('aria-disabled', 'true');
  await page.locator('[data-app="p2"]').click({ force: true });
  await expect(page).toHaveURL(/\/mgr\/reports$/);
});
