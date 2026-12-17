/* feat/lead-handoff, point 4: the n8n workflow (integrations/n8n/lead-handoff.json). The Code nodes
 * are run here with a fake monday (no real calls): the secret, the normalized name search, the
 * contact found by phone, email or name, what is created, the update's text and the dry run. */
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
// Plain JS, also copied into the workflow's Code nodes
import * as L from '../../integrations/n8n/src/lib.js';

const DIR = join(__dirname, '../../integrations/n8n');
type N = { name: string; type: string; parameters: Record<string, unknown>; credentials?: unknown; onError?: string };
type Wf = { nodes: N[]; connections: Record<string, { main: { node: string }[][] }> };
const wf = (): Wf => JSON.parse(readFileSync(join(DIR, 'lead-handoff.json'), 'utf8'));

const SECRET = 'test-secret';
const lead = (x: Record<string, unknown> = {}) => ({
  lead_id: 'L-1042', contact_id: 'C-5001', property_id: 'P-1001', property_name: '1234 Linda Vista Avenue', address: '1234 Linda Vista Avenue, Altadena, CA 91001',
  contact_name: 'Linda Navarro', first_name: 'Linda', last_name: 'Navarro', phones: ['+13105550142', '+16265550100'], email: 'linda@example.com',
  rep: 'Maya Torres', outcome: 'Interested', at: '2026-11-27T10:05', at_pt: 'Nov 27, 2026, 10:05 AM PT',
  notes: [{ at: 'Nov 27, 2026, 10:05 AM', rep: 'Maya Torres', outcome: 'Interested', note: 'Wants to rebuild in spring' }, { at: 'Nov 20, 2026, 9:00 AM', rep: 'Daniel Brooks', outcome: 'Call Back', note: 'Call after 5' }],
  contact_url: 'https://outreach.example/properties/P-1001#ct=C-5001', dry_run: false, ...x,
});
const page = (alias: string, items: unknown[]) => ({ [alias]: [{ items_page: { items } }] });
const contactItem = (id: string, name: string, phone = '', email = '') => ({ id, name, column_values: [{ id: 'contact_phone', text: phone }, { id: 'contact_email', text: email }] });

/** Runs the workflow from the webhook with a fake monday: each monday node answers with `answers[node]`. */
function run(input: Record<string, unknown>, answers: Record<string, unknown>, secret = SECRET) {
  const w = wf(), byName = new Map(w.nodes.map(n => [n.name, n]));
  const out = new Map<string, Record<string, unknown>>();
  const calls: { node: string; body: { query: string; variables?: Record<string, unknown> } }[] = [];
  const evalExpr = (e: string, $json: Record<string, unknown>) => new Function('$json', `return (${e.replace(/^=\{\{\s*|\s*\}\}$/g, '')});`)($json);
  let cur = 'Lead from the app', json: Record<string, unknown> = input, prev = '';
  for (let steps = 0; steps < 40; steps++) {
    const n = byName.get(cur)!;
    let port = 0;
    if (n.type === 'n8n-nodes-base.webhook') { /* the request itself */ }
    else if (n.type === 'n8n-nodes-base.code') {
      const src = String(n.parameters.jsCode).replace("const SECRET = 'PASTE_THE_SHARED_SECRET_HERE';", `const SECRET = ${JSON.stringify(secret)};`);
      try {
        const r = new Function('$input', '$', '$prevNode', src)({ first: () => ({ json }) }, (name: string) => ({ first: () => ({ json: out.get(name) }) }), { name: prev });
        json = r[0].json;
      } catch (e) { json = { error: (e as Error).message }; port = 1; }
    } else if (n.type === 'n8n-nodes-base.if') { port = evalExpr((n.parameters.conditions as { conditions: { leftValue: string }[] }).conditions[0].leftValue, json) ? 0 : 1; }
    else if (n.type === 'n8n-nodes-base.httpRequest') {
      const body = JSON.parse(evalExpr(String(n.parameters.jsonBody), json));
      calls.push({ node: n.name, body });
      json = (answers[n.name] ?? { data: {} }) as Record<string, unknown>;
      if ('throw' in json) { json = { error: { message: String(json.throw) } }; port = 1; }
    } else if (n.type === 'n8n-nodes-base.respondToWebhook') {
      const p = n.parameters as { responseBody: string; options: { responseCode: string } };
      return { node: n.name, code: Number(evalExpr(p.options.responseCode, json)), body: evalExpr(p.responseBody, json) as Record<string, unknown>, calls };
    }
    out.set(n.name, json);
    const next = w.connections[n.name]?.main[port]?.[0]?.node;
    if (!next) throw new Error(`No connection from ${n.name} port ${port}`);
    prev = n.name; cur = next;
  }
  throw new Error('The workflow did not respond');
}
const req = (body: Record<string, unknown>, secret = SECRET) => ({ headers: { 'x-webhook-secret': secret }, body, query: {} });
const created = { 'monday: create contact': { data: { create_item: { id: '900' } } }, 'monday: create deal': { data: { create_item: { id: '700' } } }, 'monday: add update': { data: { create_update: { id: '1' } } } };

