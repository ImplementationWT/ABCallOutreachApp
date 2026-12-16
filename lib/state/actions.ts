'use client';
/* The artifact's action maps, same names:
 *   A  click actions (data-act)        IN  input handlers (data-in)
 *   PK picker definitions               DK  date field callbacks
 * Sections follow artifact/app.html: GENERIC ACTIONS, SIGN IN, REP WORKSPACE, OUTREACH MANAGER,
 * PROPERTIES, DATA, SIDEBAR PAGES, WALKTHROUGH, EVENTS.
 */
import type React from 'react';
import {
  AUDIENCES, C, CAMPS, CFG, DAY, DEFAULT_ORDER, EMAIL, FIELDS, OPS, audBy, audienceError, initiatives, mailRules, newAudKey, newProfile, profileAuds, profileError, type Cond, type RepProfile,
  OUT, P, isLeadOut, isNoOut, PROPS, REPS, T0, TODAY,
  campName, campsOf, newCampKey, ctByName, ctsOf, fmtWD, isFinal, isoT, nowT, openOf,
  startDay, syncLog, D, addDays, iso, pacificDay, applyContactEdit, ctModal, nameOf, type CtPhone, type PhoneSt, type RepKey,} from '@/lib/domain';
import { TOUR } from '@/lib/domain/tour';
import { go, openProp } from './navigation';
import { queueSort } from './rep';
import { APPS, PAGE_SIZES, S, bump, store, toast, type AppKey, type ViewKey } from './store';
import { can } from './auth';
import { allocate, loadState, work } from './persist';
import { isLocked, type Perm } from '@/lib/auth/roles';

type Fn = (v: string, el?: HTMLElement, e?: React.SyntheticEvent | Event) => unknown;
export const A: Record<string, Fn> = {};
export const IN: Record<string, (v: string, k: string) => void> = {};
export type PickOpt = { v: string; l: string; d?: string; g?: string };
export const PK: Record<string, { opts: PickOpt[]; onSet: (v: string) => void }> = {};
export const DK: Record<string, (v: string) => void> = {};
/** Called while rendering a picker or a date field, like picker()/datef() did in the artifact. */
export const registerPick = (k: string, d: { opts: PickOpt[]; onSet: (v: string) => void }) => { PK[k] = d; };
export const registerDate = (k: string, fn: (v: string) => void) => { DK[k] = fn; };

/* ===== EVENTS: dispatch ===== */
const KEEP_POP = ['pick', 'cal', 'calnav', 'pickset', 'calpick'];
/** Actions that need a permission (the server checks the same when saving). */
const NEED: Record<string, Perm> = {
  newcamp: 'mgr.manage', ncsave: 'mgr.manage', camppause: 'mgr.manage', campedit: 'mgr.manage', campresume: 'mgr.manage', campend: 'mgr.manage', campenddone: 'mgr.manage', reassign: 'mgr.manage', radone: 'mgr.manage', cfgset: 'mgr.manage', newaud: 'mgr.manage', audedit: 'mgr.manage', audsave: 'mgr.manage', iniedit: 'mgr.manage', inisave: 'mgr.manage', profedit: 'mgr.manage', profsave: 'mgr.manage', mailset: 'mgr.manage', handoffretry: 'mgr.manage',
  reopen: 'prp.edit', ctsave: 'prp.edit', ctphadd: 'prp.edit', ctphdel: 'prp.edit', viewas: 'mgr.view', replist: 'mgr.view',
};
export const denied = () => toast('You do not have permission for this');
export function dispatch(act: string, v?: string, el?: HTMLElement, e?: React.SyntheticEvent | Event) {
  const fn = A[act];
  if (!fn) { console.warn('No action', act); return; }
  if (S.pop && !KEEP_POP.includes(act)) S.pop = null;
  if (NEED[act] && !can(NEED[act])) { denied(); bump(); return; }
  // Locked apps (Calling and AI): no way in, from any button or link
  if (act === 'view' && v && isLocked(v.split('|')[0])) { toast('Calling and AI is locked for now'); bump(); return; }
  const r = fn(v as string, el, e);
  if (r !== false || act === 'pick' || act === 'cal' || act === 'calnav') bump();
}
/** Props for a clickable element: <button {...on('qsel', c.k)}>. Keeps data-act/data-v as in the artifact. */
export const on = (act: string, v?: string | number) => ({
  'data-act': act,
  'data-v': v == null ? undefined : String(v),
  onClick: (e: React.MouseEvent<HTMLElement>) => {
    const el = e.currentTarget;
    e.stopPropagation(); // the artifact dispatched only the closest [data-act]
    if ((el as HTMLButtonElement).disabled || el.getAttribute('aria-disabled') === 'true') return;
    if (el.tagName === 'A') e.preventDefault();
    dispatch(act, v == null ? undefined : String(v), el, e);
  },
});
/** Props for an input: <input {...inp('srch.pool')}>. Bumps only where the artifact re-rendered. */
const RERENDER_IN = ['srch', 'popq', 'ran', 'ncgoal', 'ncname', 'audtxt', 'audval', 'prof'];
export const inp = (spec: string) => ({
  'data-in': spec,
  onInput: (e: React.FormEvent<HTMLInputElement | HTMLTextAreaElement>) => {
    const [n, ...rest] = spec.split('.');
    const fn = IN[n];
    if (!fn) return;
    fn(e.currentTarget.value, rest.join('.'));
    if (RERENDER_IN.includes(n)) bump();
  },
});

