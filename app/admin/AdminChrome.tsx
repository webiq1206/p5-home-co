/**
 * The shared admin chrome: the brand bar and the top-level section menu.
 *
 * Before this existed each section rendered its own header and there was no
 * way to move between them except by knowing the URL. One component now owns
 * the menu, so a section added here appears everywhere at once and the menu
 * can never disagree with itself.
 *
 * Finance is role-gated in its own layout; the link is hidden for roles that
 * would only be redirected away (unauthorized controls are not rendered).
 */

import Link from "next/link";
import StaffFind from "./StaffFind.tsx";
import {StaffHelp} from "./Walkthrough.tsx";

import type { SessionUser } from "../lib/auth.ts";

export type AdminSection = "dashboard" | "leads" | "scopes" | "finance" | "pricing" | "kb";

type Item = { id: AdminSection; href: string; label: string; tab: string; icon: string; financeOnly?: boolean; administratorOnly?: boolean };

/* `tab` is the short name under the icon in the phone tab bar; `label` is the
   full name everywhere else and the link's accessible name. Icons are single
   24px stroke paths so the bar needs no icon dependency. */
const SECTIONS: Item[] = [
  { id: "dashboard", href: "/admin", label: "Dashboard", tab: "Home", icon: "M3 11.5 12 4l9 7.5M5.5 10v9.5h13V10M10 19.5v-5h4v5" },
  { id: "leads", href: "/admin/lead-manager", label: "Lead Manager", tab: "Leads", icon: "M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8ZM4.5 20c.6-3.6 3.6-5.5 7.5-5.5s6.900 1.900 7.500 5.500" },
  { id: "scopes", href: "/scopes", label: "Scopes", tab: "Scopes", icon: "M7 3.500h10a1.500 1.500 0 0 1 1.500 1.500v14a1.500 1.500 0 0 1-1.500 1.500H7A1.500 1.500 0 0 1 5.500 19V5A1.500 1.500 0 0 1 7 3.500ZM9 8.500h6M9 12h6M9 15.500h3.500" },
  { id: "finance", href: "/admin/finance", label: "Finance", tab: "Finance", icon: "M4 20V10M9.300 20V4M14.700 20v-7M20 20V7.500", financeOnly: true },
  { id: "pricing", href: "/admin/pricing", label: "Pricing", tab: "Pricing", icon: "M12.500 3.500H20.500V11.500L11.500 20.500 3.500 12.500ZM16.500 7.500h.010", administratorOnly: true },
  { id: "kb", href: "/admin/kb", label: "Knowledge Center", tab: "Guide", icon: "M12 6.500C10 5 7 4.500 4 5v13.500c3-.5 6 0 8 1.500 2-1.500 5-2 8-1.500V5c-3-.5-6 0-8 1.500ZM12 6.500V20" },
];

export function canSeeFinance(role: SessionUser["role"]): boolean {
  return role === "administrator" || role === "manager";
}

export default function AdminChrome({
  user,
  active,
  subtitle,
}: {
  user: SessionUser;
  active: AdminSection;
  subtitle?: string;
}) {
  const finance = canSeeFinance(user.role);
  const items = SECTIONS.filter((s) => (!s.financeOnly || finance) && (!s.administratorOnly || user.role === "administrator"));

  return (
    <>
      <header className="admin-bar">
        <Link href="/admin" className="admin-brand">
          <span className="admin-mark" aria-hidden="true"/>
          <span className="admin-brand-text"><span className="sr-only">P5 </span><small>{subtitle ?? "Operations"}</small></span>
        </Link>
        <div className="admin-bar-right">
          <StaffHelp section={active} admin={user.role==="administrator"} finance={finance} viewer={user.id}/>
          <StaffFind finance={finance} admin={user.role==="administrator"}/>
          <span className="admin-who">
            {user.fullName} · {user.role.replace(/_/g, " ")}
          </span>
          <form action="/api/auth/signout" method="post">
            <button type="submit" className="admin-signout">
              Sign out
            </button>
          </form>
        </div>
      </header>

      <nav className="admin-nav" aria-label="Admin sections">
        {items.map((item) => (
          <Link
            key={item.id}
            href={item.href} prefetch={false}
            className={`admin-nav-link${item.id === active ? " admin-nav-link-active" : ""}`}
            aria-current={item.id === active ? "page" : undefined}
            aria-label={item.label}
          >
            <svg className="admin-nav-icon" viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <path d={item.icon} />
            </svg>
            <span className="admin-nav-full">{item.label}</span>
            <span className="admin-nav-short" aria-hidden="true">{item.tab}</span>
          </Link>
        ))}
      </nav>
    </>
  );
}
