/* ===== RULES (Andrew edits them in Outreach Manager, Rules) ===== (artifact/app.html) */
/** cap: contacts a day. batch: contacts per delivery (25 to 50). pct: share of each audience. on: active. */
export type RepProfile = { cap: number; batch: number; pct: Record<string, number>; on: boolean };
export type MailRules = { summary: boolean; lists: boolean; to: string[] };
export type Config = {
  first: number; more: number; scale: number;
  maxAtt: number; refresh: string; endDay: string;
  /** Reactivating an on-hold contact sets its attempts back to 0 (true) or keeps them (false, today). */
  reactivateReset?: boolean;
  hours: string;
  /** Capacity and audience percentages of each rep (profiles.ts). */
  reps?: Record<string, RepProfile>;
  /** The initiatives that group the audiences (audiences.ts). */
  inis?: string[];
  /** Daily emails (mail.ts): the 7:00 PM summary and each rep's 7:30 AM list. Off until turned on. */
  mail?: MailRules;
  [k: string]: unknown;
};

/** Mutable on purpose: the Rules page edits it in place and the next allocation reads it. */
const CFG0 = (): Config => ({
  first: 200, more: 100, scale: 0.07,
  maxAtt: 6, refresh: 'daily', endDay: 'pool', reactivateReset: false,
  hours: '9:00 AM to 7:00 PM Pacific, Monday to Saturday',
});
export const CFG: Config = CFG0();
export const resetRules = () => { for (const k of Object.keys(CFG)) delete CFG[k]; Object.assign(CFG, CFG0()); };
export const demoN = (n: number) => Math.max(1, Math.round(n * CFG.scale));
