/* Properties > Data loads: check a file, download the skipped and the loaded rows, confirm, and see it in the database. */
import { expect, test } from '@playwright/test';
import ExcelJS from 'exceljs';
import { readFileSync } from 'node:fs';
import { COLUMNS, EXAMPLE, ZONE_NAMES, toCsv } from '../../lib/import/columns';
import { reseed, withDb } from './db';
import { fixClock } from './targets';

test.beforeAll(async () => { await reseed(); await withDb(db => db.collection('data_loads').deleteMany({})); });
test.afterAll(async () => { await withDb(async db => { await db.collection('data_loads').deleteMany({}); // The loaded properties go with their contacts and phones: a contact without its property breaks the app
  const cts = (await db.collection('contacts').find({ props: { $in: (await db.collection('properties').find({ _id: /^P-9000/ as never }).toArray()).map(p => p._id) } }, { projection: { _id: 1 } }).toArray()).map(c => c._id);
  await db.collection('phone_numbers').deleteMany({ ct: { $in: cts } }); await db.collection('contacts').deleteMany({ _id: { $in: cts } });
  await db.collection('properties').deleteMany({ _id: /^P-9000/ as never }); }); });

const row = (o: Partial<Record<(typeof COLUMNS)[number], string>>) => COLUMNS.map(c => ({ ...EXAMPLE, ...o })[c]);
const csv = toCsv([[...COLUMNS],
  row({ id: '900001', address: '1 LOAD TEST ST', owner_name: 'LOAD TEST ONE', mail_address: '1 LOAD TEST ST', primary_phone: '(310) 555-0191' }),
  row({ id: '900002', address: '2 LOAD TEST ST', audience: ZONE_NAMES[1], owner_name: 'LOAD TEST TWO', mail_address: '2 LOAD TEST ST', primary_phone: '3105550192', sq_ft: 'big' }),
  row({ id: '900001', address: 'DUPLICATED ID' }),
  row({ id: '900003', audience: 'Altadena - Fire Rebuild' }),
]);

test('a CSV is checked, exported in both ways, confirmed and written to MongoDB only', async ({ page }) => {
  await fixClock(page);
  await page.goto('/data-loads'); await page.waitForLoadState('networkidle');
  await expect(page.getByText('No file has been loaded from this page yet.')).toBeVisible();
  const before = await withDb(db => db.collection('properties').countDocuments());

  await page.locator('[data-up=imp]').setInputFiles({ name: 'load-test.csv', mimeType: 'text/csv', buffer: Buffer.from(csv) });
  const prev = page.locator('[data-preview]');
  await expect(prev).toContainText('Checked. Nothing is written yet.');
  await expect(prev.locator('[data-db]')).toHaveText('calloutreach_e2e');   // the page says where it writes
  await expect(prev.locator('[data-actions] [data-confirm]')).toBeVisible(); // the confirm button sits with the summary
  await expect(prev.locator('.stat').nth(1)).toContainText('2 / 0');   // new / updated
  await expect(prev.locator('.stat').nth(4)).toContainText('2');       // skipped
  await expect(prev).toContainText('id repeated in the file (first at line 2)');
  await expect(prev).toContainText('unknown audience "Altadena - Fire Rebuild"');
  expect(await withDb(db => db.collection('properties').countDocuments())).toBe(before);   // nothing written yet

  const [skipped] = await Promise.all([page.waitForEvent('download'), prev.locator('[data-export=skipped]').click()]);
  const sk = readFileSync(await skipped.path(), 'utf8');
  expect(skipped.suggestedFilename()).toBe('load-test-skipped.csv');
  expect(sk).toContain('line,reason');
  expect(sk).toContain('id repeated in the file');
  expect(sk).not.toContain('LOAD TEST ONE');
  const [loaded] = await Promise.all([page.waitForEvent('download'), prev.locator('[data-export=loaded]').click()]);
  const ld = readFileSync(await loaded.path(), 'utf8');
  expect(loaded.suggestedFilename()).toBe('load-test-to-load.csv');
  expect(ld).toContain('LOAD TEST ONE');
  expect(ld).toContain('is not a number, loaded empty');
  expect(ld).not.toContain('DUPLICATED ID');

  await prev.locator('[data-confirm]').click();
  await expect(prev).toContainText('Loaded. The data is already in the app.');
  await expect(page.locator('.rows .row').nth(1)).toContainText('load-test.csv');
  await expect(page.locator('.rows .row').nth(1)).toContainText('2 new, 0 upd.');
  await withDb(async db => {
    expect(await db.collection('properties').countDocuments()).toBe(before + 2);
    expect(await db.collection('properties').findOne({ _id: 'P-900002' as never })).toMatchObject({ aud: 'mb', prior: null, src: 'New Property Database' });
    expect(await db.collection('contacts').findOne({ n: 'LOAD TEST ONE' })).toMatchObject({ props: ['P-900001'] });
    expect(await db.collection('phone_numbers').countDocuments({ n: '(310) 555-0191' })).toBe(1);
    expect(await db.collection('data_loads').countDocuments()).toBe(1);
  });

  // The same file again updates, it does not duplicate
  await page.getByRole('button', { name: 'Load another file' }).click();
  await page.locator('[data-up=imp]').setInputFiles({ name: 'load-test.csv', mimeType: 'text/csv', buffer: Buffer.from(csv) });
  await expect(prev.locator('.stat').nth(1)).toContainText('0 / 2');
  await expect(prev.locator('.stat').nth(2)).toContainText('0 / 2');
});

test('an XLSX loads like a CSV, and a wrong file is refused', async ({ page }) => {
  await fixClock(page);
  await page.goto('/data-loads'); await page.waitForLoadState('networkidle');
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet('Data');
  ws.addRow([...COLUMNS]);
  ws.addRow(COLUMNS.map(c => c === 'id' ? 900010 : c === 'address' ? '10 XLSX ST' : c === 'owner_name' ? 'XLSX OWNER' : c === 'purchase_date' ? new Date(Date.UTC(2026, 8, 8)) : c === 'primary_phone' ? 3105550110 : EXAMPLE[c]));
  const buffer = Buffer.from(await wb.xlsx.writeBuffer());
  await page.locator('[data-up=imp]').setInputFiles({ name: 'sheet.xlsx', mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', buffer });
  const prev = page.locator('[data-preview]');
  await expect(prev.locator('.stat').nth(1)).toContainText('1 / 0');
  await expect(prev.locator('.stat').nth(5)).toContainText('0');       // no warnings: the date and the phone were read right
  await prev.locator('[data-confirm]').click();
  await expect(prev).toContainText('Loaded.');
  await withDb(async db => expect(await db.collection('properties').findOne({ _id: 'P-900010' as never })).toMatchObject({ purchaseDate: '2026-09-08', since: 2026 }));

  await page.getByRole('button', { name: 'Load another file' }).click();
  await page.locator('[data-up=imp]').setInputFiles({ name: 'bad.csv', mimeType: 'text/csv', buffer: Buffer.from('id,address\n1,x\n') });
  await expect(page.locator('.note[role=alert]')).toContainText('The file is missing columns: zip, audience');
  await expect(page.locator('[data-drop]')).toBeVisible();
});

test('the API refuses a load without the permission', async ({ browser }) => {
  const page = await browser.newPage({ storageState: { cookies: [], origins: [] } });
  const res = await page.request.post('http://localhost:3217/api/data-loads', { multipart: { file: { name: 'a.csv', mimeType: 'text/csv', buffer: Buffer.from('id\n1') } } });
  expect(res.status()).toBe(401);
  await page.close();
});