/* ===== GENERIC ACTIONS ===== */
A.view = v => { S.view = v as ViewKey; S.top = true; };
A.filt = v => { const [k, val] = v.split('|'); S.f[k] = val; firstPages(); };
A.mclose = () => { S.modal = null; };
A.mscrim = (v, t, e) => { if (e && e.target === t) S.modal = null; else return false; };
A.theme = () => {
  const cur = document.documentElement.dataset.theme || (matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light');
  const nx = cur === 'dark' ? 'light' : 'dark';
  document.documentElement.dataset.theme = nx; store.set('theme', nx);
};
A.pick = (v, t) => { const r = t!.getBoundingClientRect(); S.pop = { t: 'pick', key: v, x: r.left, y: r.bottom + 4, q: '', kb: 0 }; return false; };
A.pickset = v => { const d = S.pop && PK[S.pop.key]; S.pop = null; if (d) d.onSet(v); };
A.cal = (v, t) => { const r = t!.getBoundingClientRect(); const cur = t!.dataset.d; S.pop = { t: 'cal', key: v, x: r.left, y: Math.max(8, r.top - 372), m: cur ? D(cur)! : new Date(T0), sel: cur }; return false; };
A.calnav = v => { if (S.pop?.t !== 'cal') return false; const m = new Date(S.pop.m); m.setMonth(m.getMonth() + Number(v)); S.pop.m = m; return false; };
A.calpick = v => { const fn = S.pop && DK[S.pop.key]; S.pop = null; if (fn) fn(v); };
A.nop = () => false;
A.account = () => { S.modal = { k: 'account' }; };
/* The avatar: the artifact's "Switch user" went to the demo's user picker; with the real login it opens Account
 * (change password, log out). A manager opens a rep's list with "Open as" in The day by rep. */
A.signout = () => { S.modal = { k: 'account' }; };
A.openprop = v => { openProp(v); };
IN.popq = v => { if (S.pop?.t === 'pick') { S.pop.q = v; S.pop.kb = 0; } };

/* ===== REP WORKSPACE ===== */
/* Start Workday: the server starts the day and, if the list is empty, allocates the first batch. */
A.startday = () => {
  if (S.loadingMore) return false;
  S.loadingMore = true;
  void startWorkday(S.user).finally(() => { S.loadingMore = false; bump(); });
};
async function startWorkday(u: RepKey) {
  const r = await allocate({ kind: 'start', rep: u });
  if (!r) { toast('Could not reach the server. Try again'); return; }
  await loadState(true);
  const first = openOf(u).sort(queueSort)[0];
  S.sel[u] = first ? first.k : null;
  toast(DAY[u].list.length ? `Workday started: ${DAY[u].list.length} contacts for today` : 'Workday started. No eligible contacts in your campaign today');
}
A.reopenday = () => { void serverAct({ action: 'reopenday', rep: S.user }); return false; };
/** Runs a server action (lib/db/work.ts), reloads the data and calls `then` with the answer. */
async function serverAct(body: Record<string, unknown>, then?: (r: Record<string, unknown>) => void, url?: string) {
  if (S.loadingMore) return;
  S.loadingMore = true; bump();
  try {
    const r = await work(body, url);
    if (r.error) { toast(r.error); return; }
    await loadState(true);
    then?.(r);
  } finally { S.loadingMore = false; bump(); }
}
A.qsel = v => { S.sel[S.user] = v; };
/* Request more: the server allocates (lib/db/allocate.ts), so two reps never get the same contact;
 * then the data is reloaded with every other rep's reservations. */
A.reqmore = () => {
  if (S.loadingMore) return false;
  S.loadingMore = true;
  void reqMore(S.user).finally(() => { S.loadingMore = false; bump(); });
};
async function reqMore(u: RepKey) {
  const r = await allocate({ kind: 'more', rep: u });
  if (!r) { toast('Could not reach the server. Try again'); return; }
  if (!r.ok) { const n = r.n!; toast(`${n} contact${n > 1 ? 's' : ''} still need${n > 1 ? '' : 's'} a result before you get more`); return; }
  await loadState(true);
  if (!r.n && r.cap) { toast(`You reached your daily capacity of ${r.cap} contacts`); bump(); return; }
  if (!r.n) { toast('No more eligible contacts in your campaign today'); bump(); return; }
  const first = openOf(u).sort(queueSort)[0];
  S.sel[u] = first ? first.k : S.sel[u];
  toast(`Checked: every contact documented. ${r.n} more contacts added to your list`);
  bump();
}
A.endday = () => { void serverAct({ action: 'endday', rep: S.user }, r => { const n = Number(r.n); toast(n ? `${n} contacts not called went back to the pool` : 'Workday ended'); }); return false; };
A.dial = v => { const [k, i] = v.split('|'); const c = C(k); c.calling = isoT(nowT()); c.callPh = Number(i); };
/* One number of the contact is wrong: the server marks only that one and the contact stays in the list. */
A.phbad = v => {
  const [k, i] = v.split('|'), c = C(k), n = Number(i);
  void serverAct({ action: 'badphone', rep: S.user, ct: k, ph: n, dialed: !!c.calling && c.callPh === n }, r => toast(`${r.n} marked wrong. The contact stays in your list with the other numbers`));
  return false;
};
A.setout = v => { const [k, o] = v.split('|'); const dr = S.draft[k]; dr.out = dr.out === o ? null : o; if (OUT[o]?.needsFollowUp && !dr.fu) dr.fu = null; };
IN.note = (v, k) => { S.draft[k].note = v; };
A.togscript = () => { S.f.script = !S.f.script; };
/* Save and next: the result is saved by the server (POST /api/work), which checks the contact is in
 * the rep's list; then the data is reloaded. */
A.saveout = v => {
  const u = S.user, dr = S.draft[v];
  if (!dr || !dr.out || S.loadingMore) return false;
  void serverAct({ action: 'save', rep: u, ct: v, out: dr.out, note: dr.note, fu: dr.fu && dr.fuT ? `${dr.fu}T${dr.fuT}` : null, key: dr.key, ph: C(v).callPh ?? null }, () => savedToast(u, v));
  return false;
};
function savedToast(u: RepKey, v: string) {
  delete S.draft[v];
  const nx = openOf(u).sort(queueSort)[0];
  S.sel[u] = nx ? nx.k : v;
  const c = C(v);
  toast(isLeadOut(c.out) ? `${c.n}: handed to AB sales as a Potential Lead` : isNoOut(c.out) ? `${c.n}: ${c.out}. Other contacts at the property removed` : `${c.n}: ${c.out} saved${c.nextAt ? ', back ' + fmtWD(c.nextAt) : ''}`);
}

/* ===== OUTREACH MANAGER ===== */
A.replist = v => { S.modal = { k: 'replist', r: v }; };
A.viewas = v => { S.user = v as RepKey; go('rep', 'today'); };
A.reassign = v => {
  const r = v as RepKey, mine = campsOf(r);
  const shared = (x: RepKey) => Number(campsOf(x).some(c => mine.includes(c)));
  const others = REPS.filter(x => x !== r && DAY[x]?.st !== 'off').sort((a, b) => shared(b) - shared(a));
  S.modal = { k: 'reassign', r, to: others[0], n: Math.ceil(openOf(r).length / 2) };
};
A.rato = v => { S.modal!.to = v; };
IN.ran = v => { S.modal!.n = Math.max(0, Number(v) || 0); };
/* Reassign: done by the server (lib/db/work.ts), so the lists stay consistent with every rep's. */
A.radone = () => {
  const m = S.modal!, from = m.r as RepKey, to = m.to as RepKey;
  void serverAct({ action: 'reassign', rep: from, to, n: m.n }, r => { S.modal = null; toast(`${r.n} contacts moved to ${nameOf(to)}`); });
  return false;
};
IN.srch = (v, k) => { S.srch[k] = v; firstPages(); };
/* Tables: page (‹ ›) and rows per page (20, 30 or 50). A new filter or search goes back to page 1. */
const firstPages = () => { for (const k of Object.keys(S.pg)) S.pg[k].i = 0; };
A.pgo = v => { const [k, i] = v.split('|'); (S.pg[k] ||= { i: 0, n: PAGE_SIZES[0] }).i = Math.max(0, Number(i) || 0); };
A.pgn = v => { const [k, n] = v.split('|'); S.pg[k] = { i: 0, n: PAGE_SIZES.includes(Number(n)) ? Number(n) : PAGE_SIZES[0] }; };
/* A new campaign starts with every active rep: the manager takes out who should not work it. */
A.newcamp = () => { S.modal = { k: 'newcamp', n: '', auds: AUDIENCES.filter(a => a.active).slice(0, 1).map(a => a.k), reps: [...REPS], goal: 1 }; };
/* Edit a campaign that is not ended: name, audiences, reps and goal (the same form as New campaign). */
A.campedit = v => { const c = CAMPS.find(x => x.k === v); if (!c || c.status === 'ended') return; S.modal = { k: 'newcamp', edit: c.k, n: c.n || '', auds: [...c.auds], reps: [...c.reps], goal: c.goal }; };
A.ncaud = v => { const a: string[] = S.modal!.auds; S.modal!.auds = a.includes(v) ? a.filter(x => x !== v) : a.concat(v); };
A.ncrep = v => { const a: string[] = S.modal!.reps; S.modal!.reps = a.includes(v) ? a.filter(x => x !== v) : a.concat(v); };
IN.ncgoal = v => { S.modal!.goal = Number(v) || 0; };
IN.ncname = v => { S.modal!.n = v.slice(0, 80); };
/* A campaign is permanent: active from now until it is paused or ended (the next allocation uses it). */
A.ncsave = () => {
  const m = S.modal!;
  if (m.edit) {
    const c = CAMPS.find(x => x.k === m.edit);
    S.modal = null;
    if (!c) return;
    c.n = String(m.n || '').trim() || undefined; c.auds = m.auds; c.reps = m.reps; c.goal = m.goal;
    toast(`${campName(c)} saved. The next allocation uses it`);
    return;
  }
  const c = { k: newCampKey(), n: String(m.n || '').trim() || undefined, status: 'active' as const, auds: m.auds, reps: m.reps, goal: m.goal, created: TODAY, since: null };
  CAMPS.push(c);
  S.modal = null; toast(`Campaign created: ${campName(c)} is active. The next allocation uses it`);
};
/* Pause, resume or end a campaign. Pausing or ending stops new assignments of its contacts; the
 * history (calls, follow-ups) is kept. Ending is final. */
const campBy = (k: string) => CAMPS.find(c => c.k === k);
A.camppause = v => { const c = campBy(v); if (!c || c.status !== 'active') return; c.status = 'paused'; c.since = TODAY; toast(`${campName(c)} paused: no new assignments until it is resumed`); };
A.campresume = v => { const c = campBy(v); if (!c || c.status !== 'paused') return; c.status = 'active'; c.since = TODAY; toast(`${campName(c)} is active again`); };
A.campend = v => { S.modal = { k: 'endcamp', c: v }; };
A.campenddone = () => { const c = campBy(S.modal!.c); S.modal = null; if (!c || c.status === 'ended') return; c.status = 'ended'; c.since = TODAY; toast(`${campName(c)} ended. Its history is kept`); };
/* ----- Audiences and initiatives (Campaign Management) ----- */
const firstCond = (): Cond => ({ f: 'zone', op: 'is', v: [] });
const audForm = (x: Record<string, unknown>) => { S.modal = { k: 'aud', ver: 0, n: '', ini: initiatives()[0] ?? '', any: [[firstCond()]], order: [...DEFAULT_ORDER], script: '', offer: '', active: true, ...x }; };
A.newaud = () => audForm({});
A.audedit = v => { const a = audBy(v); if (a) { const { k, ...x } = structuredClone(a); audForm({ ...x, edit: k }); } };
/** "group|condition|value": the condition, and the value. */
const condAt = (v: string): [Cond, string] => { const [g, i, ...rest] = v.split('|'); return [S.modal!.any[Number(g)][Number(i)], rest.join('|')]; };
A.audfield = v => { const [x, f] = condAt(v); x.f = f; x.op = OPS[FIELDS[f].t][0][0]; x.v = []; };
A.audop = v => { const [x, op] = condAt(v); x.op = op; if (FIELDS[x.f].t !== 'opt') x.v = []; };
A.audopt = v => { const [x, o] = condAt(v); x.v = x.v.includes(o) ? x.v.filter(y => y !== o) : [...x.v, o]; };
IN.audval = (v, k) => { const [g, i] = k.split('.').map(Number); (S.modal!.any as Cond[][])[g][i].v = v.trim() ? [v.trim()] : []; };
IN.audtxt = (v, k) => { S.modal![k] = v; };
A.audini = v => { S.modal!.ini = v.slice(2); };
A.audact = v => { S.modal!.active = v === '1'; };
A.audaddc = v => { S.modal!.any[Number(v)].push(firstCond()); };
A.audaddg = () => { S.modal!.any.push([firstCond()]); };
A.auddelc = v => {
  const [g, i] = v.split('|').map(Number), any = S.modal!.any as Cond[][];
  any[g].splice(i, 1);
  if (!any[g].length) { if (any.length > 1) any.splice(g, 1); else any[g].push(firstCond()); }
  S.modal!.ver++;
};
A.audorder = v => { const o = S.modal!.order as string[]; S.modal!.order = o.includes(v) ? o.filter(x => x !== v) : [...o, v]; };
A.audsave = () => {
  const m = S.modal!, a = { n: m.n.trim(), ini: m.ini, any: m.any, order: m.order.length ? m.order : [...DEFAULT_ORDER], script: m.script.trim(), offer: m.offer.trim(), active: m.active };
  const err = audienceError(a);
  if (err) { toast(err); return; }
  const cur = m.edit && audBy(m.edit);
  if (cur) Object.assign(cur, a); else AUDIENCES.push({ k: newAudKey(), ...a });
  S.modal = null; toast(cur ? `${a.n} saved. The next allocation uses it` : `${a.n} created. Add it to a campaign to assign its contacts`);
};
type IniRow = { id: number; o: string; n: string };
A.iniedit = () => { const l = initiatives(); S.modal = { k: 'inis', rows: l.map((n, id): IniRow => ({ id, o: n, n })), seq: l.length }; };
IN.ini = (v, k) => { const r = (S.modal!.rows as IniRow[]).find(x => x.id === Number(k)); if (r) r.n = v; };
A.iniadd = () => { S.modal!.rows.push({ id: S.modal!.seq++, o: '', n: '' }); };
A.inidel = v => { S.modal!.rows = (S.modal!.rows as IniRow[]).filter(r => r.id !== Number(v)); };
A.inisave = () => {
  const rows = (S.modal!.rows as IniRow[]).map(r => ({ ...r, n: r.n.trim() })).filter(r => r.n || r.o);
  if (rows.some(r => !r.n)) { toast('Every initiative needs a name'); return; }
  if (new Set(rows.map(r => r.n.toLowerCase())).size < rows.length) { toast('Two initiatives have the same name'); return; }
  const to = new Map(rows.filter(r => r.o).map(r => [r.o, r.n]));
  for (const a of AUDIENCES) a.ini = to.get(a.ini) ?? a.ini;
  CFG.inis = rows.map(r => r.n);
  S.modal = null; toast('Initiatives saved');
};

/* ----- Assignment by rep, call results and daily emails (Global Assignment Rules) ----- */
A.profedit = v => { const p = CFG.reps?.[v] ?? newProfile(); S.modal = { k: 'prof', r: v, cap: p.cap, batch: p.batch, pct: Object.fromEntries(profileAuds(v).map(a => [a.k, p.pct[a.k] ?? 0])) }; };
IN.prof = (v, k) => { const n = Number(v) || 0, m = S.modal!; if (k.startsWith('pct.')) m.pct[k.slice(4)] = n; else m[k] = n; };
A.profsave = v => {
  const m = S.modal!, p: RepProfile = { cap: m.cap, batch: m.batch, pct: { ...m.pct }, on: v === 'on' }, err = p.on ? profileError(p) : null;
  if (err) { toast(err); return; }
  CFG.reps = { ...CFG.reps, [m.r]: p };
  S.modal = null; toast(p.on ? `Percentages of ${nameOf(m.r)} active. The next allocation uses them` : `Draft saved: ${nameOf(m.r)} follows the common rule`);
};
/** Changes the waiting time of a call result in the catalog (saved by the server, like the rest of it). */
export const setRecall = (name: string, x: { recallDays?: number; calendarDays?: boolean }) => {
  if (!can('mgr.manage')) { denied(); return; }
  void serverAct({ action: 'update', name, ...x }, () => toast(`${name}: waiting time saved`), '/api/outcomes');
};
A.mailset = v => {
  const [k, x] = v.split('|'), m = mailRules();
  if (k === 'summary' && x === '1' && !m.to.length) { toast('Write who gets the summary first'); return; }
  CFG.mail = { ...m, [k]: x === '1' }; toast('Daily emails saved');
};
/* The recipients are saved when the field loses the focus. */
let mailTo: string | null = null;
IN.mailto = v => { mailTo = v; };
A.mailto = () => {
  if (mailTo == null || !can('mgr.manage')) return false;
  const to = [...new Set(mailTo.split(/[,;\s]+/).filter(Boolean))], bad = to.find(x => !EMAIL.test(x));
  if (bad) { toast(`${bad} is not a valid email`); return; }
  const m = mailRules();
  mailTo = null; CFG.mail = { ...m, to, summary: m.summary && to.length > 0 }; toast('Daily emails saved');
};
IN.cfg = (v, k) => {
  if (!can('mgr.manage')) return; CFG[k] = Math.max(0, Number(v) || 0); };
A.cfgset = v => { const [k, val] = v.split('|'); CFG[k] = val === 'true' ? true : val === 'false' ? false : val; toast('Rule saved. The next allocation uses it'); };
/* Reactivate a contact on hold (its rep or an administrator; the server checks it). */
A.reactivate = v => { void serverAct({ action: 'reactivate', ct: v }, () => toast('Contact reactivated: back in the pool')); return false; };
/* Hand-offs to sales: send a lead to monday again (the server sends it to n8n after answering), and
 * reload to see how the sends are going. */
A.handoffretry = v => { void serverAct({ action: 'handoff', ct: v }, () => toast('Sending to monday again')); return false; };
A.syncreload = () => { void loadState(true).then(() => bump()); return false; };

const reportDayOf = () => (S.f.repd as string) || pacificDay();
/* Reports: the day shown, moved one day with ‹ ›, back to today in Pacific time. */
A.repnav = v => { const d = addDays(reportDayOf(), Number(v)); const n = iso(d); if (n > pacificDay()) return false; S.f.repd = n; };
A.repnow = () => { S.f.repd = ''; };

/* ===== PROPERTIES ===== */
A.go_mgr_leads = () => { go('mgr', 'leads'); };
A.reopen = v => { ctsOf(v).forEach(c => { c.stop = null; if (isNoOut(c.out) && !isFinal(c)) c.nextAt = TODAY; }); syncLog('Fire Rebuild Properties', P(v).addr, 'Reopened for outreach by Andrew'); toast('Property reopened: its contacts are eligible again'); };
/* A contact opens in a modal to see it and edit the person: name, role, email and phones (shared by
 * every property the owner has). Saved by the browser like the other edits (persist.ts); prp.edit. */
A.openct = v => { const c = C(v); if (c) S.modal = ctModal(c); };
A.ctopenprop = v => { S.modal = null; openProp(v); };
IN.ct = (v, k) => {
  const m = S.modal; if (m?.k !== 'ctedit') return;
  if (k.startsWith('ph.')) { const p = (m.phones as CtPhone[]).find(x => x.id === Number(k.slice(3))); if (p) p.n = v; }
  else m[k] = v;
};
A.ctrole = v => { if (S.modal?.k === 'ctedit') S.modal.role = v; };
A.ctphst = v => { const [id, st] = v.split('|'); const p = (S.modal?.phones as CtPhone[] | undefined)?.find(x => x.id === Number(id)); if (p) p.st = st as PhoneSt; };
A.ctphadd = () => { const m = S.modal; if (m?.k === 'ctedit') m.phones.push({ id: m.seq++, n: '', st: 'untested' }); };
A.ctphdel = v => { const m = S.modal; if (m?.k === 'ctedit') m.phones = (m.phones as CtPhone[]).filter(x => x.id !== Number(v)); };
A.ctsave = () => {
  const m = S.modal; if (m?.k !== 'ctedit') return;
  const r = applyContactEdit(m.ct, { fn: m.fn, ln: m.ln, role: m.role, other: m.other, email: m.email, phones: m.phones });
  if (typeof r === 'string') { toast(r); return; }
  S.modal = null; toast(`${r.n} saved`);
};

/* ===== DATA ===== */

/* ===== SIDEBAR PAGES ===== */
export const pageAct = (k: AppKey) => 'pg_' + k;
for (const [k] of APPS) A[pageAct(k)] = v => { S.page[k] = v; S.det[k] = null; S.top = true; };

/* ===== WALKTHROUGH ===== */
/* The walkthrough tells the demo's story (lib/domain/tour.ts) with whoever has the contact in their
 * list: no rep is named here. */
const listing = (k: string) => REPS.find(r => DAY[r]?.list.includes(k)) ?? REPS[0];
const ensureRep = (r: RepKey) => { S.user = r; if (DAY[r] && DAY[r].st !== 'started') startDay(r); };
const selRep = (n: string) => { const c = ctByName(n), r = listing(c.k); ensureRep(r); S.sel[r] = c.k; go('rep', 'today'); S.hl = c.k; };
/** The go() of each TOUR step, by index (texts are in lib/domain/tour.ts). */
export const TOUR_GO: (() => void)[] = [
  () => { go('mgr', 'reports'); },
  () => { S.user = REPS[0] ?? ''; go('rep', 'today'); },
  () => { selRep('Laura Whitfield'); },
  () => { selRep('Elena Marsh'); },
  () => { selRep('Michael Brandt'); },
  () => { selRep('Henry Okafor'); },
  () => { go('mgr', 'rules'); },
  () => { /* "What phase 2 adds": Calling and AI is locked, the step is told from where the presenter is */ },
];
export const TOUR_MAS: [string, () => void][] = [
  ['Contacts: why each contact is or is not in today’s lists', () => { S.f.ctf = 'all'; go('prp', 'cts'); }],
  ['Reassign what a rep has not called', () => { go('mgr', 'reports'); A.reassign(REPS[1] ?? REPS[0]); }],
  ['905 Arbolada Way: the property record with its three contacts', () => { openProp(PROPS.find(p => p.addr === '905 Arbolada Way')!.k, 'cts'); }],
  ['New campaign', () => { go('mgr', 'camp'); A.newcamp(''); }],
];
function tourShow(i: number) { S.tour.i = i; S.tour.list = false; S.tour.col = false; S.modal = null; S.pop = null; TOUR_GO[i](); }
A.tour = () => { S.tour.on = !S.tour.on; if (S.tour.on) tourShow(S.tour.i || 0); };
A.tourstep = v => { const n = S.tour.i + Number(v); if (n >= 0 && n < TOUR.length) tourShow(n); };
A.tourto = v => { tourShow(Number(v)); };
A.tourlist = () => { S.tour.list = !S.tour.list; S.tour.col = false; };
A.tourcol = () => { S.tour.col = !S.tour.col; };
A.tourgo = v => { S.tour.list = false; S.tour.col = true; S.modal = null; TOUR_MAS[Number(v)][1](); };
