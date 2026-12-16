/* ===== REP PROFILES ===== (Global Assignment Rules, Assignment by rep)
 * Each rep's daily capacity, the size of each delivery and the share of every audience. A profile only
 * counts when it is active, and it can only be active when its percentages add up to 100. A rep without
 * an active profile keeps the common rule: the same volume for everyone, in strict P1 to P5 order. */
import { AUDIENCES } from './audiences';
import { CAMPS } from './campaigns';
import type { RepKey } from './people';
import { CFG, type RepProfile } from './rules';

export const BATCH_MIN = 25, BATCH_MAX = 50;
export const pctTotal = (p: Pick<RepProfile, 'pct'>) => Object.values(p.pct).reduce((a, n) => a + n, 0);

/** What stops a profile from being activated, or null. */
export function profileError(p: RepProfile): string | null {
  const ns = Object.values(p.pct ?? {});
  if (!Number.isInteger(p.cap) || p.cap < 1) return 'The daily capacity must be a whole number above 0';
  if (!Number.isInteger(p.batch) || p.batch < BATCH_MIN || p.batch > BATCH_MAX) return `Each batch must have ${BATCH_MIN} to ${BATCH_MAX} contacts`;
  if (ns.some(n => !Number.isInteger(n) || n < 0 || n > 100)) return 'Each percentage must be a whole number from 0 to 100';
  const t = pctTotal(p);
  return t === 100 ? null : `The percentages add up to ${t}%, not 100%`;
}
/** The rep's active profile, or null (the common rule). */
export function profileOf(rep: RepKey): RepProfile | null {
  const p = CFG.reps?.[rep];
  return p?.on && !profileError(p) ? p : null;
}
/** The audiences a rep can have a share of: the active ones in their campaigns (a paused campaign keeps
 * its share, which goes to the other audiences until it is resumed). */
export function profileAuds(rep: RepKey) {
  const keys = new Set(CAMPS.filter(c => c.status !== 'ended' && c.reps.includes(rep)).flatMap(c => c.auds));
  return AUDIENCES.filter(a => a.active && keys.has(a.k));
}
export const newProfile = (): RepProfile => ({ cap: CFG.first, batch: BATCH_MAX, pct: {}, on: false });
