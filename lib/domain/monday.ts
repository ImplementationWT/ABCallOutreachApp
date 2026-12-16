/* ===== WHO IS ALREADY IN MONDAY ===== (Deals and Active Leads)
 * The server reads both boards (lib/db/monday.ts) and passes their items here. A property matches by
 * its street line and a person by phone or email; whoever matches is kept out of the call lists
 * (elig, "In AB sales pipeline") until they are no longer on the boards. Names are not used: two
 * people can have the same one. Pure: no fetch. */
import { streetLine } from '../../integrations/n8n/src/lib.js';
import { C, CTS, P, PROPS, slotsOf } from './data';
import { DAY } from './engine';

export type MondayItem = { board: string; name: string; phones: string[]; emails: string[]; addrs: string[] };
const digits = (s: string) => s.replace(/\D/g, '').slice(-10);
/** A street line that starts with a house number, or null. */
const street = (s: string | undefined | null) => { const l = streetLine(s ?? ''); return /^\d+ \S/.test(l) ? l : null; };

/** Marks the properties and people found in \`items\` (every item of the boards) and unmarks the ones
 * that are not there any more. Those in a list today, not called yet, leave it. */
export function applyMonday(items: MondayItem[]) {
  const byStreet = new Map<string, string>(), byPhone = new Map<string, string>(), byEmail = new Map<string, string>();
  const add = (m: Map<string, string>, k: string | null, v: string) => { if (k && !m.has(k)) m.set(k, v); };
  for (const x of items) {
    const v = `${x.board}: ${x.name}`.slice(0, 160);
    for (const a of [x.name, ...x.addrs]) add(byStreet, street(a), v);
    for (const p of x.phones) add(byPhone, digits(p).length === 10 ? digits(p) : null, v);
    for (const e of x.emails) add(byEmail, e.trim().toLowerCase(), v);
  }
  const n = { props: 0, people: 0, left: 0 };
  for (const p of PROPS) {
    const s = street(p.addr), hit = (s && byStreet.get(s)) || null;
    if (hit) n.props++;
    if (hit !== (p.mnd ?? null)) p.mnd = hit;
  }
  for (const c of CTS) {
    if (c.base) continue;
    const ph = c.phones.filter(x => x.st !== 'bad').map(x => byPhone.get(digits(x.n))).find(Boolean);
    const hit = ph || [c.email, ...(c.emails ?? [])].map(e => e && byEmail.get(e.toLowerCase())).find(Boolean) || null;
    if (hit) n.people++;
    if (hit !== (c.mnd ?? null)) for (const s of slotsOf(c)) s.mnd = hit;
  }
  for (const d of Object.values(DAY)) d.list = d.list.filter(k => {
    const c = C(k);
    if (!c || d.done[k] || !(c.mnd || P(c.prop).mnd)) return true;
    c.res = null; n.left++;
    return false;
  });
  return n;
}
