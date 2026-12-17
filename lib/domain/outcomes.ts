/* ===== CALL OUTCOMES: the catalog (collection `outcomes`) =====
 * Every outcome and what it does is data: the app reads the catalog from the database (fromDocs) and
 * an administrator edits it (Outreach Manager, Call outcomes). No list of outcomes lives in the code;
 * DEFAULT_OUTCOMES is only the seed, with the values the app used before the catalog existed. */
import type { Status, Tone } from './catalogs';

export type OutcomeDef = {
  /** Shown to the rep; false = not offered any more, history keeps it. */
  active: boolean;
  /** The call adds one attempt to the contact (rule: every call counts, except Wrong Number). */
  countsAsAttempt: boolean;
  /** Days until the contact can be called again (minimum 1). */
  recallDays: number;
  /** recallDays are calendar days (true) or business days, Monday to Friday (false). */
  calendarDays: boolean;
  /** Who else leaves the lists: nobody, the rest of the property, or every property of the person. */
  propagates: 'none' | 'property' | 'person';
  /** The rep must set the date and time of the follow-up. */
  needsFollowUp: boolean;
  /** Creates a lead: the property goes to AB sales as a Potential Lead, and the call counts in New
   * Leads (metrics). Agreed with Andrew: Working on Plans and Interested. */
  lead: boolean;
  /** Counts as a connect (metrics): a person answered. Proposal pending Andrew: every outcome where
   * someone picked up (Hung Up and every conversation), not Not Contacted, Left VM or Wrong Number. */
  connect: boolean;
  /** The contact is never called again. */
  final: boolean;
  /** Comes back to the same rep, before their priorities (their callbacks). */
  sameRep: boolean;
  /** Nobody answered, connected, or a conversation (the rep's form groups; Performance's Convos). */
  group: 'none' | 'con' | 'conv';
  /** Outreach status it gives the property. */
  status: Status;
  /** The number that was called: marked wrong, marked working, or unchanged. */
  phone: 'bad' | 'ok' | 'keep';
  /** Marks "Construction started" on the property. */
  started: boolean;
  /** A text message, not a call: kept in the history, but not in Calls Made (metrics). */
  text?: boolean;
  /** Shown as "proposed" (not confirmed by AB yet). */
  proposed: boolean;
  tone: Tone;
  hint: string;
};
export type OutcomeDoc = OutcomeDef & { _id: string; pos: number };

const o = (x: Partial<OutcomeDef> & Pick<OutcomeDef, 'group' | 'status' | 'tone' | 'hint'>): OutcomeDef => ({
  active: true, countsAsAttempt: true, recallDays: 1, calendarDays: false, propagates: 'none', needsFollowUp: false, lead: false, final: false,
  sameRep: false, phone: 'ok', started: false, proposed: false, connect: x.group !== 'none', ...x,
});
/** A catalog document written before `connect` existed: someone answered unless nobody did. */
export const withConnect = (d: Omit<OutcomeDef, 'connect'> & { connect?: boolean }): OutcomeDef => ({ ...d, connect: d.connect ?? d.group !== 'none' });

/** Seed of the catalog: the 12 outcomes, with the rules agreed with Andrew. */
export const DEFAULT_OUTCOMES: [string, OutcomeDef][] = [
  ['Not Contacted', o({ group: 'none', status: 'Not Contacted', tone: 'n', hint: 'No answer, no voicemail', recallDays: 1, phone: 'keep' })],
  ['Left VM', o({ group: 'none', status: 'Not Contacted', tone: 'b', hint: 'Voicemail left', recallDays: 3, phone: 'keep' })],
  // A text is not a call: no attempt, not in Calls Made. The wait is a proposal, the same as Left VM
  ['Text Sent', o({ group: 'none', status: 'Not Contacted', tone: 'b', hint: 'Text message sent', recallDays: 3, phone: 'keep', countsAsAttempt: false, text: true })],
  // Wrong Number is not an attempt on the person (agreed with Andrew): only the number is marked wrong
  ['Wrong Number', o({ group: 'none', status: 'Not Contacted', tone: 'n', hint: 'Number is not theirs', recallDays: 1, phone: 'bad', countsAsAttempt: false })],
  ['Hung Up', o({ group: 'con', status: 'Not Contacted', tone: 'n', hint: 'Answered, no conversation', recallDays: 2, proposed: true })],
  ['Undecided', o({ group: 'conv', status: 'Contacted', tone: 'a', hint: 'Talked, not sure yet', recallDays: 10, calendarDays: true, sameRep: true })],
  ['Follow Up', o({ group: 'conv', status: 'Contacted', tone: 'a', hint: 'Asked for a call back', recallDays: 2, needsFollowUp: true, sameRep: true })],
  ['Working on Plans', o({ group: 'conv', status: 'Potential Lead', tone: 'g', hint: 'Has an architect or plans', lead: true, propagates: 'property' })],
  ['Interested', o({ group: 'conv', status: 'Potential Lead', tone: 'g', hint: 'Wants to talk to AB', lead: true, propagates: 'property' })],
  ['Not Interested', o({ group: 'conv', status: 'Not Interested', tone: 'r', hint: 'Said no for now', recallDays: 180, calendarDays: true, propagates: 'property', proposed: true })],
  ['Already Building / Done', o({ group: 'conv', status: 'Not Interested', tone: 'r', hint: 'Has a builder or sold', final: true, propagates: 'property', started: true })],
  ['Do Not Contact', o({ group: 'conv', status: 'Not Interested', tone: 'r', hint: 'Asked not to be called', final: true, propagates: 'person' })],
];
