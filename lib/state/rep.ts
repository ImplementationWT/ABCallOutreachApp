'use client';
/* Rep helpers from REPWORKSPACE in artifact/app.html that depend on the signed-in rep (S.user). */
import { C, CTS, DAY, OUT, P, callRank, openOf, type Contact, type RepKey } from '@/lib/domain';
import { S } from './store';

/* Callbacks first, then the rep's P1 to P5. A property's contacts stay together, where the first of them goes. */
const grpRank = (c: Contact) => Math.min(...openOf(S.user).filter(x => x.prop === c.prop).map(x => callRank(x, S.user)));
const grpFirst = (c: Contact) => Math.min(...DAY[S.user].list.map((k, i) => C(k).prop === c.prop ? i : 1e9));
export const queueSort = (a: Contact, b: Contact) => grpRank(a) - grpRank(b) || grpFirst(a) - grpFirst(b) || callRank(a, S.user) - callRank(b, S.user) || DAY[S.user].list.indexOf(a.k) - DAY[S.user].list.indexOf(b.k);
export const myFollowUps = (u: RepKey) => CTS.filter(c => c.rep === u && !!c.out && !!OUT[c.out]?.sameRep && !c.stop && !P(c.prop).lead && c.nextAt);
