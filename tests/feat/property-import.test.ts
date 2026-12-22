import ExcelJS from 'exceljs';
import { describe, expect, it } from 'vitest';
import { COLUMNS, EXAMPLE, ZONE_NAMES, parseCsv, templateCsv, toCsv } from '../../lib/import/columns';
import { buildPlan } from '../../lib/import/properties';
import { FileError, readTable } from '../../lib/import/read-file';

/* The property load of the Data loads page: the template, the rules and both file formats. */
const row = (o: Partial<Record<(typeof COLUMNS)[number], string>> = {}) => COLUMNS.map(c => ({ ...EXAMPLE, ...o })[c]);
const table = (...rows: string[][]) => [[...COLUMNS], ...rows];

describe('the template', () => {
  it('loads as it is, with no error and no warning', () => {
    const plan = buildPlan(parseCsv(templateCsv().replace(/^\uFEFF/, '')));
    expect(plan.fileError).toBe('');
    expect(plan.reports).toHaveLength(1);
    expect(plan.reports[0].error).toBe('');
    expect(plan.reports[0].warnings).toEqual([]);
    expect(plan.owners.size).toBe(1);
    expect([...plan.owners.values()][0].phones).toEqual(['(318) 237-5106']);
  });
  it('survives a round trip through CSV with commas, quotes and line breaks', () => {
    const t = table(row({ address: '1 "A", B\nC' }));
    expect(parseCsv(toCsv(t).replace(/^\uFEFF/, ''))).toEqual(t);
  });
});

describe('the rules', () => {
  it('refuses the whole file when a required column is missing', () => {
    expect(buildPlan([['id', 'address'], ['1', 'x']]).fileError).toMatch(/missing columns: zip, audience/);
    expect(buildPlan([]).fileError).toBe('The file is empty');
    expect(buildPlan(table()).fileError).toMatch(/no rows/);
  });
  it('skips a row with an error and tells why, and keeps the rest', () => {
    const plan = buildPlan(table(
      row({ id: '1' }), row({ id: '1' }), row({ id: 'x' }), row({ id: '3', audience: 'Altadena - Fire Rebuild' }),
      row({ id: '4', audience: '' }), row({ id: '5', address: '' }), row({ id: '6' }),
    ));
    expect(plan.reports.map(r => r.error)).toEqual([
      '', 'id repeated in the file (first at line 2)', 'id is not a whole number', 'unknown audience "Altadena - Fire Rebuild"',
      'audience is empty', 'address is empty', '',
    ]);
    expect(plan.props.map(p => p._id)).toEqual(['P-1', 'P-6']);
    expect(plan.reports.map(r => r.line)).toEqual([2, 3, 4, 5, 6, 7, 8]);
  });
  it('accepts exactly the three audiences of monday', () => {
    expect(ZONE_NAMES).toEqual(['Pacific Palisades - Fire Rebuild', 'Malibu - Fire Rebuild', 'Sunset Mesa - Fire Rebuild']);
    const plan = buildPlan(table(...ZONE_NAMES.map((a, i) => row({ id: String(i + 1), audience: a, owner_name: `OWNER ${i}` }))));
    expect(plan.props.map(p => p.aud)).toEqual(['pp', 'mb', 'sm']);
  });
  it('loads a row with a bad value, leaving that value out, and warns', () => {
    const [r] = buildPlan(table(row({ sq_ft: 'big', permit_date: '9/15/2026', permit_status: 'Maybe', primary_phone: '123', primary_email: 'nope', cash_buyer: 'si', outreach_status: 'Hot' }))).reports;
    expect(r.error).toBe('');
    expect(r.warnings).toHaveLength(7);
  });
  it('makes one contact of the same owner and mailing address, merging phones', () => {
    const plan = buildPlan(table(
      row({ id: '1', primary_phone: '3105550101' }), row({ id: '2', address: '2 B ST', owner_name: 'bradley  johns', primary_phone: '3105550102', secondary_phone: '3105550101' }),
      row({ id: '3', owner_name: '' }),
    ));
    expect(plan.owners.size).toBe(1);
    const o = [...plan.owners.values()][0];
    expect(o.props).toEqual(['P-1', 'P-2']);
    expect(o.phones).toEqual(['(310) 555-0101', '(310) 555-0102']);
    expect(plan.props[2].owner).toBeNull();
  });
  it('ignores blank lines, reads headers loosely and reports the columns it does not know', () => {
    const t = table(row({ id: '1' }), row({ id: '' }).map(() => ''), row({ id: '2' }));
    t[0] = t[0].map(h => h === 'zip' ? ' ZIP ' : h === 'sq_ft' ? 'Sq Ft' : h).concat('tags');
    const plan = buildPlan(t.map((r, i) => i ? [...r, ''] : r));
    expect(plan.fileError).toBe('');
    expect(plan.reports.map(r => [r.line, r.error])).toEqual([[2, ''], [4, '']]);
    expect(plan.ignored).toEqual(['tags']);
  });
});

describe('reading files', () => {
  const buf = (s: string) => Buffer.from(s, 'utf8');
  it('reads a CSV, with or without the BOM', async () => {
    expect(await readTable('a.csv', buf('id,address\r\n1,x\r\n'))).toEqual([['id', 'address'], ['1', 'x']]);
    expect(await readTable('a.CSV', buf('\uFEFFid,address\n1,x'))).toEqual([['id', 'address'], ['1', 'x']]);
  });
  it('refuses what it cannot read', async () => {
    await expect(readTable('a.csv', buf(''))).rejects.toThrow(FileError);
    await expect(readTable('a.pdf', buf('x'))).rejects.toThrow(/Only .csv and .xlsx/);
    await expect(readTable('a.xls', buf('x'))).rejects.toThrow(/\.xls/);
    await expect(readTable('a.csv', Buffer.from([0x69, 0x64, 0xff, 0xfe]))).rejects.toThrow(/UTF-8/);
    await expect(readTable('a.xlsx', buf('not a zip'))).rejects.toThrow(/not a valid/);
  });
  it('reads an XLSX like the CSV: numbers, dates and booleans become text', async () => {
    const wb = new ExcelJS.Workbook();
    const ws = wb.addWorksheet('Data');
    ws.addRow([...COLUMNS]);
    ws.addRow(COLUMNS.map(c => c === 'id' ? 1 : c === 'sq_ft' ? 1153 : c === 'purchase_date' ? new Date(Date.UTC(2026, 8, 8)) : c === 'cash_buyer' ? true : c === 'primary_phone' ? 3182375106 : EXAMPLE[c]));
    const data = Buffer.from(await wb.xlsx.writeBuffer());
    const t = await readTable('a.xlsx', data);
    expect(t[0]).toEqual([...COLUMNS]);
    const r = Object.fromEntries(COLUMNS.map((c, i) => [c, t[1][i]]));
    expect([r.id, r.sq_ft, r.purchase_date, r.cash_buyer, r.primary_phone]).toEqual(['1', '1153', '2026-09-08', 'true', '3182375106']);
    const plan = buildPlan(t);
    expect(plan.reports[0].error).toBe('');
    expect(plan.reports[0].warnings).toEqual([]);
  });
});
