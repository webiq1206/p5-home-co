import {money, type Forecast, type Move} from "./model.ts";

const payroll = new Set(["Owner pay", "Payroll", "Payroll tax", "Benefits"]);
const normalize = (label:string) => label.toLowerCase().replace(/[^\p{L}\p{N}]+/gu," ").trim();

// Only check rows that actually moved the daily balance. Reconciliation may
// already have parked a competing plan entry or replaced it with a document.
export function cashDuplicates(f:Forecast):string[] {
    const jobs = new Map(f.jobs.map(j=>[j.id,j.name]));
    const describe = (m:Move) => [m.job && jobs.get(m.job), m.label.trim(), money(m.amount), m.date]
        .filter(Boolean).join(" · ");
    const seen = new Map<string,Move>();
    const reviews = new Set<string>();
    for (const {items} of f.days) {
        if (!items.length) continue;
        const costs = new Map<string,Move>();
        for (const m of items) {
            if (!m.amount || !m.date) continue;
            // Recurring payments have a separate full ID for each occurrence.
            if (m.id) {
                const first = seen.get(m.id);
                if (first) {
                    reviews.add("Possible duplicate payment · "+describe(first)+". This ID appears more than once. Check Calendar.");
                    continue;
                }
                seen.set(m.id,m);
            }
            if (!m.job || m.amount >= 0 || m.simulation || m.splitOf || payroll.has(m.kind)) continue;
            if (m.source !== "Operating plan" && m.source !== "Progress plan") continue;
            const label = normalize(m.label);
            if (!label || (m.needsDate && !m.retimed)) continue;
            // Different overdue installments can be held together on day one.
            const date = m.retimed ? m.date : m.original || m.date;
            const key = [m.job,date,m.amount,label].join(":");
            const other = costs.get(key);
            if (!other) costs.set(key,m);
            else if (other.source !== m.source) {
                const trade = m.source === "Progress plan" ? m : other;
                reviews.add("Possible duplicate cost · "+describe(trade)+". Check the matching entries in the operating and progress plans.");
            }
        }
    }
    return [...reviews];
}
