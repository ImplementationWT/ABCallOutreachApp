/* Hand-off of a lead to sales: a deal in monday, created by a workflow in Arzuman Brothers' n8n
 * (integrations/n8n/lead-handoff.json). When a rep saves an outcome that creates a lead, the server
 * sends this payload to n8n (lib/db/handoff.ts) and keeps the state of the send on the contact.
 * Pure: no driver, no fetch.
 *
 * The state lives on the person's document (`handoff`), one entry per property, because a lead is
 * about a property: the same owner can become a lead for two houses and gets two deals. */
import { recordPath } from '@/lib/state/pages';
import { CALLS, P, slotsOf, type Contact, type Property } from './data';
import { PEO, type PersonKey } from './people';
import { normalizePhone } from './phone';

/** pending: waiting for n8n (or retrying); sent: the deal was created; skipped: n8n found a deal
 * with the same property name and did not create another; error: failed after every retry. */
export type HandoffSt = 'pending' | 'sent' | 'skipped' | 'error';
export type Handoff = {
  st: HandoffSt;
  /** When the state last changed, 'YYYY-MM-DDTHH:MM' in Pacific time. */
  at: string;
  /** The monday item id of the deal (created, or the one already there when skipped). */
  deal: string | null;
  /** The monday item id of the contact, when n8n returns it. */
  mc?: string | null;
  /** Attempts made in the last round (1 = the first send). */
  tries: number;
  err?: string | null;
  /** The lead (hand-off) this send is for, e.g. L-1042, and who saved it. */
  lead?: string | null;
  rep?: string | null;
  out?: string | null;
};

/** Every attempt after the first waits longer: base, 2 × base, 4 × base (3 retries). */
export const RETRIES = 3;
export const retryDelays = (baseMs: number) => Array.from({ length: RETRIES }, (_, i) => baseMs * 2 ** i);

/** The person (document) behind a contact slot: the state is kept there. */
export const personOf = (c: Contact): Contact => slotsOf(c).find(s => !s.base) ?? c;
export const handoffOf = (c: Contact): Handoff | null => personOf(c).handoff?.[c.prop] ?? null;
/** A contact with a deal saved for this property is never sent again. */
export const hasDeal = (h: Handoff | null | undefined) => !!h?.deal;

/** Sets the state of the hand-off of contact `c` for its property (on the person). */
export function setHandoff(c: Contact, h: Handoff) {
  const p = personOf(c);
  p.handoff = { ...(p.handoff ?? {}), [c.prop]: h };
}

export const fullAddress = (p: Property) => [p.addr, p.city, [p.state, p.zip].filter(Boolean).join(' ')].map(s => (s || '').trim()).filter(Boolean).join(', ');

