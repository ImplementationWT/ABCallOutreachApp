/* Builds the workflows to import in n8n: lead-handoff.json (from src/lib.js) and daily-jobs.json.
 *   node integrations/n8n/build.mjs
 * The Code nodes carry src/lib.js and a few lines each. The monday nodes are HTTP Request nodes with
 * the "monday.com API" credential type and NO credential inside: you pick it when you import. */
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const lib = readFileSync(join(here, 'src/lib.js'), 'utf8').replace(/\r\n/g, '\n').replace(/^export /gm, '');
const code = body => `${lib}\n// ----- This node -----\n${body.trim()}\n`;

let x = 0;
const node = (name, type, typeVersion, parameters, extra = {}) => ({ parameters, id: `lead-handoff-${String(++x).padStart(2, '0')}`, name, type, typeVersion, position: [0, 0], ...extra });
const codeNode = (name, body) => node(name, 'n8n-nodes-base.code', 2, { jsCode: code(body) }, { onError: 'continueErrorOutput' });
const monday = (name, bodyExpr) => node(name, 'n8n-nodes-base.httpRequest', 4.2, {
  method: 'POST',
  url: 'https://api.monday.com/v2',
  authentication: 'predefinedCredentialType',
  nodeCredentialType: 'mondayComApi',
  sendHeaders: true,
  headerParameters: { parameters: [{ name: 'API-Version', value: '2024-10' }] },
  sendBody: true,
  specifyBody: 'json',
  jsonBody: `={{ JSON.stringify(${bodyExpr}) }}`,
  options: { timeout: 30000 },
}, { onError: 'continueErrorOutput' });
const iff = (name, expr) => node(name, 'n8n-nodes-base.if', 2, {
  conditions: {
    options: { caseSensitive: true, leftValue: '', typeValidation: 'loose' },
    conditions: [{ id: `${name}-c`, leftValue: `={{ ${expr} }}`, rightValue: '', operator: { type: 'boolean', operation: 'true', singleValue: true } }],
    combinator: 'and',
  },
  looseTypeValidation: true,
  options: {},
});
const respond = (name, bodyExpr, codeExpr = '200') => node(name, 'n8n-nodes-base.respondToWebhook', 1.1, { respondWith: 'json', responseBody: `={{ ${bodyExpr} }}`, options: { responseCode: `={{ ${codeExpr} }}` } });

const nodes = [
  node('Lead from the app', 'n8n-nodes-base.webhook', 2, { httpMethod: 'POST', path: 'call-outreach-lead', responseMode: 'responseNode', options: {} }, { webhookId: '6b0f9a52-3c2e-4d8e-9a51-1f0c2b7d4e10' }),
  codeNode('Check request', `
// Paste here the same value as N8N_LEAD_WEBHOOK_SECRET in the app (docs/paso-a-ventas-n8n.md).
const SECRET = 'PASTE_THE_SHARED_SECRET_HERE';
const r = checkRequest($input.first().json, SECRET);
return [{ json: r.ok ? { ok: true, lead: r.lead, search: dealSearch(r.lead) } : r }];`),
  iff('Request ok?', '$json.ok === true'),
  monday('monday: find deal', '$json.search'),
  codeNode('Match deal', `
const lead = $('Check request').first().json.lead;
const res = $input.first().json;
const err = mondayErrors(res);
if (err) throw new Error(err);
const deal = matchDeal(res, lead);
return [{ json: { found: !!deal, response: deal ? { status: 'skipped', deal_id: deal.id, deal_name: deal.name, dry_run: lead.dry_run } : null, search: contactSearch(lead) } }];`),
  iff('Deal exists?', '$json.found === true'),
  monday('monday: find contact', '$json.search'),
  codeNode('Pick contact', `
const lead = $('Check request').first().json.lead;
const res = $input.first().json;
const err = mondayErrors(res);
if (err) throw new Error(err);
const contact = matchContact(res, lead);
return [{ json: { contact, isNew: !contact, dry_run: lead.dry_run, plan: dryRunPlan(lead, contact), create: contact ? null : createContact(lead) } }];`),
  iff('Dry run?', '$json.dry_run === true'),
  iff('New contact?', '$json.isNew === true'),
  monday('monday: create contact', '$json.create'),
  codeNode('Build deal', `
const lead = $('Check request').first().json.lead;
const picked = $('Pick contact').first().json;
let contactId = picked.contact ? picked.contact.id : null;
if (!contactId) {
  const res = $input.first().json;
  const err = mondayErrors(res);
  if (err) throw new Error(err);
  contactId = res.data && res.data.create_item && res.data.create_item.id;
  if (!contactId) throw new Error('monday did not return the id of the new contact');
}
return [{ json: { contact_id: String(contactId), body: createDeal(lead, contactId) } }];`),
  monday('monday: create deal', '$json.body'),
  codeNode('Build update', `
const lead = $('Check request').first().json.lead;
const res = $input.first().json;
const err = mondayErrors(res);
if (err) throw new Error(err);
const dealId = res.data && res.data.create_item && res.data.create_item.id;
if (!dealId) throw new Error('monday did not return the id of the new deal');
return [{ json: { deal_id: String(dealId), contact_id: $('Build deal').first().json.contact_id, body: createUpdate(lead, dealId) } }];`),
  monday('monday: add update', '$json.body'),
  codeNode('Result', `
const res = $input.first().json;
const err = mondayErrors(res);
const done = $('Build update').first().json;
if (err) throw new Error('The deal ' + done.deal_id + ' was created, but its update failed: ' + err);
return [{ json: { status: 'created', deal_id: done.deal_id, contact_id: done.contact_id } }];`),
  respond('Respond created', '$json'),
  respond('Respond skipped', '$json.response'),
  respond('Respond dry run', '$json.plan'),
  node('Error details', 'n8n-nodes-base.code', 2, { jsCode: `// The step that failed is the node this error came from.
const j = $input.first().json;
const e = j.error;
const message = typeof e === 'string' ? e : (e && (e.message || e.description)) || JSON.stringify(e || j).slice(0, 300);
return [{ json: { http: 500, body: { status: 'error', step: (typeof $prevNode !== 'undefined' && $prevNode.name) || 'unknown', message } } }];
` }),
  respond('Respond error', '$json.body', '$json.http'),
];

