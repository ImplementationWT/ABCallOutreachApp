import 'server-only';
/* Who is already in monday: reads every item of Deals and Active Leads, only reading, and marks the
 * properties and people that match (lib/domain/monday.ts), so nobody in a sale is called.
 * Settings (environment, never in the repo):
 *   MONDAY_API_TOKEN           a token that can read the boards
 *   MONDAY_ACTIVE_LEADS_BOARD  the id of the Active Leads board
 *   MONDAY_DEALS_BOARD         default: the Deals board of the lead hand-off */
import type { Db } from 'mongodb';
import { BOARDS } from '@/integrations/n8n/src/lib.js';
import { applyMonday, type MondayItem } from '@/lib/domain';
import { HttpError, withState } from './server-state';

type Col = { id: string; type: string; text: string | null; linked_items?: { name: string; column_values: { id: string; text: string | null }[] }[] };
type Page = { cursor: string | null; items: { name: string; column_values: Col[] }[] };
const COLS = 'cursor items { name column_values { id type text ... on BoardRelationValue { linked_items { name column_values(ids: ["contact_phone", "contact_email"]) { id text } } } } }';

/** The phones, emails and addresses of an item: its own columns and the ones of its related contact. */
export function itemOf(board: string, x: Page['items'][number]): MondayItem {
  const out: MondayItem = { board, name: x.name, phones: [], emails: [], addrs: [] };
  for (const c of x.column_values) {
    for (const l of c.linked_items ?? []) for (const v of l.column_values) if (v.text) (v.id === 'contact_phone' ? out.phones : out.emails).push(v.text);
    if (!c.text) continue;
    // monday writes an email with a different label as "label - address"
    if (c.type === 'email') out.emails.push(...(c.text.match(/[^\s@]+@[^\s@]+\.[^\s@,;]+/g) ?? []));
    else if (c.type === 'phone') out.phones.push(...c.text.split(/[,;]/));
    else if (c.type === 'location' || c.type === 'text') out.addrs.push(c.text);
  }
  return out;
}

async function ask(token: string, query: string, variables: Record<string, unknown>) {
  const res = await fetch('https://api.monday.com/v2', {
    method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: token, 'API-Version': '2024-10' },
    body: JSON.stringify({ query, variables }), signal: AbortSignal.timeout(30_000),
  });
  const b = await res.json().catch(() => null) as { data?: Record<string, unknown>; errors?: { message: string }[]; error_message?: string } | null;
  const err = b?.errors?.map(e => e.message).join('; ') || b?.error_message || (res.ok && b?.data ? '' : `monday answered ${res.status}`);
  if (err) throw new HttpError(502, `monday: ${err}`.slice(0, 300));
  return b!.data!;
}
export async function readBoard(token: string, id: string): Promise<MondayItem[]> {
  const d = await ask(token, `query ($id: [ID!]) { boards(ids: $id) { name items_page(limit: 200) { ${COLS} } } }`, { id: [id] });
  const b = (d.boards as { name: string; items_page: Page }[])[0];
  if (!b) throw new HttpError(502, `monday: board ${id} was not found, or the token cannot read it`);
  const out: MondayItem[] = [];
  for (let p = b.items_page; ;) {
    out.push(...p.items.map(x => itemOf(b.name, x)));
    if (!p.cursor) return out;
    p = (await ask(token, `query ($c: String!) { next_items_page(limit: 200, cursor: $c) { ${COLS} } }`, { c: p.cursor })).next_items_page as Page;
  }
}

/** Reads the two boards and updates the marks. If a board cannot be read, or both come back empty,
 * nothing changes: a failure never puts someone in a sale back in the call lists. */
export async function syncMonday(db: Db, now: string) {
  const token = process.env.MONDAY_API_TOKEN?.trim(), leads = process.env.MONDAY_ACTIVE_LEADS_BOARD?.trim();
  if (!token || !leads) throw new HttpError(503, `${!token ? 'MONDAY_API_TOKEN' : 'MONDAY_ACTIVE_LEADS_BOARD'} is not set on the server`);
  const deals = process.env.MONDAY_DEALS_BOARD?.trim() || BOARDS.deals;
  const items = [...await readBoard(token, deals), ...await readBoard(token, leads)];
  if (!items.length) throw new HttpError(502, 'monday: both boards came back empty, nothing was changed');
  return { ok: true as const, items: items.length, ...await withState(db, now, () => applyMonday(items)) };
}