/** 'YYYY-MM-DDTHH:MM', Pacific time (the real clock, not the demo day). */
export function nowPT(d = new Date()) {
  const f = Object.fromEntries(new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Los_Angeles', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(d).map(p => [p.type, p.value]));
  return `${f.year}-${f.month}-${f.day}T${f.hour}:${f.minute}`;
}
/** Minutes between two 'YYYY-MM-DDTHH:MM' times. */
export const minutesBetween = (a: string, b: string) => (Date.parse(b + ':00Z') - Date.parse(a + ':00Z')) / 60_000;
/** A send left pending this long (the server restarted while retrying) can be sent again by hand. */
export const STALE_MIN = 10;

const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
/** 'YYYY-MM-DDTHH:MM' -> "Nov 27, 2026, 10:05 AM" (the app's times are Pacific). */
export function fmtPT(at: string): string {
  const [d, t = '00:00'] = at.split('T');
  const [y, m, day] = d.split('-').map(Number);
  const [h, mi] = t.split(':').map(Number);
  return `${MON[m - 1]} ${day}, ${y}, ${((h + 11) % 12) + 1}:${String(mi).padStart(2, '0')} ${h < 12 ? 'AM' : 'PM'}`;
}

export type LeadNote = { at: string; rep: string; outcome: string; note: string };
/** What the app sends to n8n. Field names are the workflow's (snake_case). */
export type LeadPayload = {
  lead_id: string | null;
  contact_id: string;
  property_id: string;
  /** The property's name in the app (its address line), the name the deal gets. */
  property_name: string;
  address: string;
  contact_name: string;
  first_name: string;
  last_name: string;
  /** Valid numbers (not marked wrong), E.164. */
  phones: string[];
  email: string | null;
  rep: string;
  outcome: string;
  /** 'YYYY-MM-DDTHH:MM', Pacific time, and the same for people. */
  at: string;
  at_pt: string;
  /** The notes of the calls to this person, newest first. */
  notes: LeadNote[];
  notes_text: string;
  contact_url: string;
  dry_run: boolean;
};

function splitName(c: Contact): [string, string] {
  if (c.firstName || c.lastName) return [c.firstName || '', c.lastName || ''];
  const n = c.n.trim(), i = n.lastIndexOf(' ');
  return i > 0 ? [n.slice(0, i), n.slice(i + 1)] : [n, ''];
}

/** The notes of every call to the person (all their properties), newest first. */
export function notesOf(c: Contact): LeadNote[] {
  const keys = new Set(slotsOf(c).map(s => s.k));
  return CALLS.filter(x => keys.has(x.ct) && x.note?.trim())
    .sort((a, b) => b.at.localeCompare(a.at) || b.id - a.id)
    .map(x => ({ at: fmtPT(x.at), rep: PEO[x.rep]?.n ?? x.rep, outcome: x.out, note: x.note.trim() }));
}

/** The link to the contact in the app: its property record, on the Contacts tab, with the contact highlighted. */
export const contactUrl = (base: string, c: Contact) => `${base.replace(/\/+$/, '')}${recordPath(c.prop)}#ct=${encodeURIComponent(c.k)}`;

export function leadPayload(c: Contact, x: { rep: PersonKey; outcome: string; at: string; lead: string | null; appUrl: string; dryRun?: boolean }): LeadPayload {
  const p = P(c.prop), [first, last] = splitName(c);
  const phones = [...new Set(c.phones.filter(ph => ph.st !== 'bad').map(ph => normalizePhone(ph.n)).filter((n): n is string => !!n))];
  const notes = notesOf(c);
  const email = (c.email || c.emails?.[0] || '').trim() || null;
  return {
    lead_id: x.lead,
    contact_id: personOf(c).k,
    property_id: p.k,
    property_name: (p.addr || '').trim(),
    address: fullAddress(p),
    contact_name: c.n,
    first_name: first,
    last_name: last,
    phones,
    email,
    rep: PEO[x.rep]?.n ?? x.rep,
    outcome: x.outcome,
    at: x.at.slice(0, 16),
    at_pt: fmtPT(x.at) + ' PT',
    notes,
    notes_text: notes.map(n => `${n.at}, ${n.rep}, ${n.outcome}: ${n.note}`).join('\n'),
    contact_url: contactUrl(x.appUrl, c),
    dry_run: !!x.dryRun,
  };
}

/** n8n's answer -> the state to keep. Anything that is not created/skipped with a deal id is an error. */
export function handoffFromReply(body: unknown): { st: 'sent' | 'skipped'; deal: string; mc: string | null } | { err: string } {
  const b = (body ?? {}) as Record<string, unknown>;
  const deal = b.deal_id != null && String(b.deal_id) ? String(b.deal_id) : null;
  if (b.status === 'created' && deal) return { st: 'sent', deal, mc: b.contact_id != null ? String(b.contact_id) : null };
  if (b.status === 'skipped' && deal) return { st: 'skipped', deal, mc: null };
  if (b.status === 'error') return { err: `n8n failed at ${String(b.step ?? 'an unknown step')}: ${String(b.message ?? 'no message')}`.slice(0, 300) };
  return { err: `Unexpected answer from n8n: ${JSON.stringify(b).slice(0, 200)}` };
}

export const HANDOFF_ST: Record<HandoffSt, { n: string; tone: string }> = {
  pending: { n: 'Sending', tone: 'amber' },
  sent: { n: 'Deal created', tone: 'green' },
  skipped: { n: 'Already in monday', tone: '' },
  error: { n: 'Not sent', tone: 'red' },
};

/** Every hand-off kept on the people: the slot (contact key for that property), its property and its state. */
export function allHandoffs(cts: Contact[]): { c: Contact; ct: string; prop: string; h: Handoff }[] {
  const out: { c: Contact; ct: string; prop: string; h: Handoff }[] = [];
  for (const c of cts) if (!c.base && c.handoff) for (const [prop, h] of Object.entries(c.handoff)) out.push({ c, ct: prop === c.prop ? c.k : `${c.k}@${prop}`, prop, h });
  return out;
}
/** The manager can send it again: it failed, or it was left pending too long. */
export const canRetry = (h: Handoff, now = nowPT()) => !hasDeal(h) && (h.st === 'error' || (h.st === 'pending' && minutesBetween(h.at, now) >= STALE_MIN));
