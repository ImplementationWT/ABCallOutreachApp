/* The full demo walk, run on the artifact and on the app with the same clicks.
 * Every toast and key text is collected and both transcripts must match. */
import { expect, test, type Page } from '@playwright/test';
import { TOASTS, noPager, sprint18, btn, idle, openApp, openArtifact, settle, toastText , openAsAndrew, openAsMaya, switchApp, userMenu } from './targets';
import { STORAGE, reseed } from './db';

async function walk(page: Page, who: string) {
  const log: string[] = [];
  const note = async (label: string, v: Promise<string | null> | string | null) => { log.push(`${label}: ${(await v)?.replace(/\s+/g, ' ').trim()}`); console.log(who, log[log.length - 1].slice(0, 140)); };

  // Rep: Maya
  await openAsMaya(page);
  await note('rep header', page.locator('.op-h h1').textContent());
  await btn(page, 'Start Workday').click(); await idle(page);
  await note('start', toastText(page));
  await note('selected', page.locator('.wdet .dh h2').textContent());
  await note('queue head', page.locator('.qhead b').textContent());
  await page.locator('.ob', { hasText: 'Left VM' }).first().click(); await idle(page);
  await note('effects', page.locator('.effect').first().textContent());
  await btn(page, 'Save and next').click(); await idle(page);
  await note('save', toastText(page));
  await note('next selected', page.locator('.wdet .dh h2').textContent());
  await page.locator('.ob', { hasText: 'Interested' }).filter({ hasNotText: 'Not' }).first().click(); await idle(page);
  await btn(page, 'Save and next').click(); await idle(page);
  await note('lead', toastText(page));
  await btn(page, 'Request more', '.op-h').click(); await idle(page);
  await note('request more', toastText(page));
  await btn(page, 'My follow-ups', '.sb').click(); await idle(page);
  await note('follow-ups', page.locator('.op').textContent());
  await btn(page, 'My calls today', '.sb').click(); await idle(page);
  await note('calls today', page.locator('.op').textContent());
  await btn(page, 'My Outbound Dashboard', '.sb').click(); await idle(page);
  await btn(page, 'End workday', '.op-h').click(); await idle(page);
  await note('end day', toastText(page));
  await note('ended', page.locator('.startw').textContent());

  // Manager: Andrew
  await openAsAndrew(page);
  await note('live', page.locator('.op').textContent());
  await page.locator('button[data-act="reassign"]:not([disabled])').first().click(); await idle(page);
  await note('reassign modal', page.locator('.modal').textContent());
  await page.locator('.modal .mf .btn.pri').click(); await idle(page);
  await note('reassign', toastText(page));
  await btn(page, page.url().startsWith('file:') ? 'Campaigns' : 'Campaign Management', '.sb').click(); await idle(page);
  await btn(page, 'New campaign').click(); await idle(page);
  await note('new campaign modal', page.locator('.modal').textContent());
  await btn(page, 'Create campaign').click(); await idle(page);
  await note('campaign', toastText(page));
  // The app's Assignment rules is now Global Assignment Rules (same rules, same toasts)
  const art = page.url().startsWith('file:');
  await btn(page, art ? 'Assignment rules' : 'Global Assignment Rules', '.sb').click(); await idle(page);
  // Weekly is not available yet in the app ("Coming soon"): Daily saves the same rule
  if (!art) { await expect(page.locator('.seg', { hasText: 'Weekly' })).toBeDisabled(); await expect(page.locator('.seg', { hasText: 'Weekly' })).toHaveAttribute('title', 'Coming soon'); }
  await btn(page, art ? 'Weekly' : 'Daily').click(); await idle(page);
  await note('rule', toastText(page));
  await page.locator('#cfg-maxAtt').fill('5');
  await page.locator('#cfg-maxAtt').blur();
  await note('max attempts', toastText(page));
  // Contact pool was removed from the Outreach Manager: its filters are in Properties → Contacts
  if (art) { await btn(page, 'Contact pool', '.sb').click(); await idle(page); await note('pool', page.locator('.stats').textContent()); }
  else await note('pool', 'removed');
  await btn(page, 'Hand-offs to sales', '.sb').click(); await idle(page);
  await note('leads', page.locator('.rows').textContent());
  // monday sync was removed from the app
  if (art) { await btn(page, 'monday sync', '.sb').click(); await idle(page); await note('sync', page.locator('.synclog').textContent()); }
  else await note('sync', 'removed');

  // Property record
  await switchApp(page, 'Properties');
  await page.locator('.row', { hasText: '905 Arbolada Way' }).first().click(); await idle(page);
  await settle(page);
  await note('record', page.locator('.op').textContent());
  // The app's record is one screen (no tabs): the call history is next to the contacts
  if (art) { await btn(page, 'Call history').click(); await idle(page); await note('history', page.locator('.op .card').textContent()); }
  else await note('history', page.locator('[data-prp-sec=hist] .card').textContent());

  // Walkthrough, start to end
  await userMenu(page, 'tour');
  for (let i = 0; i < 8; i++) {
    await note(`tour ${i + 1}`, page.locator('.tourp').textContent());
    // The last step went to Calling and AI, which is locked in the app
    if (i < 7) await note(`tour ${i + 1} screen`, page.locator('.op h1, .op h2, .login h1').first().textContent());
    if (i < 7) await btn(page, /^Next/, '.tourp').click(); await idle(page);
  }
  await btn(page, 'Finish', '.tourp').click(); await idle(page);
  await note('tour closed', String(await page.locator('.tourp').count()));
  return log;
}

