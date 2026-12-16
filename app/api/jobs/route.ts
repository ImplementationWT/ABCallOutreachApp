import { createHash, timingSafeEqual } from 'node:crypto';
import { listEmails, summaryEmails } from '@/lib/db/jobs';
import { appUrlOf } from '@/lib/db/handoff';
import { getDb } from '@/lib/db/mongodb';
import { syncMonday } from '@/lib/db/monday';
import { HttpError } from '@/lib/db/server-state';
import { nowPT } from '@/lib/domain';

/* POST /api/jobs { kind }: the scheduled jobs, called by n8n with the shared secret (JOBS_SECRET) in
 * the X-Webhook-Secret header, not by a signed-in user.
 *   summary  the 7:00 PM email      lists  the 7:30 AM email of each rep     -> { emails: [{ to, subject, html }] }
 *   monday   reads Deals and Active Leads and takes those contacts out of the call lists */
const sha = (s: string) => createHash('sha256').update(s).digest();

export async function POST(req: Request) {
  const secret = process.env.JOBS_SECRET?.trim();
  if (!secret) return Response.json({ error: 'JOBS_SECRET is not set on the server' }, { status: 503 });
  if (!timingSafeEqual(sha(req.headers.get('x-webhook-secret') ?? ''), sha(secret))) return Response.json({ error: 'Invalid secret' }, { status: 401 });
  const { kind } = (await req.json().catch(() => ({}))) as { kind?: string };
  try {
    const db = await getDb();
    if (kind === 'summary') return Response.json(await summaryEmails(db, appUrlOf(req)));
    if (kind === 'lists') return Response.json(await listEmails(db, appUrlOf(req)));
    if (kind === 'monday') return Response.json(await syncMonday(db, nowPT()));
    return Response.json({ error: 'Unknown job' }, { status: 400 });
  } catch (e) {
    if (e instanceof HttpError) return Response.json({ error: e.message }, { status: e.status });
    console.error(`POST /api/jobs ${kind} failed`, e);
    return Response.json({ error: 'The job failed' }, { status: 500 });
  }
}
