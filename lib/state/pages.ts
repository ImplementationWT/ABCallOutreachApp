/* The address of every page, by app and page. The apps are not in it: /reports, not /mgr/reports.
 * Each one has its folder in app/.
 * Server-safe: next.config.ts and the emails use it too. */
export const PATHS = {
  rep: { today: '/today', fu: '/follow-ups', calls: '/calls' },
  mgr: { reports: '/reports', leads: '/hand-offs', camp: '/campaigns', rules: '/assignment-rules', users: '/users' },
  prp: { props: '/properties', cts: '/contacts', imp: '/data-loads' },
  p2: { call: '/calling', enrich: '/enrich', aud: '/new-audiences', prov: '/provider-checklist' },
} as const;
type App = keyof typeof PATHS;
/** Pages that were folded into another one. */
export const MOVED: Record<string, string> = { '/mgr/live': PATHS.mgr.reports, '/mgr/outc': PATHS.mgr.rules, '/mgr/pool': PATHS.prp.cts, '/mgr/sync': PATHS.mgr.leads };
/** Sidebar pages of each app. */
export const APP_PAGES = Object.fromEntries(Object.entries(PATHS).map(([a, ps]) => [a, Object.keys(ps)])) as Record<App, string[]>;
/** The address of a page; undefined when the app has no such page. */
export const pathOf = (app: App, page: string): string | undefined => (PATHS[app] as Record<string, string>)[page];
export const recordPath = (id: string) => `${PATHS.prp.props}/${encodeURIComponent(id)}`;
/** The page at an address like /reports. */
export function pageAt(path: string): { view: App; page: string } | null {
  for (const [view, ps] of Object.entries(PATHS)) for (const [page, p] of Object.entries(ps)) if (p === path) return { view: view as App, page };
  return null;
}
/** The old addresses, with the app in front, still work: they are in emails, in monday and in bookmarks. */
export const oldPaths = () => [
  ...Object.entries(MOVED).map(([source, destination]) => ({ source, destination })),
  ...Object.entries(PATHS).flatMap(([a, ps]) => Object.entries(ps).map(([p, destination]) => ({ source: `/${a}/${p}`, destination }))),
  { source: '/prp/props/:id', destination: `${PATHS.prp.props}/:id` },
  ...Object.entries(PATHS).map(([a, ps]) => ({ source: `/${a}/:rest*`, destination: Object.values(ps)[0] as string })),
];