// Layout, left to right
const pos = {
  'Lead from the app': [0, 300], 'Check request': [220, 300], 'Request ok?': [440, 300], 'monday: find deal': [660, 200], 'Match deal': [880, 200], 'Deal exists?': [1100, 200],
  'Respond skipped': [1320, 40], 'monday: find contact': [1320, 260], 'Pick contact': [1540, 260], 'Dry run?': [1760, 260], 'Respond dry run': [1980, 120], 'New contact?': [1980, 360],
  'monday: create contact': [2200, 300], 'Build deal': [2420, 400], 'monday: create deal': [2640, 400], 'Build update': [2860, 400], 'monday: add update': [3080, 400], 'Result': [3300, 400],
  'Respond created': [3520, 400], 'Error details': [1760, 720], 'Respond error': [1980, 720],
};
for (const n of nodes) n.position = pos[n.name];

const C = (...outs) => ({ main: outs.map(o => (o ? [{ node: o, type: 'main', index: 0 }] : [])) });
const ERR = 'Error details';
const connections = {
  'Lead from the app': C('Check request'),
  'Check request': C('Request ok?', ERR),
  'Request ok?': C('monday: find deal', 'Respond error'),
  'monday: find deal': C('Match deal', ERR),
  'Match deal': C('Deal exists?', ERR),
  'Deal exists?': C('Respond skipped', 'monday: find contact'),
  'monday: find contact': C('Pick contact', ERR),
  'Pick contact': C('Dry run?', ERR),
  'Dry run?': C('Respond dry run', 'New contact?'),
  'New contact?': C('monday: create contact', 'Build deal'),
  'monday: create contact': C('Build deal', ERR),
  'Build deal': C('monday: create deal', ERR),
  'monday: create deal': C('Build update', ERR),
  'Build update': C('monday: add update', ERR),
  'monday: add update': C('Result', ERR),
  'Result': C('Respond created', ERR),
  'Error details': C('Respond error'),
};

const wf = {
  name: 'Call Outreach: lead to monday deal',
  nodes,
  connections,
  active: false,
  settings: { executionOrder: 'v1' },
  meta: { templateCredsSetupCompleted: false },
  tags: [],
};
writeFileSync(join(here, 'lead-handoff.json'), JSON.stringify(wf, null, 2) + '\n');
console.log(`lead-handoff.json: ${nodes.length} nodes`);

/* ----- daily-jobs.json: the two daily emails and the reading of monday -----
 * Each schedule asks the app for its job (POST /api/jobs); the app decides and prepares, n8n only
 * sends. Pacific time (the workflow's time zone), Monday to Saturday like the calling hours. */
x = 0;
const job = (name, type, typeVersion, parameters, position) => ({ parameters, id: `daily-jobs-${String(++x).padStart(2, '0')}`, name, type, typeVersion, position });
const at = (name, expression, y) => job(name, 'n8n-nodes-base.scheduleTrigger', 1.2, { rule: { interval: [{ field: 'cronExpression', expression }] } }, [0, y]);
const askApp = (name, kind, y) => job(name, 'n8n-nodes-base.httpRequest', 4.2, {
  method: 'POST', url: 'https://outreach.arzumanbrothers.com/api/jobs',
  sendHeaders: true, headerParameters: { parameters: [{ name: 'X-Webhook-Secret', value: 'PASTE_THE_SHARED_SECRET_HERE' }] },
  sendBody: true, specifyBody: 'json', jsonBody: JSON.stringify({ kind }), options: { timeout: 120000 },
}, [240, y]);
const daily = {
  name: 'Call Outreach: daily emails and monday check',
  nodes: [
    at('7:30 AM', '30 7 * * 1-6', 0), askApp('App: call lists', 'lists', 0),
    at('7:00 PM', '0 19 * * 1-6', 200), askApp('App: daily summary', 'summary', 200),
    at('Every hour', '0 5-19 * * 1-6', 400), askApp('App: check monday', 'monday', 400),
    job('One item per email', 'n8n-nodes-base.code', 2, { jsCode: 'return ($input.first().json.emails || []).map(e => ({ json: e }));' }, [480, 100]),
    job('Send email', 'n8n-nodes-base.emailSend', 2.1, { fromEmail: 'PASTE_THE_SENDER_HERE', toEmail: '={{ $json.to }}', subject: '={{ $json.subject }}', emailFormat: 'html', html: '={{ $json.html }}', options: { appendAttribution: false } }, [720, 100]),
  ],
  connections: {
    '7:30 AM': C('App: call lists'), '7:00 PM': C('App: daily summary'), 'Every hour': C('App: check monday'),
    'App: call lists': C('One item per email'), 'App: daily summary': C('One item per email'), 'One item per email': C('Send email'),
  },
  active: false,
  settings: { executionOrder: 'v1', timezone: 'America/Los_Angeles' },
  meta: { templateCredsSetupCompleted: false },
  tags: [],
};
writeFileSync(join(here, 'daily-jobs.json'), JSON.stringify(daily, null, 2) + '\n');
console.log(`daily-jobs.json: ${daily.nodes.length} nodes`);
