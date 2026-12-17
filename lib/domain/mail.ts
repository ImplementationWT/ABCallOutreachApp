/* ===== DAILY EMAILS ===== (agreed with Andrew on Nov 26, 2026)
 * The 7:00 PM summary for management (Calls Made, Connects and New Leads) and each rep's 7:30 AM list,
 * in Pacific time. Here only the content; the schedule and the sending are a workflow in AB's n8n
 * (integrations/n8n/daily-jobs.json), which asks the server for them (POST /api/jobs). Pure. */
import { PATHS } from '@/lib/state/pages';
import { audienceSplit } from './audiences';
import { P, fullAddr } from './data';
import { TODAY, fmtS, fmtT, fmtWD } from './dates';
import { callRank, openOf, ownerOf } from './engine';
import { first, nameOf, type RepKey } from './people';
import { dialable } from './phone';
import { profileOf } from './profiles';
import { appCallSource, dailyReport } from './report';
import { CFG, type MailRules } from './rules';
import { nice } from './text';

export type Mail = { to: string; subject: string; html: string };
export const mailRules = (): MailRules => ({ summary: false, lists: false, to: [], ...CFG.mail });
export const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

const esc = (s: unknown) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const cell = 'padding:8px 10px;border-bottom:1px solid #e4e7e4;text-align:';
const table = (head: string[], rows: (string | number)[][], num = 99) => `<table style="border-collapse:collapse;width:100%;font-size:14px"><tr>${head.map((h, i) => `<th style="${cell}${i >= num ? 'right' : 'left'};color:#5d665f;font-size:12px">${esc(h)}</th>`).join('')}</tr>${rows.map(r => `<tr>${r.map((c, i) => `<td style="${cell}${i >= num ? 'right' : 'left'};vertical-align:top">${esc(c)}</td>`).join('')}</tr>`).join('')}</table>`;
const page = (title: string, body: string, url: string, link: string) => `<div style="font-family:Arial,sans-serif;color:#1d241f;max-width:720px"><h2 style="margin:0 0 12px;font-size:20px">${esc(title)}</h2>${body}<p style="margin-top:16px"><a href="${esc(url)}">${esc(link)}</a></p></div>`;

/** The day's numbers by rep and for the team. */
export function summaryMail(to: string[], appUrl: string, day = TODAY): Mail {
  const r = dailyReport(appCallSource, day), m = r.team.m;
  return {
    to: to.join(', '),
    subject: `Call Outreach, ${fmtWD(day)}: ${m.calls} calls, ${m.connects} connects, ${m.leads} new leads`,
    html: page(`Daily summary, ${fmtWD(day)}`, table(['Rep', 'Calls Made', 'Connects', 'New Leads'],
      [...r.reps.map(x => [nameOf(x.rep), x.m.calls, x.m.connects, x.m.leads]), ['Team', m.calls, m.connects, m.leads]], 1), appUrl + PATHS.mgr.reports, 'Open Reports'),
  };
}
/** The contacts the rep has to call today, callbacks first. */
export function listMail(rep: RepKey, to: string, appUrl: string): Mail {
  const l = openOf(rep), own = l.filter(c => ownerOf(c) === rep), pr = profileOf(rep);
  const rows = l.slice().sort((a, b) => callRank(a, rep) - callRank(b, rep)).map(c => [
    nice(c.n), fullAddr(P(c.prop)), dialable(c).map(p => p.n).join(', '),
    c.fuAt && c.fuAt.slice(0, 10) === TODAY ? `Call back at ${fmtT(c.fuAt)}` : ownerOf(c) === rep ? `Your ${c.out!.toLowerCase()}` : c.res?.pri ?? '', audienceSplit(c).main?.n ?? '', c.out ? `${c.out}, ${fmtS(c.lastAt)}` : 'Never called',
  ]);
  const more = pr && l.length < pr.cap ? ` More arrive in batches during the day, up to ${pr.cap}.` : '';
  const body = l.length ? `<p>${l.length} contact${l.length === 1 ? '' : 's'} to call, ${own.length} of them your callbacks.${more}</p>${table(['Contact', 'Property', 'Phone', 'Why today', 'Audience', 'Last result'], rows)}` : '<p>There are no contacts for you today. Ask your manager to check your campaigns.</p>';
  return { to, subject: `Your call list, ${fmtWD(TODAY)}: ${l.length} contact${l.length === 1 ? '' : 's'}`, html: page(`Good morning, ${first(rep)}`, body, appUrl + PATHS.rep.today, 'Open my list') };
}
