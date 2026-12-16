'use client';
/* Rep helpers from REPWORKSPACE in artifact/app.html that depend on the signed-in rep (S.user). */
import { C, CTS, DAY, OUT, P, PRANK, openOf, ownerOf, priOf, profileOf, type Contact, type RepKey } from '@/lib/domain';
import { S } from './store';

/* A property's contacts stay together, ordered by the best priority among them */
const grpBest = (c: Contact) => Math.min(...openOf(S.user).filter(x => x.prop === c.prop).map(x => PRANK[priOf(x)]));
const grpFirst = (c: Contact) => Math.min(...DAY[S.user].list.map((k, i) => C(k).prop === c.prop ? i : 1e9));
/* With active percentages the list keeps the order it was given in (the audience's own order), after the
 * rep's callbacks; without them, the best priority goes first. */
const grpOwn = (c: Contact) => openOf(S.user).some(x => x.prop === c.prop && ownerOf(x) === S.user) ? 0 : 1;
const grpRank = (c: Contact) => profileOf(S.user) ? grpOwn(c) : grpBest(c);
export const queueSort = (a: Contact, b: Contact) => grpRank(a) - grpRank(b) || grpFirst(a) - grpFirst(b) || PRANK[priOf(a)] - PRANK[priOf(b)] || DAY[S.user].list.indexOf(a.k) - DAY[S.user].list.indexOf(b.k);
export const myFollowUps = (u: RepKey) => CTS.filter(c => c.rep === u && !!c.out && !!OUT[c.out]?.sameRep && !c.stop && !P(c.prop).lead && c.nextAt);
