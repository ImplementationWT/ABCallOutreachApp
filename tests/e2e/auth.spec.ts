/* Login, protected pages and API, change password, log out, lockout. */
import { expect, test, type Page } from '@playwright/test';
import { resetAdmin } from './db';
import { fixClock } from './targets';

test.use({ storageState: { cookies: [], origins: [] } });
test.afterAll(async () => { await resetAdmin(); });

async function signIn(page: Page, user: string, pw: string) {
  await page.locator('#username').fill(user);
  await page.locator('#password').fill(pw);
  await page.locator('form button', { hasText: 'Sign in' }).click();
}

test('pages and the API need a session; admin / adminmaster123 signs in', async ({ page, request }) => {
  await fixClock(page);
  expect((await request.get('/api/state')).status()).toBe(401);
  await page.goto('/assignment-rules');
  await expect(page).toHaveURL(/\/login\?next=%2Fassignment-rules$/);
  await signIn(page, 'admin', 'wrong-password');
  await expect(page.locator('.login [role=alert]')).toHaveText('User or password is not correct');
  await signIn(page, 'admin', 'adminmaster123');
  await expect(page).toHaveURL(/\/assignment-rules$/);
  await expect(page.locator('.op-h h1')).toHaveText('Global Assignment Rules'); // the old Assignment rules route
});

test('change the password, log out and sign in with the new one', async ({ page }) => {
  await fixClock(page);
  await page.goto('/login');
  await signIn(page, 'admin', 'adminmaster123');
  await expect(page).toHaveURL(/\/reports$/);
  await expect(page.locator('.op-h h1')).toHaveText('Reports');
  // the menu has no password option: the same service as the first sign-in with a temporary password
  const change = (current: string, next: string) => page.request.post('/api/auth/password', { data: { current, next } });
  expect(await (await change('nope-nope', 'n3w-password!')).json()).toEqual({ error: 'The current password is not correct' });
  expect((await change('adminmaster123', 'n3w-password!')).status()).toBe(200);
  await page.locator('#usermenu').click();
  await page.locator('[role=menu] [data-menu="logout"]').click();
  await expect(page).toHaveURL(/\/login$/);
  await page.goto('/today');
  await expect(page).toHaveURL(/\/login/);
  await signIn(page, 'admin', 'adminmaster123');
  await expect(page.locator('.login [role=alert]')).toHaveText('User or password is not correct');
  await signIn(page, 'admin', 'n3w-password!');
  await expect(page).toHaveURL(/\/today$/);
});

test('five wrong passwords lock the user for a while', async ({ page }) => {
  await resetAdmin();
  await page.goto('/login');
  for (let i = 0; i < 5; i++) { await signIn(page, 'admin', 'wrong-' + i); await page.waitForTimeout(150); }
  await expect(page.locator('.login [role=alert]')).toHaveText('Too many attempts. Try again in a few minutes');
  await signIn(page, 'admin', 'adminmaster123');
  await expect(page.locator('.login [role=alert]')).toHaveText('Too many attempts. Try again in a few minutes');
});
