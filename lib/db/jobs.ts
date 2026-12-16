import 'server-only';
/* The scheduled jobs n8n asks for (POST /api/jobs, integrations/n8n/daily-jobs.json), in Pacific time.
 * The server prepares the emails and n8n sends them. Both emails are off until they are turned on in
 * Global Assignment Rules, so an active workflow alone sends nothing. */
import type { Db } from 'mongodb';
import { isSalesRep } from '@/lib/auth/roles';
import { EMAIL, REPS, listMail, mailRules, nowPT, summaryMail, type Mail } from '@/lib/domain';
import { allocateMorning } from './allocate';
import type { UserDoc } from './auth-core';
import { locked, runDomain } from './server-state';

type Emails = { ok: true; emails: Mail[]; note?: string };
/** Reads the state without writing anything, in the same queue as the other actions. */
const read = <T>(db: Db, fn: () => T) => locked(async () => (await runDomain(db, nowPT(), fn)).out);

/** 7:00 PM: the day's summary for the people in Global Assignment Rules. */
export const summaryEmails = (db: Db, appUrl: string) => read(db, (): Emails => {
  const m = mailRules(), to = m.to.filter(x => EMAIL.test(x));
  if (!m.summary) return { ok: true, emails: [], note: 'The daily summary is off' };
  return to.length ? { ok: true, emails: [summaryMail(to, appUrl)] } : { ok: true, emails: [], note: 'The daily summary has no recipients' };
});

/** 7:30 AM: each active rep's list. The morning allocation runs first if nobody opened the app yet. */
export async function listEmails(db: Db, appUrl: string): Promise<Emails> {
  if (!await read(db, () => mailRules().lists)) return { ok: true, emails: [], note: 'The call list emails are off' };
  await allocateMorning(db, nowPT());
  const users = (await db.collection<UserDoc>('users').find({ active: true }).toArray()).filter(u => u.person && isSalesRep(u));
  return read(db, () => {
    const emails: Mail[] = [], missing: string[] = [];
    for (const r of REPS) {
      const to = users.filter(u => u.person === r && u.email).map(u => u.email!);
      if (to.length) emails.push(listMail(r, to.join(', '), appUrl)); else missing.push(r);
    }
    return { ok: true as const, emails, ...(missing.length ? { note: `Without an email in Users: ${missing.join(', ')}` } : {}) };
  });
}