describe('the workflow file', () => {
  it('is up to date with src/lib.js, has no credentials inside and every connection exists', () => {
    const before = readFileSync(join(DIR, 'lead-handoff.json'), 'utf8');
    execFileSync('node', [join(DIR, 'build.mjs')]);
    expect(readFileSync(join(DIR, 'lead-handoff.json'), 'utf8')).toBe(before);
    const w = wf(), names = new Set(w.nodes.map(n => n.name));
    expect(w.nodes.filter(n => n.credentials)).toEqual([]);
    expect(before).not.toMatch(/eyJhbGci|Bearer /);
    for (const [from, c] of Object.entries(w.connections)) { expect(names.has(from)).toBe(true); for (const o of c.main) for (const t of o) expect(names.has(t.node)).toBe(true); }
    const monday = w.nodes.filter(n => n.type === 'n8n-nodes-base.httpRequest');
    expect(monday.map(n => n.parameters.nodeCredentialType)).toEqual(monday.map(() => 'mondayComApi'));
    expect(w.nodes.find(n => n.type === 'n8n-nodes-base.webhook')!.parameters).toMatchObject({ httpMethod: 'POST', responseMode: 'responseNode' });
  });
});

describe('names compared normalized', () => {
  it.each([
    ['1234 Linda Vista Avenue', '1234 linda vista ave, Altadena, CA 91001', true],
    ['55 W  Mariposa St.', '55 w mariposa street', true],
    ['10 Oak Dr', '10 OAK DRIVE, Pasadena', true],
    ['8 Elm Pl', '8 Elm Place', true],
    ['7 Fair Oaks Blvd', '7 fair oaks boulevard', true],
    ['3 Hill Rd', '3 Hill Road', true],
    ['1234 Linda Vista Ave', '1235 Linda Vista Ave', false],
    ['12 Main St', '12 Main St Unit B', false],
  ])('%s ~ %s: %s', (a, b, same) => expect(L.sameProperty(a, b)).toBe(same));
});

