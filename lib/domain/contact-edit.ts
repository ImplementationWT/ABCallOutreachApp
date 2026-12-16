/* ===== EDIT A CONTACT ===== (Properties → Contacts, the contact's modal)
 * What can be edited is the person: name, role, email and phones. Every property of an owner (its
 * slots, data.ts) shows the same person, so the change goes to all of them; the outreach state of each
 * property (result, attempts, follow-up) is not touched here. */
import { C, contactsChanged, slotsOf, type Contact, type Phone, type PhoneSt } from './data';
import { normalizePhone } from './phone';

export const CT_ROLES = ['Primary owner', 'Secondary owner', 'Other'] as const;
/** o: the number as it was, so a number that was not changed is kept as loaded even if it cannot be dialed. */
export type CtPhone = { id: number; n: string; st: PhoneSt; o?: string };
export type CtEdit = { fn: string; ln: string; role: string; other: string; email: string; phones: CtPhone[] };

/** The first and last name of a contact: the fields from the data load, or the name split at the first space. */
export function nameParts(c: Contact): [string, string] {
  if (c.firstName != null || c.lastName != null) return [c.firstName || '', c.lastName || ''];
  const i = c.n.indexOf(' ');
  return i < 0 ? [c.n, ''] : [c.n.slice(0, i), c.n.slice(i + 1)];
}

/** The modal's starting values (the person, through its first slot). */
export function ctModal(c: Contact) {
  const base = C(c.base || c.k) || c;
  const [fn, ln] = nameParts(base);
  return {
    k: 'ctedit', ct: base.k, slot: c.k, fn, ln, role: base.role || 'Primary owner', other: base.other || '', email: base.email || '',
    phones: base.phones.map((p, id): CtPhone => ({ id, n: p.n, st: p.st, o: p.n })), seq: base.phones.length,
  };
}

/** A phone as the app writes it: (310) 555-0143 for US numbers, +<digits> for others; null when it
 * cannot be dialed (the same check as the dialer, phone.ts). */
export function fmtPhone(n: string): string | null {
  const e = normalizePhone(n);
  if (!e) return null;
  const d = e.slice(2);
  return e.startsWith('+1') && d.length === 10 ? `(${d.slice(0, 3)}) ${d.slice(3, 6)}-${d.slice(6)}` : e;
}
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/** Checks the edit and writes it to the person and every slot. Returns the contact, or the error to show. */
export function applyContactEdit(ct: string, e: CtEdit): Contact | string {
  const c = C(ct);
  if (!c) return 'Contact not found';
  const fn = e.fn.trim(), ln = e.ln.trim(), email = e.email.trim(), other = e.other.trim();
  if (!fn && !ln) return 'The contact needs a name';
  if (!(CT_ROLES as readonly string[]).includes(e.role)) return 'Pick a role';
  if (email && !EMAIL.test(email)) return `${email} is not a valid email`;
  const phones: Phone[] = [];
  for (const p of e.phones) {
    if (!p.n.trim()) continue;
    const n = p.o != null && p.n.trim() === p.o.trim() ? p.o : fmtPhone(p.n);
    if (!n) return `${p.n.trim()} is not a valid phone number`;
    if (!phones.some(x => x.n === n)) phones.push({ n, st: p.st });
  }
  for (const s of slotsOf(c)) {
    s.firstName = fn || null; s.lastName = ln || null; s.n = [fn, ln].filter(Boolean).join(' ');
    s.role = e.role; s.email = email; s.phones = phones;
    if (e.role === 'Other' && other) s.other = other; else delete s.other;
    // The phone a call was being made on may have moved: the next call picks it again
    if (s.callPh != null && s.callPh >= phones.length) s.callPh = null;
  }
  contactsChanged();
  return c;
}
