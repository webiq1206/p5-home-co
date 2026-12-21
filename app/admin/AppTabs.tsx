import Link from "next/link";

export type AppTab = { id: string; label: string; count?: number };

/**
 * Tabs for a server-rendered admin screen (owner, 4 December 2026: one job
 * per view). Each tab is a link to the same page with `?tab=`, so it works
 * without JavaScript and the address can be shared. Client screens use the
 * same `app-tabs` look with buttons.
 */
export default function AppTabs({ base, tabs, current, label }: { base: string; tabs: AppTab[]; current: string; label: string }) {
  return (
    <nav className="app-tabs" aria-label={label}>
      {tabs.map((tab, index) => (
        <Link key={tab.id} href={index === 0 ? base : `${base}${base.includes("?") ? "&" : "?"}tab=${tab.id}`} className="app-tab" aria-current={tab.id === current ? "page" : undefined}>
          {tab.label}{tab.count ? <span className="app-tab-count">{tab.count}</span> : null}
        </Link>
      ))}
    </nav>
  );
}

/** The tab a request asks for, or the first one. */
export function pickTab(tabs: AppTab[], asked: string | string[] | undefined): string {
  const want = Array.isArray(asked) ? asked[0] : asked;
  return tabs.some((tab) => tab.id === want) ? (want as string) : tabs[0].id;
}