test('artifact and app walk the same', async ({ browser }) => {
  const pa = await browser.newPage({ storageState: STORAGE });
  await pa.addInitScript(TOASTS);
  await openArtifact(pa);
  const a = await walk(pa, 'artifact');
  await reseed();
  const pb = await browser.newPage({ storageState: STORAGE });
  await pb.addInitScript(TOASTS);
  await openApp(pb, '/');
  const b = await walk(pb, 'app');
  // Whitespace is left out: the artifact's template strings put line breaks between tags, JSX does not
  // (the screenshot comparison covers how it looks).
  // Times too: the artifact's clock moved a minute per action, the app's is fixed (real time, frozen by the test).
  // And the app's table pager, which the artifact does not have.
  const bare = (s?: string) => noPager(s?.replace(/\s+/g, '').replace(/\d{1,2}:\d{2}(AM|PM)/g, 'T') ?? '');
  expect(b.length).toBe(a.length);
  // Sprint 18 (agreed): My follow-ups has a new subtitle and splits Overdue, Today and Upcoming, so
  // that step is checked on its own: the same contacts, in the new groups.
  // Andrew's round 1 (feat/campaign-filtering): campaigns are permanent, so The day by rep lists the
  // active campaigns (not today's), and a new campaign has no date: checked on their own.
  const OWN: Record<string, (app: string, art: string) => void> = {
    'follow-ups:': (app, art) => {
      expect(app).toContain(bare('The contacts that come back to you, and when.'));
      for (const name of ['SandraLiu']) { expect(art).toContain(name); expect(app).toContain(name); }
    },
    // The day by rep is inside Reports now: today's lists, then the results
    'live:': app => {
      for (const t of ['Reports', 'Today’s lists', 'Reserved today', 'Maya Torres', 'Daniel Brooks', 'Priya Shah', 'Open as Maya', 'Results', 'Calls by rep, by result']) expect(app, t).toContain(bare(t));
      expect(app).not.toContain(bare('Hand-offs to sales today'));
    },
    'tour 1 screen:': (app, art) => { expect(art).toBe(bare('tour 1 screen: The day by rep')); expect(app).toBe(bare('tour 1 screen: Reports')); },
    'new campaign modal:': app => expect(app).toContain(bare('It is active from now until someone pauses or ends it')),
    'campaign:': app => expect(app).toBe(bare('campaign: Campaign created: Pacific Palisades is active. The next allocation uses it')),
    // the walkthrough's rules step opens the old Assignment rules route: Global Assignment Rules
    'tour 7 screen:': (app, art) => { expect(art).toBe(bare('tour 7 screen: Assignment rules')); expect(app).toBe(bare('tour 7 screen: Global Assignment Rules')); },
    // Performance, Daily emails and monday sync were removed: the rules step points to Reports
    'tour 7:': app => { expect(app).toContain(bare('Global Assignment Rules: allocation size')); expect(app).toContain(bare('Reports: Calls Made, Connects and New Leads')); expect(app).not.toContain(bare('Daily emails')); },
    'sync:': app => expect(app).toBe(bare('sync: removed')),
    'pool:': app => expect(app).toBe(bare('pool: removed')),
    // One screen: property data, then the contacts and the call history side by side; no monday tab
    'record:': (app, art) => {
      for (const t of ['905 Arbolada Way', 'Property data', 'Contacts', 'Call history', 'Michael Brandt', 'Karen Brandt', 'Tom Brandt']) { expect(app, t).toContain(bare(t)); }
      expect(art).toContain(bare('905 Arbolada Way'));
      expect(app).not.toContain(bare('Fire Rebuild Properties'));
    },
    // feat/lead-handoff: each outbound lead shows where it is in monday instead of "In AB Leads (monday)"
    // and, with monday sync folded in, a monday column: the same leads, in the same order
    'leads:': (app, art) => { expect(app).toContain('monday'); expect(app.match(/L-\d+/g)).toEqual(art.match(/L-\d+/g)); },
  };
  for (let i = 0; i < a.length; i++) {
    const own = Object.keys(OWN).find(k => a[i].startsWith(k));
    if (own) { OWN[own](bare(b[i]), bare(a[i])); continue; }
    expect(bare(b[i]), `step ${i}: ${a[i].slice(0, 40)}`).toBe(sprint18(bare(a[i])));
  }
});
