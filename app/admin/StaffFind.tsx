"use client";
import { useRef, useState, useEffect } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { SECTIONS } from "./finance/FinanceNav.tsx";

type Destination = { href: string; label: string; term?: string };
export default function StaffFind({
  finance,
  admin,
}: {
  finance: boolean;
  admin: boolean;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [term, setTerm] = useState("");
  const path = usePathname();
  useEffect(() => {
    dialog.current?.close();
  }, [path]);
  useEffect(() => {
    const open = (e: KeyboardEvent) => {
      if (
        (e.ctrlKey || e.metaKey) &&
        e.key.toLowerCase() === "k" &&
        !document.querySelector("dialog[open]")
      ) {
        e.preventDefault();
        dialog.current?.showModal();
      }
    };
    document.addEventListener("keydown", open);
    return () => document.removeEventListener("keydown", open);
  }, []);
  const shortcuts: Destination[] = [
    { href: "/admin", label: "Dashboard", term: "home today" },
    {
      href: "/admin/lead-manager",
      label: "Lead manager",
      term: "sales prospects",
    },
    { href: "/scopes", label: "Scopes", term: "scope of work create project" },
    ...(finance
      ? [
          { href: "/admin/growth", label: "Marketing & growth", term: "sales leads signs source campaigns ads spend partners weekly goals" },
          {
            href: "/admin/finance/portal",
            label: "Portal access",
            term: "customers jobs photos clients sign in invites messages",
          },
          { href: "/admin/finance/projects", label: "Jobs", term: "projects budget cost margin lines estimates collected over under" },
          { href: "/admin/finance/cash-forecast", label: "Cash forecast", term: "runway test what if what-if mock scenarios money payments month simulation calendar" },
          { href: "/admin/finance/customers", label: "Client invoices", term: "customers collections accounts receivable ar overdue" },
          { href: "/admin/finance/vendors", label: "Contractors and vendors", term: "directory compliance subcontractor insurance" },
          {
            href: "/admin/finance/health",
            label: "System health",
            term: "Google Drive QuickBooks contacts hubspot sync connections",
          },
        ]
      : []),
    ...(admin
      ? [
          { href: "/admin/pricing", label: "Pricing", term: "cost book" },
          { href: "/admin/lead-manager/meta", label: "Meta lead intake" },
          { href: "/admin/p5-estimators", label: "Estimator setup", term: "estimates hours costs" },
          { href: "/admin/p5-estimators/project-review", label: "Estimate review" },
          { href: "/admin/p5-estimators/qa-recovery", label: "Recover a saved reading" },
        ]
      : []),
    { href: "/admin/kb", label: "Knowledge Center", term: "guide help" },
    { href: "/admin/kb/ask", label: "Ask P5" },
    { href: "/admin/kb/search", label: "Search articles" },
  ];
  const groups: { label: string; items: Destination[] }[] = [
    { label: "Shortcuts", items: shortcuts },
    ...(finance
      ? SECTIONS.map((s) => ({
          label: s.label,
          items: s.items.filter(
            (i) => !shortcuts.some((d) => i.href === d.href),
          ),
        }))
      : []),
  ];
  const words = term.trim().toLowerCase().split(/[\s-]+/);
  const matches = groups
    .map((g) => ({
      ...g,
      items: g.items.filter((i) =>
        words.every((w) =>
          [g.label, i.label, i.term, i.href]
            .join(" ")
            .toLowerCase()
            .includes(w),
        ),
      ),
    }))
    .filter((g) => g.items.length);
  return (
    <>
      <button
        type="button"
        className="staff-find"
        aria-haspopup="dialog"
        aria-label="Find a page"
        onClick={() => dialog.current?.showModal()}
      >
        <svg
          width="19"
          height="19"
          viewBox="0 0 24 24"
          stroke="currentColor"
          fill="none"
          strokeWidth="2"
          aria-hidden="true"
        >
          <circle cx="10" cy="10" r="7" />
          <path d="m15 15 6 6" />
        </svg>
        <span>Find</span>
      </button>
      <dialog
        className="staff-dialog"
        ref={dialog}
        aria-labelledby="staff-title"
        onClose={() => setTerm("")}
      >
        <div className="staff-dialog-head">
          <strong id="staff-title">Find a page</strong>
          <button onClick={() => dialog.current?.close()} type="button">
            Close
          </button>
        </div>
        <input
          type="search"
          autoFocus
          placeholder="Search pages or tasks"
          aria-label="Search admin pages"
          value={term}
          onChange={(e) => setTerm(e.target.value)}
          onKeyDown={(e) => {
            if (
              e.key === "Enter" &&
              !e.nativeEvent.isComposing &&
              matches.length
            ) {
              e.preventDefault();
              dialog.current?.querySelector("a")?.click();
            }
          }}
        />
        <div className="staff-list">
          {matches.length === 0 && (
            <p role="status">No matching pages. Try a shorter search.</p>
          )}
          {matches.map((g) => (
            <div key={g.label}>
              <h2>{g.label}</h2>
              {g.items.map((i) => (
                <Link
                  key={i.href}
                  href={i.href}
                  prefetch={false}
                  aria-current={i.href === path ? "page" : undefined}
                  onClick={() => dialog.current?.close()}
                >
                  {i.label}
                  <span aria-hidden="true">›</span>
                </Link>
              ))}
            </div>
          ))}
        </div>
      </dialog>
    </>
  );
}
