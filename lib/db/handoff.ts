import 'server-only';
/* Hand-off of a lead to sales, on the server: POST to the n8n workflow that creates the deal in
 * monday (integrations/n8n/lead-handoff.json), and the state of the send kept on the
 * contact (lib/domain/handoff.ts). It runs after the response (next/server `after`), so the rep's
 * save never waits for n8n and is kept even when n8n fails.
 *
 * Settings (environment, never in the repo):
 *   N8N_LEAD_WEBHOOK_URL     the workflow's Production URL
 *   N8N_LEAD_WEBHOOK_SECRET  shared secret, sent in the X-Webhook-Secret header
 *   APP_URL                  the app's public URL for the contact link (default: the request's origin)
 */
import type { Db } from 'mongodb';
import { handoffFromReply, hasDeal, type Handoff, type LeadPayload } from '@/lib/domain';
import { locked } from './server-state';

export type HandoffJob = { person: string; prop: string; payload: LeadPayload };
type Opts = { url: string; secret: string; timeoutMs: number };

const opts = (): Opts => ({
  url: process.env.N8N_LEAD_WEBHOOK_URL?.trim() || '',
  secret: process.env.N8N_LEAD_WEBHOOK_SECRET?.trim() || '',
  timeoutMs: 20_000,
});

/** 'YYYY-MM-DDTHH:MM', Pacific time. */
export function nowPT(d = new Date()) {
  const f = Object.fromEntries(new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Los_Angeles', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(d).map(p => [p.type, p.value]));
  return `${f.year}-${f.month}-${f.day}T${f.hour}:${f.minute}`;
}

/** The app's public URL: APP_URL, or the origin the request came through (nginx sets the forwarded headers). */
export function appUrlOf(req: Request) {
  if (process.env.APP_URL) return process.env.APP_URL;
  const u = new URL(req.url), h = req.headers;
  const host = h.get('x-forwarded-host') || h.get('host') || u.host;
  const proto = h.get('x-forwarded-proto') || u.protocol.replace(':', '');
  return `${proto}://${host}`;
}

type PersonDoc = { _id: string; handoff?: Record<string, Handoff> };
async function current(db: Db, job: Pick<HandoffJob, 'person' | 'prop'>) {
  const d = await db.collection<PersonDoc>('contacts').findOne({ _id: job.person }, { projection: { handoff: 1 } });
  return d?.handoff?.[job.prop] ?? null;
}
/** Updates the state of one hand-off, in the same queue as the domain's writes (server-state.ts), so a
 * save running at the same time does not overwrite it. */
const record = (db: Db, job: Pick<HandoffJob, 'person' | 'prop'>, patch: Partial<Handoff>) => locked(async () => {
  const prev = await current(db, job);
  const h: Handoff = { st: 'pending', deal: null, tries: 0, ...prev, ...patch, at: nowPT() };
  await db.collection<PersonDoc>('contacts').updateOne({ _id: job.person }, { $set: { [`handoff.${job.prop}`]: h } });
  return h;
});

/** One POST to n8n: the reply as a state, or the error. */
async function attempt(o: Opts, payload: LeadPayload): Promise<ReturnType<typeof handoffFromReply>> {
  try {
    const res = await fetch(o.url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Webhook-Secret': o.secret },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(o.timeoutMs),
    });
    const text = await res.text();
    let body: unknown = null;
    try { body = JSON.parse(text); } catch { /* not JSON */ }
    if (res.status === 401) return { err: 'n8n rejected the shared secret (401)' };
    if (!res.ok) {
      const r = body ? handoffFromReply(body) : null;
      return r && 'err' in r && (body as { status?: string }).status === 'error' ? r : { err: `n8n answered ${res.status}: ${text.slice(0, 160) || res.statusText}` };
    }
    return handoffFromReply(body);
  } catch (e) {
    const err = e as Error;
    return { err: err.name === 'TimeoutError' ? `n8n did not answer in ${o.timeoutMs / 1000} s` : `Could not reach n8n: ${err.message}` };
  }
}

/** Sends the lead to n8n once. A contact that already has a deal for this property is never sent again. */
export async function deliver(db: Db, job: HandoffJob, o: Opts = opts()): Promise<Handoff | null> {
  try {
    if (!o.url) return await record(db, job, { st: 'error', err: 'N8N_LEAD_WEBHOOK_URL is not set on the server', tries: 0 });
    const cur = await current(db, job);
    if (hasDeal(cur)) return cur;
    const r = await attempt(o, job.payload);
    if (!('err' in r)) return await record(db, job, { st: r.st, deal: r.deal, mc: r.mc, err: null, tries: 1 });
    console.error(`lead hand-off ${job.person}:${job.prop} failed: ${r.err}`);
    return await record(db, job, { st: 'error', err: r.err, tries: 1 });
  } catch (e) {
    console.error(`lead hand-off ${job.person}:${job.prop} failed`, e);
    return await record(db, job, { st: 'error', err: 'The app could not save the result of the send' }).catch(() => null);
  }
}
