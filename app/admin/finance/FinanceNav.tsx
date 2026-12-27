"use client";

/**
 * Finance navigation.
 *
 * Nineteen equal-weight tabs is not a menu, it is a wall. This groups them into
 * a handful of destinations that match what someone actually came here to do,
 * and only shows the detail tabs for wherever they are. Every old route still
 * works; what changed is how much you have to look at to find one.
 */

import Link from "next/link";
import { useRef, useEffect } from "react";
import { usePathname } from "next/navigation";

type Item = { href: string; label: string };
type Section = { href: string; label: string; blurb: string; items: Item[] };

export const SECTIONS: Section[] = [
  {
    href: "/admin/finance",
    label: "Today",
    blurb: "What needs you, and this morning's snapshot",
    items: [
      { href: "/admin/finance", label: "Money Map" },
      { href: "/admin/finance/alerts", label: "Needs your attention" },
      { href: "/admin/finance/position", label: "Where we stand" },
      { href: "/admin/finance/daily-report", label: "Daily snapshot" },
      { href: "/admin/finance/data-quality", label: "QuickBooks check" },
    ],
  },
  {
    href: "/admin/finance/money-run",
    label: "Money",
    blurb: "What is safe to pay, and what is coming",
    items: [
      { href: "/admin/finance/cash-forecast", label: "Money Map and CFO" },
      { href: "/admin/finance/money-run", label: "Weekly payments" },
      { href: "/admin/finance/customers", label: "Client invoices" },
      { href: "/admin/finance/bills", label: "Bills to pay" },
    ],
  },
  {
    href: "/admin/finance/projects",
    label: "Jobs",
    blurb: "Job health, funding and draws",
    items: [
      { href: "/admin/finance/projects", label: "Jobs" },
      { href: "/admin/finance/margins", label: "Margins" },
      { href: "/admin/finance/funding", label: "Client funding" },
      { href: "/admin/finance/draws", label: "Lender draws" },
      { href: "/admin/finance/reports", label: "Work in progress and reports" },
    ],
  },
  {
    href: "/admin/finance/vendors",
    label: "Vendors",
    blurb: "Compliance, subcontracts and holds",
    items: [
      { href: "/admin/finance/vendors", label: "Contractors and vendors" },
      { href: "/admin/finance/subcontracts", label: "Subcontracts" },
      { href: "/admin/finance/contracts", label: "Contracts & documents" },
    ],
  },
  {
    href: "/admin/finance/owners",
    label: "Company",
    blurb: "Owners, assets, obligations and tax",
    items: [
      { href: "/admin/finance/owners", label: "Owners" },
      { href: "/admin/finance/assets", label: "Assets & debt" },
      { href: "/admin/finance/registries", label: "Subscriptions & insurance" },
      { href: "/admin/finance/tax", label: "Tax center" },
    ],
  },
  {
    href: "/admin/finance/settings",
    label: "Setup",
    blurb: "Settings, portal access and system health",
    items: [
      { href: "/admin/finance/settings", label: "Settings" },
      { href: "/admin/finance/portal", label: "Client and vendor portals" },
      { href: "/admin/finance/health", label: "System health" },
    ],
  },
];

/** The section owning a path - longest matching item wins, so /draws/1 works. */
function activeSection(pathname: string): Section {
  let best: { section: Section; length: number } | null = null;
  for (const section of SECTIONS) {
    for (const item of section.items) {
      const matches =
        pathname === item.href || pathname.startsWith(`${item.href}/`);
      if (matches && (!best || item.href.length > best.length)) {
        best = { section, length: item.href.length };
      }
    }
  }
  return best?.section ?? SECTIONS[0];
}

export default function FinanceNav() {
  const pathname = usePathname() ?? "/admin/finance";
  const section = activeSection(pathname);

  const current = section.items
    .filter((i) => pathname === i.href || pathname.startsWith(i.href + "/"))
    .sort((a, b) => b.href.length - a.href.length)[0];
  const menu = useRef<HTMLDetailsElement>(null);
  useEffect(() => {
    if (menu.current) menu.current.open = false;
  }, [pathname]);
  return (
    <details
      ref={menu}
      className="staff-switch no-print"
      onKeyDown={(e) => {
        if (e.key === "Escape" && menu.current?.open) {
          menu.current.open = false;
          menu.current.querySelector("summary")?.focus();
        }
      }}
    >
      <summary>
        <span>
          Finance <span aria-hidden="true">/</span> <b>{pathname === "/admin/finance" || pathname === "/admin/finance/cash-forecast" ? "Money Map" : section.label}</b>
        </span>
        <span>
          All pages <span aria-hidden="true">⌄</span>
        </span>
      </summary>
      <nav className="staff-list" aria-label="Finance pages">
        {SECTIONS.map((s) => (
          <div key={s.label}>
            <h2>{s.label}</h2>
            {s.items.map((i) => (
              <Link
                key={i.href}
                href={i.href}
                prefetch={false}
                aria-current={i.href === current?.href ? "page" : undefined}
                onClick={() => {
                  if (menu.current) menu.current.open = false;
                }}
              >
                {i.label}
                <span aria-hidden="true">›</span>
              </Link>
            ))}
          </div>
        ))}
      </nav>
    </details>
  );
}