describe('the workflow, step by step', () => {
  it('a wrong or missing secret answers 401 and calls nothing', () => {
    const r = run(req(lead(), 'nope'), {});
    expect(r).toMatchObject({ node: 'Respond error', code: 401, body: { status: 'error', message: 'Invalid secret' } });
    expect(r.calls).toEqual([]);
    expect(run({ headers: {}, body: lead() }, {}).code).toBe(401);
    // the placeholder never works as a secret
    expect(run(req(lead(), 'PASTE_THE_SHARED_SECRET_HERE'), {}, 'PASTE_THE_SHARED_SECRET_HERE').code).toBe(401);
  });

  it('a deal with the same property name: nothing is created, skipped with its id', () => {
    const r = run(req(lead()), { 'monday: find deal': { data: page('deals', [{ id: '555', name: '1234 Linda Vista Ave, Altadena, CA 91001' }]) } });
    expect(r).toMatchObject({ node: 'Respond skipped', code: 200, body: { status: 'skipped', deal_id: '555' } });
    expect(r.calls.map(c => c.node)).toEqual(['monday: find deal']);
    expect(r.calls[0].body.query).toContain('"1234"');
  });

  it('new contact: created as Design/Build with phone, property location and email, then the deal related to it', () => {
    const r = run(req(lead()), { 'monday: find deal': { data: page('deals', [{ id: '1', name: '12345 Other St' }]) }, 'monday: find contact': { data: { ...page('byPhone', []), ...page('byEmail', []) } }, ...created });
    expect(r).toMatchObject({ node: 'Respond created', code: 200, body: { status: 'created', deal_id: '700', contact_id: '900' } });
    expect(r.calls.map(c => c.node)).toEqual(['monday: find deal', 'monday: find contact', 'monday: create contact', 'monday: create deal', 'monday: add update']);
    const [, find, contact, deal, update] = r.calls;
    expect(find.body.query).toContain('byPhone'); expect(find.body.query).toContain('"3105550142"'); expect(find.body.query).toContain('byEmail'); expect(find.body.query).not.toContain('byName');
    expect(contact.body.variables).toMatchObject({ board: '9964254211', name: 'Linda Navarro' });
    expect(JSON.parse(String(contact.body.variables!.cols))).toEqual({
      status: { label: 'Design/Build' }, text_mkwfaezg: '1234 Linda Vista Avenue, Altadena, CA 91001', text_mkw92gy5: 'Linda', text_mkw91tsd: 'Navarro',
      contact_phone: { phone: '13105550142', countryShortName: 'US' }, contact_email: { email: 'linda@example.com', text: 'linda@example.com' },
    });
    expect(deal.body.variables).toMatchObject({ board: '9964253906', name: '1234 Linda Vista Avenue' });
    expect(JSON.parse(String(deal.body.variables!.cols))).toEqual({
      deal_stage: { label: 'Deal Qualification' }, dropdown_mkxxjfd1: { labels: ['Cold Call'] }, dropdown_mm89gb6s: { labels: ['Maya Torres'] }, deal_contact: { item_ids: [900] }, date_mm153xqx: { date: '2026-11-27' },
    });
    expect(deal.body.query).toContain('create_labels_if_missing: true'); // the rep's name may be new in the dropdown
    expect(update.body.variables!.item).toBe('700');
    expect(String(update.body.variables!.body).split('<br>')).toEqual([
      'New Inquiry | Cold Call — Call Outreach app (Nov 27, 2026, 10:05 AM PT)',
      'Sales Rep: Maya Torres', 'Lead: Linda Navarro', 'Outcome: Interested', 'Address: 1234 Linda Vista Avenue, Altadena, CA 91001',
      'Phone: +13105550142', 'Email: linda@example.com',
      'Notes: Nov 27, 2026, 10:05 AM, Maya Torres, Interested: Wants to rebuild in spring',
      'Nov 20, 2026, 9:00 AM, Daniel Brooks, Call Back: Call after 5',
      'Contact in the app: https://outreach.example/properties/P-1001#ct=C-5001',
    ]);
  });

  it('a contact found by phone is reused as it is: only the deal is created, related to it', () => {
    const r = run(req(lead()), { 'monday: find contact': { data: { ...page('byPhone', [contactItem('321', 'L. Navarro', '13105550142')]), ...page('byEmail', []) } }, ...created });
    expect(r.body).toEqual({ status: 'created', deal_id: '700', contact_id: '321' });
    expect(r.calls.map(c => c.node)).toEqual(['monday: find deal', 'monday: find contact', 'monday: create deal', 'monday: add update']);
    expect(JSON.parse(String(r.calls[2].body.variables!.cols)).deal_contact).toEqual({ item_ids: [321] });
  });

  it('by email when no phone matches; by name only when the lead has neither', () => {
    const byEmail = run(req(lead()), { 'monday: find contact': { data: { ...page('byPhone', [contactItem('1', 'X', '19995550000')]), ...page('byEmail', [contactItem('44', 'Linda N', '', 'LINDA@example.com')]) } }, ...created });
    expect(byEmail.body.contact_id).toBe('44');
    const noIds = lead({ phones: [], email: null });
    const byName = run(req(noIds), { 'monday: find contact': { data: page('byName', [contactItem('9', 'Linda  navarro')]) }, ...created });
    expect(byName.calls[1].body.query).toContain('byName');
    expect(byName.calls[1].body.query).not.toContain('byPhone');
    expect(byName.body.contact_id).toBe('9');
  });

  it('dry_run: searches, creates nothing, answers what it would do', () => {
    const r = run(req(lead({ dry_run: true })), { 'monday: find contact': { data: { ...page('byPhone', []), ...page('byEmail', []) } } });
    expect(r.node).toBe('Respond dry run');
    expect(r.calls.map(c => c.node)).toEqual(['monday: find deal', 'monday: find contact']);
    expect(r.body).toMatchObject({ status: 'dry_run', deal: { action: 'create', name: '1234 Linda Vista Avenue' }, contact: { action: 'create', name: 'Linda Navarro' } });
    const reuse = run(req(lead({ dry_run: true })), { 'monday: find contact': { data: page('byPhone', [contactItem('321', 'L', '+13105550142')]) } });
    expect(reuse.body.contact).toEqual({ action: 'reuse', id: '321', name: 'L', found_by: 'phone' });
  });

  it('a failing step answers an error with that step', () => {
    const http = run(req(lead()), { 'monday: find deal': { throw: 'ECONNRESET' } });
    expect(http).toMatchObject({ node: 'Respond error', code: 500, body: { status: 'error', step: 'monday: find deal', message: 'ECONNRESET' } });
    const gql = run(req(lead()), { 'monday: find contact': { errors: [{ message: 'Column not found' }] } });
    expect(gql.body).toMatchObject({ status: 'error', step: 'Pick contact', message: 'Column not found' });
    const update = run(req(lead()), { 'monday: find contact': { data: {} }, ...created, 'monday: add update': { errors: [{ message: 'boom' }] } });
    expect(update.body).toMatchObject({ status: 'error', step: 'Result' });
    expect(String(update.body.message)).toContain('700');
  });
});
