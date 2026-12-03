/**
 * Small pieces the position and project pages share. Server components only:
 * every chart is plain markup, so the pages work without JavaScript and print.
 */

import type { ReactNode } from "react";

import type { Health, LineFlag } from "../../lib/finance/position.ts";

export function usd(n: number | null | undefined, cents = false): string {
  if (n === null || n === undefined) return "Not set";
  return n.toLocaleString("en-US", {
    style: "currency", currency: "USD",
    minimumFractionDigits: cents ? 2 : 0, maximumFractionDigits: cents ? 2 : 0,
  });
}
export const pct = (n: number | null | undefined): string => (n === null || n === undefined ? "Not known" : `${n.toFixed(1)}%`);
export function day(iso: string | null | undefined): string {
  if (!iso) return "No date";
  const d = new Date(`${iso.slice(0, 10)}T12:00:00Z`);
  return d.toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" });
}
export function when(d: Date | null | undefined): string {
  if (!d) return "never";
  return new Date(d).toLocaleString("en-US", { timeZone: "America/Boise", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
}

export function Stat({ label, value, note, tone }: { label: string; value: string; note?: ReactNode; tone?: "good" | "bad" }) {
  return (
    <div className={`fd-stat${tone ? ` fd-stat-${tone}` : ""}`}>
      <span>{label}</span>
      <b>{value}</b>
      {note ? <small>{note}</small> : null}
    </div>
  );
}

export function HealthBadge({ health }: { health: Health }) {
  if (health === "good") return <span className="app-badge app-badge-good">On track</span>;
  if (health === "watch") return <span className="app-badge app-badge-wait">Keep an eye on</span>;
  return <span className="app-badge app-badge-bad">Needs a look</span>;
}

export function FlagBadge({ flag }: { flag: LineFlag }) {
  const tone = flag === "over budget" ? "app-badge-bad"
    : flag === "at risk" || flag === "in progress" ? "app-badge-wait"
      : flag === "complete" || flag === "under budget" ? "app-badge-good" : "";
  const word = flag === "upcoming" ? "Not started" : flag === "complete" ? "Finished" : flag[0].toUpperCase() + flag.slice(1);
  return <span className={`app-badge ${tone}`}>{word}</span>;
}

/** A filled bar. `value` and `of` are any two amounts; the label says what they are. */
export function Meter({ value, of, label, tone }: { value: number; of: number; label: string; tone?: "good" | "bad" }) {
  const share = of > 0 ? Math.max(0, Math.min(1, value / of)) : 0;
  return (
    <div className={`fd-meter${tone ? ` fd-meter-${tone}` : ""}`} role="img" aria-label={label}>
      <i style={{ width: `${Math.round(share * 100)}%` }} />
    </div>
  );
}

/** Columns scaled to the largest value. Negative values are drawn red. */
export function Bars({ values, label, first, last }: { values: number[]; label: string; first: string; last: string }) {
  const top = Math.max(1, ...values.map((v) => Math.abs(v)));
  return (
    <>
      <div className="fd-bars" role="img" aria-label={label}>
        {values.map((v, i) => (
          <i key={i} className={v < 0 ? "fd-neg" : undefined} style={{ height: `${Math.max(3, Math.round((Math.abs(v) / top) * 100))}%` }} />
        ))}
      </div>
      <div className="fd-bars-legend"><span>{first}</span><span>{last}</span></div>
    </>
  );
}
