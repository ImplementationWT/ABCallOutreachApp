/* A property file (CSV or XLSX) as a table of text: the first row is the header. Every cell becomes
 * the text a CSV would have had, so the same rules (lib/import/properties.ts) validate both. */
import ExcelJS from 'exceljs';
import { LIMITS, parseCsv } from './columns';

export class FileError extends Error {}

const pad = (n: number) => String(n).padStart(2, '0');
/** One XLSX cell as text: dates as YYYY-MM-DD, booleans as true/false, formulas as their result. */
function cellText(v: ExcelJS.CellValue): string {
  if (v == null) return '';
  if (v instanceof Date) return Number.isNaN(v.getTime()) ? '' : `${v.getUTCFullYear()}-${pad(v.getUTCMonth() + 1)}-${pad(v.getUTCDate())}`;
  if (typeof v === 'boolean') return v ? 'true' : 'false';
  if (typeof v === 'number') return Number.isFinite(v) ? String(v) : '';
  if (typeof v === 'string') return v;
  if ('richText' in v) return v.richText.map(x => x.text).join('');
  if ('error' in v) return '';
  if ('formula' in v || 'sharedFormula' in v) return cellText((v as { result?: ExcelJS.CellValue }).result ?? null);
  if ('text' in v) return String(v.text ?? '');
  return '';
}

async function xlsxTable(data: Buffer): Promise<string[][]> {
  const wb = new ExcelJS.Workbook();
  try { await wb.xlsx.load(data as unknown as ArrayBuffer); } catch { throw new FileError('The file is not a valid .xlsx'); }
  const ws = wb.worksheets[0];
  if (!ws) throw new FileError('The workbook has no sheets');
  if (ws.rowCount > LIMITS.rows + 1) throw new FileError(`The sheet has more than ${LIMITS.rows} rows`);
  const head = ws.getRow(1);
  let cols = 0;
  head.eachCell({ includeEmpty: false }, (_c, n) => { cols = Math.max(cols, n); });
  const rows: string[][] = [];
  for (let r = 1; r <= ws.rowCount; r++) {
    const row = ws.getRow(r);
    rows.push(Array.from({ length: cols }, (_x, c) => cellText(row.getCell(c + 1).value).trim()));
  }
  return rows;
}

/** The table of an uploaded file, by its name: .csv or .xlsx. Throws FileError for what cannot be read. */
export async function readTable(name: string, data: Buffer): Promise<string[][]> {
  if (!data.length) throw new FileError('The file is empty');
  if (data.length > LIMITS.bytes) throw new FileError(`The file is larger than ${LIMITS.bytes / 1024 / 1024} MB`);
  const ext = /\.([a-z0-9]+)$/i.exec(name)?.[1]?.toLowerCase();
  let table: string[][];
  if (ext === 'xlsx') table = await xlsxTable(data);
  else if (ext === 'csv') {
    const text = data.toString('utf8');
    if (text.includes('\uFFFD')) throw new FileError('The file is not UTF-8. Save it as "CSV UTF-8" and try again');
    table = parseCsv(text.replace(/^\uFEFF/, ''));
  } else throw new FileError(ext === 'xls' ? 'Old .xls files are not supported. Save it as .xlsx or .csv' : 'Only .csv and .xlsx files are accepted');
  if (table.length > LIMITS.rows + 1) throw new FileError(`The file has more than ${LIMITS.rows} rows`);
  return table;
}
