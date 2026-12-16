/* Logic of the lead hand-off workflow (lead-handoff.json), as plain functions so it can be tested
 * (tests/feat/n8n-workflow.test.ts). build.mjs copies this file into each Code node of the workflow,
 * without the `export` keywords. No imports, no credentials. */

export const BOARDS = { deals: '9964253906', contacts: '9964254211' };
export const COLS = {
  deal: { stage: 'deal_stage', contact: 'deal_contact', source: 'dropdown_mkxxjfd1', sourceName: 'dropdown_mm89gb6s', created: 'date_mm153xqx' },
  contact: { type: 'status', phone: 'contact_phone', email: 'contact_email', location: 'text_mkwfaezg', first: 'text_mkw92gy5', last: 'text_mkw91tsd' },
};
export const VALUES = { stage: 'Deal Qualification', source: 'Cold Call', contactType: 'Design/Build' };

const ABBR = { street: 'st', avenue: 'ave', drive: 'dr', place: 'pl', road: 'rd', boulevard: 'blvd' };
/** Property names compared without case, punctuation or double spaces, and with St/Street,
 * Ave/Avenue, Dr/Drive, Pl/Place, Rd/Road, Blvd/Boulevard the same. */
export function normName(s) {
  return String(s || '').toLowerCase().replace(/[.,#]/g, ' ').replace(/\s+/g, ' ').trim()
    .split(' ').map(w => ABBR[w] || w).join(' ');
}
/** The street line: what comes before the first comma ("123 Main St, Altadena, CA" -> "123 main st"). */
export const streetLine = s => normName(String(s || '').split(',')[0]);
/** Same property: the whole name, or the street line (monday names often add city and zip). */
export function sameProperty(a, b) {
  const na = normName(a), nb = normName(b);
  if (!na || !nb) return false;
  return na === nb || (streetLine(a) !== '' && streetLine(a) === streetLine(b));
}
export const digits10 = s => String(s || '').replace(/\D/g, '').slice(-10);

/** Checks the request: the shared secret (401) and the fields the workflow needs (400). */
export function checkRequest(input, secret) {
  const headers = input.headers || {};
  const got = headers['x-webhook-secret'] || headers['X-Webhook-Secret'] || '';
  if (!secret || secret === 'PASTE_THE_SHARED_SECRET_HERE' || got !== secret) return { ok: false, http: 401, body: { status: 'error', step: 'Check request', message: 'Invalid secret' } };
  const b = input.body || {};
  const missing = ['contact_id', 'property_id', 'property_name', 'contact_name'].filter(k => !String(b[k] || '').trim());
  if (missing.length) return { ok: false, http: 400, body: { status: 'error', step: 'Check request', message: 'Missing ' + missing.join(', ') } };
  const lead = {
    ...b,
    phones: (Array.isArray(b.phones) ? b.phones : []).map(String).filter(p => digits10(p).length === 10),
    email: String(b.email || '').trim() || null,
    notes: Array.isArray(b.notes) ? b.notes : [],
    dry_run: b.dry_run === true || b.dry_run === 'true' || (input.query || {}).dry_run === 'true',
  };
  return { ok: true, lead };
}

const pageOf = (alias, board, col, v) => `${alias}: boards(ids: [${board}]) { items_page(limit: 100, query_params: {rules: [{column_id: "${col}", compare_value: ${JSON.stringify(v)}, operator: contains_text}]}) { items { id name column_values(ids: ["contact_phone", "contact_email"]) { id text } } } }`;
/** Deals whose name contains the house number (or the first word): the match is then made here. */
export function dealSearch(lead) {
  const first = normName(lead.property_name).split(' ')[0] || lead.property_name;
  return { query: `query { ${pageOf('deals', BOARDS.deals, 'name', first)} }` };
}
const itemsOf = (res, alias) => (((res.data || {})[alias] || [])[0] || {}).items_page?.items || [];
export function mondayErrors(res) {
  if (!res || typeof res !== 'object') return 'Empty answer from monday';
  if (res.errors && res.errors.length) return res.errors.map(e => e.message).join('; ');
  if (res.error_message) return res.error_message;
  return null;
}
export function matchDeal(res, lead) {
  const it = itemsOf(res, 'deals').find(i => sameProperty(i.name, lead.property_name));
  return it ? { id: String(it.id), name: it.name } : null;
}

/** Contacts by phone first, then by email and, only when the lead has neither, by name. */
export function contactSearch(lead) {
  const parts = [];
  if (lead.phones.length) parts.push(pageOf('byPhone', BOARDS.contacts, COLS.contact.phone, digits10(lead.phones[0])));
  if (lead.email) parts.push(pageOf('byEmail', BOARDS.contacts, COLS.contact.email, lead.email));
  if (!lead.phones.length && !lead.email) parts.push(pageOf('byName', BOARDS.contacts, 'name', lead.contact_name));
  return { query: `query { ${parts.join(' ')} }` };
}
const colText = (it, id) => ((it.column_values || []).find(c => c.id === id) || {}).text || '';
export function matchContact(res, lead) {
  const phones = new Set(lead.phones.map(digits10));
  const p = itemsOf(res, 'byPhone').find(i => phones.has(digits10(colText(i, COLS.contact.phone))));
  if (p) return { id: String(p.id), name: p.name, by: 'phone' };
  const email = (lead.email || '').toLowerCase();
  const e = email && itemsOf(res, 'byEmail').find(i => colText(i, COLS.contact.email).toLowerCase().split(/\s+/).includes(email));
  if (e) return { id: String(e.id), name: e.name, by: 'email' };
  const n = itemsOf(res, 'byName').find(i => normName(i.name) === normName(lead.contact_name));
  if (n) return { id: String(n.id), name: n.name, by: 'name' };
  return null;
}

/** 'YYYY-MM-DD' of the lead (Pacific time, as the app sends it). */
export const leadDate = lead => String(lead.at || '').slice(0, 10);

export function contactColumns(lead) {
  const c = COLS.contact, v = { [c.type]: { label: VALUES.contactType }, [c.location]: lead.address || lead.property_name };
  if (lead.first_name) v[c.first] = lead.first_name;
  if (lead.last_name) v[c.last] = lead.last_name;
  if (lead.phones.length) v[c.phone] = { phone: lead.phones[0].replace(/^\+/, ''), countryShortName: 'US' };
  if (lead.email) v[c.email] = { email: lead.email, text: lead.email };
  return v;
}
export const createContact = lead => ({
  query: 'mutation ($board: ID!, $name: String!, $cols: JSON!) { create_item(board_id: $board, item_name: $name, column_values: $cols) { id } }',
  variables: { board: BOARDS.contacts, name: lead.contact_name, cols: JSON.stringify(contactColumns(lead)) },
});
export function dealColumns(lead, contactId) {
  const d = COLS.deal, v = { [d.stage]: { label: VALUES.stage }, [d.source]: { labels: [VALUES.source] }, [d.contact]: { item_ids: [Number(contactId)] } };
  if (String(lead.rep || '').trim()) v[d.sourceName] = { labels: [String(lead.rep).trim()] };
  if (leadDate(lead)) v[d.created] = { date: leadDate(lead) };
  return v;
}
/** create_labels_if_missing: the first lead of a rep adds their name to Lead Source Name. */
export const createDeal = (lead, contactId) => ({
  query: 'mutation ($board: ID!, $name: String!, $cols: JSON!) { create_item(board_id: $board, item_name: $name, column_values: $cols, create_labels_if_missing: true) { id } }',
  variables: { board: BOARDS.deals, name: lead.property_name, cols: JSON.stringify(dealColumns(lead, contactId)) },
});

const esc = s => String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
/** The update on the deal, in the format of the notice that came from Orum. */
export function updateLines(lead) {
  const notes = lead.notes.length ? lead.notes.map(n => `${n.at}, ${n.rep}, ${n.outcome}: ${n.note}`) : ['n/a'];
  return [
    `New Inquiry | Cold Call — Call Outreach app (${lead.at_pt || lead.at || ''})`,
    `Sales Rep: ${lead.rep || ''}`,
    `Lead: ${lead.contact_name}`,
    `Outcome: ${lead.outcome || ''}`,
    `Address: ${lead.address || lead.property_name}`,
    `Phone: ${lead.phones[0] || 'n/a'}`,
    `Email: ${lead.email || 'n/a'}`,
    `Notes: ${notes[0]}`,
    ...notes.slice(1),
    `Contact in the app: ${lead.contact_url || 'n/a'}`,
  ];
}
export const createUpdate = (lead, dealId) => ({
  query: 'mutation ($item: ID!, $body: String!) { create_update(item_id: $item, body: $body) { id } }',
  variables: { item: String(dealId), body: updateLines(lead).map(esc).join('<br>') },
});

/** What a dry run answers: the searches made and what would be created. */
export function dryRunPlan(lead, contact) {
  return {
    status: 'dry_run',
    deal: { action: 'create', board: BOARDS.deals, name: lead.property_name, columns: dealColumns(lead, contact ? contact.id : 0) },
    contact: contact ? { action: 'reuse', id: contact.id, name: contact.name, found_by: contact.by } : { action: 'create', board: BOARDS.contacts, name: lead.contact_name, columns: contactColumns(lead) },
    update: updateLines(lead),
  };
}
