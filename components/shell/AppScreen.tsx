'use client';
/* renderApp(k) and the view sections of render() in artifact/app.html.
 * Each route renders <AppScreen> with its params; the content itself comes from S, the same as in
 * the artifact, so an action that navigates shows its result before the URL push lands. */
import type React from 'react';
import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { applyRoute, routeOf, type Route } from '@/lib/state/navigation';
import { loadState, useData } from '@/lib/state/persist';
import { getMe, useMe } from '@/lib/state/auth';
import { canOpen, homeOf } from '@/lib/auth/roles';
import { usePathname, useRouter } from 'next/navigation';
import { APP_FASE, S, bump, useApp, type AppKey } from '@/lib/state/store';
import { Icon, PhaseBanner } from '@/components/ui';
import { DAY, REPS, nameOf } from '@/lib/domain';
import { RepSide, RepPages } from '@/components/rep';
import { MgrSide, MgrPages } from '@/components/mgr';
import { PrpSide, PrpPages, PrpRecord } from '@/components/prp';
import { P2Side, P2Pages } from '@/components/p2';

/** A bit wider than the artifact's 244px, so the longest labels fit on one line (desktop only). */
const SIDEBAR = 'min-[901px]:grid-cols-[264px_minmax(0,1fr)]';

type View = { side: () => React.ReactNode; pages: Record<string, () => React.ReactNode>; det?: (k: string) => React.ReactNode };
export const VIEWS: Record<AppKey, View> = {
  rep: { side: RepSide, pages: RepPages },
  mgr: { side: MgrSide, pages: MgrPages },
  prp: { side: PrpSide, pages: PrpPages, det: k => <PrpRecord k={k} /> },
  p2: { side: P2Side, pages: P2Pages },
};

function renderApp(k: AppKey) {
  // The Rep Workspace shows one rep's list: without an active rep there is nothing to show
  if (k === 'rep' && !(S.user && DAY[S.user])) return <div className="op"><div className="empty" data-no-rep>
    {REPS.length ? 'This user is not a sales rep. Each rep’s list is in Outreach Manager → Reports.' : 'There are no sales reps yet. Create one in Outreach Manager → Users with the Sales rep role.'}
  </div></div>;
  const vw = VIEWS[k];
  let body: React.ReactNode;
  const det = S.det[k];
  if (det && vw.det) body = vw.det(det);
  else { const Pg = vw.pages[S.page[k]] || Object.values(vw.pages)[0]; body = <Pg key={S.page[k]} />; }
  const other = k === 'rep' && getMe()?.person !== S.user;
  return <div className={`oapp ${SIDEBAR}`}><aside className="sb">{vw.side()}</aside><div className="min-w-0 flex flex-col [&>.op]:flex-1">
    {other ? <div className="viewing" role="status" data-viewing><Icon n="eye" s={16} /><span>Viewing <b>{nameOf(S.user)}’s</b> list</span></div> : null}
    <Steady key={`${S.page[k]}:${det ?? ''}`}>{APP_FASE[k] === 'luego' ? <PhaseBanner /> : null}{body}</Steady></div></div>;
}

/** The page. A filter that leaves fewer rows does not move the screen: the page stays at least as tall as
 * what is in view, so the browser keeps the scroll where it was. Scrolling up gives the space back. */
function Steady({ children }: { children: React.ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  const hold = () => {
    const el = ref.current, main = el?.closest('#main');
    if (el && main) el.style.minHeight = `${Math.max(0, Math.floor(main.getBoundingClientRect().bottom - el.getBoundingClientRect().top))}px`;
  };
  useLayoutEffect(hold);
  useEffect(() => {
    const main = ref.current?.closest('#main');
    main?.addEventListener('scroll', hold, { passive: true }); addEventListener('resize', hold);
    return () => { main?.removeEventListener('scroll', hold); removeEventListener('resize', hold); };
  }, []);
  return <div className="op" ref={ref}>{children}</div>;
}

/* With cacheComponents, Next keeps up to 3 previous routes mounted and hidden (<Activity>). Their
 * layout effects are cleaned up while hidden: a hidden route renders nothing and leaves S alone,
 * otherwise its copy of the view (built from the shared S) would sit in the DOM twice. */
const hidden = new Set<string>();
const setHidden = (id: string, h: boolean) => { if (h) hidden.add(id); else hidden.delete(id); bump(); };

/** Without props, the route comes from the URL (dynamic pages do not read `params`, so they stay instant). */
export function AppScreen(props: Partial<Route>) {
  const id = useId();
  const pathname = usePathname() ?? '/';
  const route: Route = props.view ? (props as Route) : routeOf(pathname) ?? { view: S.view };
  useLayoutEffect(() => {
    if (hidden.has(id)) setHidden(id, false);
    return () => setHidden(id, true);
  }, [id]);
  useApp();
  const data = useData();
  const me = useMe(s => s.me);
  const router = useRouter();
  const isHidden = hidden.has(id);
  if (!isHidden) applyRoute(route);
  const blocked = !isHidden && !!me && S.view !== 'in' && !canOpen(me, S.view);
  const home = me ? homeOf(me) : '/';
  // A section the user may not open: back to their home (a rep to their own list)
  useEffect(() => { if (blocked) router.replace(home); }, [blocked, home, router]);
  if (isHidden) return null;
  if (blocked) return <section className="view" key="denied"><div className="op"><div className="empty">You do not have access to this section.</div></div></section>;
  if (data.status === 'error') return <section className="view" key="data"><div className="op"><div className="empty">
    Could not load the data: {data.error}. <button className="btn ghost sm" onClick={() => void loadState()}>Try again</button>
  </div></div></section>;
  if (data.status !== 'ready' || !me) return <LoadingView />;
  const v = S.view;
  if (v === 'in') return null; // no section yet: / sends each user to their home
  return <ViewSection key={v} v={v} />;
}

/* The fade-in plays once, when the data first shows. Each page change mounts a new route (and so a new
 * section) right after the action already drew the page: fading that one in made the whole screen
 * blink, sidebar included, on every click. */
let entered = false;
function ViewSection({ v }: { v: AppKey }) {
  const [enter] = useState(() => !entered);
  useEffect(() => { entered = true; }, []);
  return <section className={`view ${enter ? 'enter' : ''}`} id={'v-' + v}>{renderApp(v)}</section>;
}

/** While the data loads: the shape of the page (sidebar and a table), instead of a line of text. */
function LoadingView() {
  return <section className="view" role="status" aria-label="Loading data from the database" data-loading>
    <div className={`oapp ${SIDEBAR}`} aria-hidden="true">
      <aside className="sb ld-sb">
        <span className="ld-sk h-[50px] rounded-[14px]" />
        <span className="ld-sk w-[40%] mt-[14px]" />
        {[70, 55, 80, 60].map((w, i) => <span key={i} className="ld-sk h-[16px] mt-[12px]" style={{ width: `${w}%` }} />)}
      </aside>
      <div className="op ld-det">
        <span className="ld-sk h-[28px] w-[30%]" />
        <span className="ld-sk w-[55%]" />
        <span className="ld-sk h-[38px] w-[45%] mt-[10px]" />
        <div className="card mt-[6px] grid gap-[16px]">{Array.from({ length: 7 }, (_, i) => <span key={i} className="ld-sk" style={{ width: `${92 - (i % 3) * 14}%` }} />)}</div>
      </div>
    </div>
  </section>;
}
