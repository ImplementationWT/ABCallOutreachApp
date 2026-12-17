/* ===== REP PROFILES ===== (Global Assignment Rules)
 * Each rep has a daily capacity, the size of each delivery and five priorities, P1 to P5. A priority has
 * no criteria of its own: it is an audience and the share of the day it gets, and every rep has their
 * own. A rep without a valid profile only gets their callbacks (engine.ts). */
import { AUDIENCES, audName } from './audiences';
import { CAMPS } from './campaigns';
import { PRIS, type Pri } from './catalogs';
import type { RepKey } from './people';
import { CFG, type Priority, type RepProfile } from './rules';

export const BATCH_MIN = 25, BATCH_MAX = 50, CAP0 = 200;
export const pctTotal = (p: Pick<RepProfile, 'priorities'>) => (p.priorities ?? []).reduce((a, x) => a + x.pct, 0);

/** What is wrong with a profile, or null. `allowed`: the audiences the rep can have (profileAuds); without
 * it, that is not checked. */
export function profileError(p: RepProfile, allowed?: string[]): string | null {
  const l = p.priorities;
  if (!Array.isArray(l) || l.length !== PRIS.length) return 'The rep needs five priorities';
  for (const [i, x] of l.entries()) {
    if (!Number.isInteger(x.pct) || x.pct < 0 || x.pct > 100) return `${PRIS[i]}: use a whole number from 0 to 100`;
    if (!x.aud && x.pct) return `${PRIS[i]} has ${x.pct}% but no audience`;
    if (x.aud && l.findIndex(y => y.aud === x.aud) !== i) return `${audName(x.aud)} is in two priorities`;
    if (x.aud && allowed && !allowed.includes(x.aud)) return `${audName(x.aud)} is not in this rep’s campaigns`;
  }
  const t = pctTotal(p);
  if (t !== 100) return `Total is ${t}%, it must be 100%`;
  if (!Number.isInteger(p.cap) || p.cap < 1) return 'The daily capacity must be a whole number above 0';
  if (!Number.isInteger(p.batch) || p.batch < BATCH_MIN || p.batch > BATCH_MAX) return `Each batch must have ${BATCH_MIN} to ${BATCH_MAX} contacts`;
  return null;
}
/** The rep's active profile, or null (only callbacks). */
export function profileOf(rep: RepKey): RepProfile | null {
  const p = CFG.reps?.[rep];
  return p?.on && !profileError(p) ? p : null;
}
export type Slot = { pri: Pri; aud: string; pct: number };
/** The rep's priorities that get contacts: with an audience and above 0%, from P1 to P5. */
export const slotsFor = (rep: RepKey): Slot[] => (profileOf(rep)?.priorities ?? []).flatMap((x, i) => x.aud && x.pct > 0 ? [{ pri: PRIS[i], aud: x.aud, pct: x.pct }] : []);
/** `n` contacts split by percentages, each one to whoever is furthest behind its share (exact when the
 * percentages divide n; a tie goes to the first). */
export function shares(pcts: number[], n: number): number[] {
  const got = pcts.map(() => 0);
  for (let i = 0; i < n; i++) {
    let k = 0;
    for (let j = 1; j < pcts.length; j++) if ((got[j] + 0.5) / pcts[j] < (got[k] + 0.5) / pcts[k]) k = j;
    got[k]++;
  }
  return got;
}
/** The audiences a rep can have in their priorities: the active ones of their campaigns (a paused
 * campaign keeps its share, which goes to the other priorities until it is resumed). */
export function profileAuds(rep: RepKey) {
  const keys = new Set(CAMPS.filter(c => c.status !== 'ended' && c.reps.includes(rep)).flatMap(c => c.auds));
  return AUDIENCES.filter(a => a.active && keys.has(a.k));
}
export const noPriorities = (): Priority[] => PRIS.map(() => ({ aud: null, pct: 0 }));
export const newProfile = (): RepProfile => ({ cap: CAP0, batch: BATCH_MAX, priorities: noPriorities(), on: false });

/** A profile from before the priorities (a percentage by audience): the largest share is P1, and so on.
 * Returns the profile, active only if it was and the result is valid, and a note when something is lost. */
export function fromPct(old: { cap: number; batch: number; pct: Record<string, number>; on: boolean }): { profile: RepProfile; note: string | null } {
  const l = Object.entries(old.pct ?? {}).filter(([, n]) => n > 0).sort((a, b) => b[1] - a[1]);
  const profile: RepProfile = { cap: old.cap, batch: old.batch, priorities: noPriorities().map((x, i) => l[i] ? { aud: l[i][0], pct: l[i][1] } : x), on: false };
  profile.on = old.on && !profileError(profile);
  return { profile, note: l.length > PRIS.length ? `${l.length} audiences with a percentage, only the first five fit: not active` : old.on && !profile.on ? `${profileError(profile)}: not active` : null };
}
