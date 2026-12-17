import type { Locator, Page } from '@playwright/test';
import { pathToFileURL } from 'node:url';
import { join } from 'node:path';

export const ARTIFACT = pathToFileURL(join(__dirname, '..', '..', 'artifact', 'app.html')).href;

/** Opens the artifact at a #vista=...&pagina=... state (the artifact's own BOOT reads it). */
export async function openArtifact(page: Page, hash = '') {
  await page.goto(ARTIFACT + (hash ? '#' + hash : ''));
  await settle(page);
}
/** The artifact's demo day, so the app (which uses the real date) shows the same screens. */
export const fixClock = (page: Page) => page.clock.setFixedTime(new Date(2026, 10, 2, 8, 20));
export async function openApp(page: Page, path: string) {
  await fixClock(page);
  await page.goto(path);
  await settle(page);
}
export async function settle(page: Page) {
  await page.waitForLoadState('networkidle').catch(() => {});
  await page.evaluate(() => document.fonts.ready);
  await page.waitForTimeout(400);
}

/** Every toast shown, in order (both write the toast's content anew on each call). */
/** The app's table pager ("1–20 of 96 Rows per page 20 30 50 Page 1 of 5", whitespace already removed):
 * the artifact has none, so it is left out when texts are compared. */
/** Sprint 18 (agreed rules), applied to the artifact's text: Reassign moves the pending follow-ups to
 * the new rep ("Own follow-ups stay with their rep." reads differently), and at the max attempts a
 * contact goes on hold (the pool's "Max attempts" is "On hold, max attempts"). */
/* And nothing comes back with a fixed priority ("Comes back to you (P1)"): each rep has their own. */
const CRIT = '(?:FollowUp|PermitIssued|Undecided|LeftVM|NotContacted)';
const priorities = (s: string) => s.replace('Andrewcanreopentheproperty', 'Amanagercanreopentheproperty').replace('Theperformanceemailgoesouttomanagementtonight.', '').replace(/(Comesbacktoyou)\(P\d\)/g, '$1')
  // a contact's card: the tag and "P2: Permit Issued". The seeded lists have no priority ("–"); a callback has an icon
  .replace(new RegExp(`P\\dP\\d:${CRIT}(Your)`, 'g'), '$1').replace(new RegExp(`P\\dP\\d:${CRIT}`, 'g'), '–')
  // a row of the manager's list
  .replace(new RegExp(`P\\d((?:(?!P\\d).)*?)(${CRIT})(Own|Anyrep)`, 'g'), (_, who, crit, own) => own === 'Own' ? who + crit + own : `–${who}Nopriority${own}`)
  .replace('P1inAndrew’srules:CallOutcomeFollowUpgoesbacktotheoriginalrep.', 'Andrew’srules:CallOutcomeFollowUpgoesbacktotheoriginalrep,beforeanythingelse.')
  .replace('eligibilityrules,P1toP5and', 'eligibilityrules,theprioritiesofeachrepand');
export const sprint18 = (s: string) => priorities(s).replace(/Ownfollow-upsstaywiththeirrep\./g, 'Theirpendingfollow-upsgotothenewrep.').replace(/Maxattempts(\d)/g, 'Onhold,maxattempts$1');
export const noPager = (s: string) => s.replace(/[\d,]+–[\d,]+of[\d,]+Rowsperpage203050Page\d+of\d+/g, '');
export const TOASTS = `window.__toasts = []; new MutationObserver(ms => { for (const m of ms) { const t = (m.target).closest && (m.target).closest('#toast'); if (t && m.type === 'childList' && t.textContent) { window.__toasts.push(t.textContent.trim()); return; } } }).observe(document, { subtree: true, childList: true });`;
const seen = new WeakMap<Page, number>();
export async function toastText(page: Page) {
  const i = seen.get(page) || 0;
  await page.waitForFunction(n => (window as unknown as { __toasts: string[] }).__toasts.length > n, i, { timeout: 5000 });
  seen.set(page, i + 1);
  return page.evaluate(n => (window as unknown as { __toasts: string[] }).__toasts[n], i);
}
/** Lets a route change land (the app navigates after the click; the artifact re-renders in place). */
export const idle = (page: Page) => page.waitForTimeout(150);
/** First button with that text (the sidebar's app selector #appsel is skipped: it shows the current app's name). */
export const btn = (page: Page, text: string | RegExp, scope = 'body') => page.locator(scope).locator('button:not(#appsel)', { hasText: text }).first();


/** Picks an option of the app's dropdown (components/ui/select.tsx) by its value. */
export async function choose(sel: Locator, value: string) {
  await sel.click();
  await sel.page().locator(`[role=listbox] [role=option][data-value="${value}"]`).click();
}

const isArtifact = (page: Page) => page.url().startsWith('file:');
/** Maya's list: the artifact picks her in its user picker; the app (signed in as admin) uses
 * the app selector: for someone who is not a rep, Rep Workspace shows the first rep, Maya. */
export async function openAsMaya(page: Page) {
  if (isArtifact(page)) { await btn(page, 'Maya Torres').click(); await idle(page); return; }
  await switchApp(page, 'Rep Workspace');
}
/** Andrew's view: the artifact goes back to its picker and picks him; the app opens Outreach Manager. */
export async function openAsAndrew(page: Page) {
  if (isArtifact(page)) { await page.locator('.me.click').click(); await idle(page); await btn(page, 'Andrew Vaitkevicius').click(); await idle(page); return; }
  await switchApp(page, 'Outreach Manager');
  await btn(page, 'Reports', '.sb').click(); await idle(page);
}

/** Opens an app: the artifact's tabs in the top bar, the app's selector at the top of the sidebar. */
export async function switchApp(page: Page, name: string) {
  if (isArtifact(page)) { await btn(page, name, '#appsw').click(); await idle(page); return; }
  await page.locator('#appsel').click();
  await page.locator('[role=menu] [role=menuitem]', { hasText: name }).click(); await idle(page);
}

/** Dark mode: the artifact's top bar button, the app's user menu. The walkthrough is only in the artifact. */
export async function userMenu(page: Page, item: 'tour' | 'theme') {
  if (isArtifact(page)) {
    if (item === 'tour') await btn(page, 'Walkthrough', '#tools').click();
    if (item === 'theme') await page.locator('button[data-act="theme"]').click();
    await idle(page); return;
  }
  await page.locator('#usermenu').click();
  await page.locator(`[role=menu] [data-menu="${item}"]`).click(); await idle(page);
  if (item === 'theme') { await page.keyboard.press('Escape'); await idle(page); }
}
