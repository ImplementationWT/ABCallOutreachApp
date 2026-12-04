/* ===== PEOPLE =====
 * Nobody is fixed in the code: the people come from the `reps` collection (setPeople, from the
 * database or from the demo seed in demo.ts). A sales rep is a person with `rep: true`; it is
 * created automatically when a user gets the Sales rep role (lib/db/reps.ts) and is active while
 * that user is. The other people are the ones the data mentions but who do not call from a list
 * (the manager, the office that takes inbound calls). */
export type PersonKey = string;
export type RepKey = string;
/** n name, i initials, c avatar color, r what they do. rep: a sales rep. active: false when the rep
 * no longer works (kept for the history: their calls and leads still show their name). */
export type Person = { n: string; i: string; c: string; r: string; rep?: boolean; active?: boolean };

/** The role text of a sales rep. */
export const SALES_REP = 'Sales rep';
/** The person of the inbound calls taken by the office (hand-offs that did not come from a rep). */
export const OFFICE: PersonKey = 'off';
/** Avatar colors, given to new reps in turn. */
export const REP_COLORS = ['g', 'a', 'v'] as const;

export const PEO: Record<PersonKey, Person> = {};
/** The active sales reps, in the order they were loaded: the ones the engine allocates to and the
 * screens list. The order matters to the seeded demo (the same draws in the same order). */
export const REPS: RepKey[] = [];

export const isRep = (k: string | null | undefined) => !!k && !!PEO[k]?.rep;
export const isActiveRep = (k: string | null | undefined) => isRep(k) && PEO[k!].active !== false;

/** Replaces every person (the `reps` collection) and rebuilds the list of active reps. */
export function setPeople(people: Record<PersonKey, Person>) {
  for (const k of Object.keys(PEO)) delete PEO[k];
  Object.assign(PEO, people);
  REPS.splice(0, REPS.length, ...Object.keys(PEO).filter(isActiveRep));
}

/** "Jane Doe" -> "JD". */
export const initialsOf = (name: string) => name.trim().split(/\s+/).filter(Boolean).slice(0, 2).map(w => w[0]!.toUpperCase()).join('') || '?';
/** A person's name, or the key when the person is not known (a deleted person in old data). */
export const nameOf = (k: PersonKey) => PEO[k]?.n ?? k;
export const first = (k: PersonKey) => nameOf(k).split(' ')[0];
