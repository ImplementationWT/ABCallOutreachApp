/* ===== DEMO DATA =====
 * The fictional team of the seeded demo world (world.ts): `npm run db:seed`, the e2e database and
 * the tests. It is data, the same as the demo's properties and contacts: the app never reads it.
 * In production the people come from the `reps` collection, and a sales rep is created by giving a
 * user the Sales rep role (lib/db/reps.ts). Nothing else in the code names a rep. */
import type { Campaign } from './campaigns';
import { iso, subBiz, T0 } from './dates';
import { OFFICE, SALES_REP, type Person, type PersonKey, type RepKey } from './people';
import type { RepProfile } from './rules';
import type { Role } from '../auth/roles';

/** The demo's three reps, the manager and the office. */
export const DEMO_REP = { maya: 'may', daniel: 'dan', priya: 'pri' } as const satisfies Record<string, RepKey>;
export const DEMO_MANAGER: PersonKey = 'and';
export const DEMO_PEOPLE: Record<PersonKey, Person> = {
  [DEMO_REP.maya]: { n: 'Maya Torres', i: 'MT', c: 'g', r: SALES_REP, rep: true, active: true },
  [DEMO_REP.daniel]: { n: 'Daniel Brooks', i: 'DB', c: 'a', r: SALES_REP, rep: true, active: true },
  [DEMO_REP.priya]: { n: 'Priya Shah', i: 'PS', c: 'v', r: SALES_REP, rep: true, active: true },
  [DEMO_MANAGER]: { n: 'Andrew Vaitkevicius', i: 'AV', c: '', r: 'Growth and sales, AB' },
  [OFFICE]: { n: 'AB office', i: 'AB', c: 'g', r: 'Inbound calls' },
};

/** The demo's people as users (scripts/db-users.mts and the e2e setup), with a temporary password. */
export const DEMO_TEAM: { username: string; name: string; role: Role; person: string }[] = [
  { username: 'andrew', name: 'Andrew Vaitkevicius', role: 'manager', person: DEMO_MANAGER },
  { username: 'maya', name: 'Maya Torres', role: 'rep', person: DEMO_REP.maya },
  { username: 'daniel', name: 'Daniel Brooks', role: 'rep', person: DEMO_REP.daniel },
  { username: 'priya', name: 'Priya Shah', role: 'rep', person: DEMO_REP.priya },
];

/** The seeded campaigns: two active ones (same audiences and reps as the artifact's day) and three
 * daily campaigns of the two business days before, ended (history). Relative to T0. */
const campKey = (date: string, n: number) => 'C-' + date.slice(5).replace('-', '') + '-' + String.fromCharCode(65 + n);
export function demoCampaigns(): Campaign[] {
  const { maya, daniel, priya } = DEMO_REP;
  const d1 = iso(subBiz(T0, 1)), d2 = iso(subBiz(T0, 2));
  return [
    { k: 'C-PPSM', status: 'active', auds: ['pp', 'sm'], reps: [maya], goal: 1, created: d2, since: null },
    { k: 'C-ADMB', status: 'active', auds: ['ad', 'mb'], reps: [daniel, priya], goal: 1, created: d2, since: null },
    { k: campKey(d1, 0), status: 'ended', date: d1, auds: ['pp', 'sm'], reps: [maya, daniel], goal: 1, past: true, since: d1 },
    { k: campKey(d1, 1), status: 'ended', date: d1, auds: ['ad', 'mb'], reps: [priya], goal: 1, past: true, since: d1 },
    { k: campKey(d2, 0), status: 'ended', date: d2, auds: ['pp'], reps: [maya, daniel, priya], goal: 1, past: true, since: d2 },
  ];
}

/** The demo reps' priorities: the audiences of their campaigns. */
const two = (a: string, b: string): RepProfile => ({ cap: 200, batch: 25, on: true, priorities: [{ aud: a, pct: 60 }, { aud: b, pct: 40 }, { aud: null, pct: 0 }, { aud: null, pct: 0 }, { aud: null, pct: 0 }] });
export const DEMO_PROFILES: Record<RepKey, RepProfile> = { [DEMO_REP.maya]: two('pp', 'sm'), [DEMO_REP.daniel]: two('ad', 'mb'), [DEMO_REP.priya]: two('mb', 'ad') };

/** Each demo rep's usual day, for the seeded daily numbers: calls, connect, conversation and lead rates. */
export const DEMO_DAY_BASE: Record<RepKey, number[]> = { [DEMO_REP.maya]: [112, .27, .14, .45], [DEMO_REP.daniel]: [104, .24, .12, .4], [DEMO_REP.priya]: [96, .29, .15, .35] };
