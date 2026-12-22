/* The columns of a property file (CSV or XLSX), the same ones the New Property Database has, and the
 * small pure helpers that both the server (lib/import/properties.ts) and the page use. No imports from
 * the server here: the browser builds the template and the exports with this too. */
import type { AudKey } from '@/lib/domain/catalogs';

/** The three zones of the monday column Audience, written exactly like that in the file. A blank or any other value is an error. */
export const ZONES: Record<string, AudKey> = {
  'Pacific Palisades - Fire Rebuild': 'pp',
  'Malibu - Fire Rebuild': 'mb',
  'Sunset Mesa - Fire Rebuild': 'sm',
};
export const ZONE_NAMES = Object.keys(ZONES);
export const STATUSES = ['Not Contacted', 'Contacted', 'Not Interested', 'Potential Lead'] as const;
export const PERMITS = ['Permit Issued', 'Plans Submitted'] as const;

/** Every column the loader reads, in the order of the template. */
export const COLUMNS = [
  'id', 'address', 'city', 'state', 'zip', 'audience', 'outreach_status', 'property_type', 'permit_status', 'permit_date',
  'construction_started', 'sq_ft', 'lot_sq_ft', 'year_built', 'purchase_date', 'purchase_type', 'purchase_amount',
  'first_mortgage_amount', 'cash_buyer', 'possible_duplicate', 'owner_name', 'owner_first_name', 'owner_last_name',
  'mail_address', 'mail_city', 'mail_state', 'mail_zip', 'primary_phone', 'primary_mobile', 'secondary_phone',
  'secondary_mobile', 'primary_email', 'secondary_email',
] as const;
/** Without one of these the file is refused (the values may still be empty, except id, address and audience). */
export const REQUIRED = ['id', 'address', 'zip', 'audience', 'outreach_status', 'owner_name', 'mail_address', 'primary_phone'] as const;

/** A sample row for the template. */
export const EXAMPLE: Record<(typeof COLUMNS)[number], string> = {
  id: '1', address: '16655 W SUNSET BLVD', city: 'LOS ANGELES', state: 'CA', zip: '90272', audience: ZONE_NAMES[0], outreach_status: 'Not Contacted',
  property_type: 'SFR', permit_status: 'Permit Issued', permit_date: '2026-09-15', construction_started: 'false', sq_ft: '1153', lot_sq_ft: '4638',
  year_built: '1951', purchase_date: '2026-09-08', purchase_type: 'Market', purchase_amount: '810000', first_mortgage_amount: '', cash_buyer: 'true',
  possible_duplicate: 'false', owner_name: 'BRADLEY JOHNS', owner_first_name: 'BRADLEY', owner_last_name: 'JOHNS', mail_address: '1804 TOULOUSE CIR',
  mail_city: 'MONROE', mail_state: 'LA', mail_zip: '71201', primary_phone: '(318) 237-5106', primary_mobile: '', secondary_phone: '', secondary_mobile: '',
  primary_email: 'bradley@example.com', secondary_email: '',
};

export const LIMITS = { bytes: 10 * 1024 * 1024, rows: 20_000 };

/** The header as the loader compares it: lower case, spaces and dashes as underscores. */
export const normHead = (h: string | undefined) => (h ?? '').replace(/^\uFEFF/, '').trim().toLowerCase().replace(/[\s-]+/g, '_');

/** CSV (RFC 4180: quoted fields with commas, quotes and line breaks). */
export function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [], f = '', q = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (q) {
      if (ch === '"') { if (text[i + 1] === '"') { f += '"'; i++; } else q = false; } else f += ch;
    } else if (ch === '"') q = true;
    else if (ch === ',') { row.push(f); f = ''; }
    else if (ch === '\n' || ch === '\r') { if (ch === '\r' && text[i + 1] === '\n') i++; row.push(f); rows.push(row); row = []; f = ''; }
    else f += ch;
  }
  if (f || row.length) { row.push(f); rows.push(row); }
  return rows;
}

/** Rows to CSV text. With the BOM so Excel opens the accents right. */
export function toCsv(rows: string[][]): string {
  const cell = (v: string) => /[",\r\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v;
  return '\uFEFF' + rows.map(r => r.map(cell).join(',')).join('\r\n') + '\r\n';
}

export const templateCsv = () => toCsv([[...COLUMNS], COLUMNS.map(c => EXAMPLE[c])]);
