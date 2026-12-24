import type { Change, Move, Snapshot } from "./model.ts";

export type CashMatch = {
    planned: Move;
    actual: Move;
    remaining: number;
    reason: string;
};
export const protectedMove = (m: Move) => !!m.committed || m.source === "QuickBooks" || m.source === "Reserve hold";

// A forecast can move a payment without rewriting the signed price.
// Cost-plus work, proposals and hypothetical additions have no fixed draw.
export const contractReceipt = (m: Move) => m.amount>0 && !m.optionalScope && !m.simulation &&
    ((m.source==="Progress plan" && (m.progress?.phase==="base" || m.progress?.phase==="lender")) ||
    (m.source==="Milestone" && m.kind==="Client payment"));

const key = (text: string) => text.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();
const daysApart = (a: Move, b: Move) => Math.abs(Date.parse(a.date) - Date.parse(b.date)) / 86400000;
const referencePattern = /(?:^|\s)(?:invoice|inv|bill)\b\.?\s*(?:no\.?\s*)?#?\s*([\w-]*\d[\w-]*)\s*$/i;
const document = (m: Move) => (m.document || referencePattern.exec(m.label)?.[1] || "").trim().toLowerCase();

function party(m: Move) {
    // QBO and the registry use "Party · product/document". Never use a
    // substring, a branch of the customer tree or a transaction type as a name.
    const raw = m.party || m.label.split("·")[0].replace(referencePattern, "");
    const name = key(raw);
    if (name.length < 3 || /^(?:bill|payment|invoice|purchase|card charge|billpayment|expense|deposit|transfer|unknown|no vendor|other|due)(?: \d+)?$/.test(name))
        return "";
    return name;
}

const add = (map: Map<string, Move[]>, id: string, m: Move) => {
    const list = map.get(id) ?? [];
    list.push(m);
    map.set(id, list);
};

// An open document is authoritative. Only a competing plan, registry item
// or template can be parked. Distinct QBO documents are never merged.
function priority(m: Move) {
    if (m.source === "Operating plan") return 3;
    if (m.source === "QuickBooks schedule") return 2;
    if (m.source === "Registry") return 1;
    return 0;
}

function competes(plan: Move, other: Move) {
    if (plan.source === other.source)
        return plan.source === "Operating plan" && plan.kind === other.kind &&
            plan.date === other.date && key(plan.label) === key(other.label);
    if (priority(plan) <= priority(other)) return false;
    if (plan.source === "Registry" && other.source !== "QuickBooks") return false;
    if (plan.template && !["QuickBooks", "Registry"].includes(other.source)) return false;

    const ref = document(plan), known = document(other);
    if (ref && known && ref !== known) return false;
    const match = party(plan) && party(plan) === party(other);
    if (ref && ref === known && (match || (plan.job && plan.amount > 0)) &&
        (plan.amount === other.amount || plan.amount === other.faceAmount)) return true;
    if (plan.amount !== other.amount) return false;
    if (match) return plan.date === other.date ||
        (!!(plan.party || other.party) && daysApart(plan, other) <= (plan.template ? 5 : 3));
    // Preserve the existing review queue for exact collisions with an
    // unnamed open document. A known different vendor is not a duplicate.
    return plan.date === other.date && !other.party && (!party(other) || !party(plan));
}

function canSettle(m: Move) {
    if (m.simulation || m.needsDate || !m.date || !m.amount) return false;
    if (m.source === "Registry") return ["Subscription", "Insurance"].includes(m.kind);
    if (m.source !== "Operating plan" && m.source !== "QuickBooks schedule") return false;
    if (m.amount > 0) return m.kind === "Client payment" && m.job > 0;
    return !["Card payment", "Debt service", "Tax", "Distribution", "Financing"].includes(m.kind);
}

function evidence(plan: Move, actual: Move) {
    if (!(daysApart(plan, actual) <= 3) || plan.job !== actual.job ||
        Math.sign(plan.amount) !== Math.sign(actual.amount)) return "";
    const ref = document(plan), known = document(actual);
    if (ref && known && ref !== known) return "";
    if (plan.template && actual.template && plan.template !== actual.template) return "";
    const sameParty = party(plan) && party(plan) === party(actual);
    if (ref && ref === known && (sameParty || (plan.job && plan.amount > 0)) &&
        Math.abs(actual.amount) <= Math.abs(plan.amount))
        return "Same document and project";
    if (plan.amount !== actual.amount) return "";
    if (plan.template && actual.template === plan.template)
        return "Same recurring template and amount";
    return sameParty ? "Same party, amount and project within three days" : "";
}

function findPayments(plans: Move[], data: Snapshot): CashMatch[] {
    // Require a unique candidate in both directions. One posted transaction
    // must never settle two plans, even when two source windows overlap.
    if (!data.connected || !data.fresh) return [];
    const ids = new Map<string, Move>();
    const conflicts = new Set<string>();
    for (const a of data.actuals) {
        if (!a.id || a.source !== "QuickBooks" || a.simulation || a.estimated || !a.date || a.date > data.today) continue;
        if (!(a.amount > 0 && a.kind === "Payment") &&
            !(a.amount < 0 && ["Purchase", "BillPayment", "Card charge"].includes(a.kind))) continue;
        const other = ids.get(a.id);
        if (other && (other.job !== a.job || other.amount !== a.amount || other.date !== a.date ||
            party(other) !== party(a) || other.template !== a.template || document(other) !== document(a)))
            conflicts.add(a.id);
        ids.set(a.id, a);
    }
    const byAmount = new Map<string, Move[]>(), byDoc = new Map<string, Move[]>();
    for (const actual of ids.values()) {
        if (conflicts.has(actual.id)) continue;
        add(byAmount, actual.job + ":" + actual.amount, actual);
        if (document(actual)) add(byDoc, actual.job + ":" + document(actual), actual);
    }
    const possible = new Map<string, CashMatch[]>();
    const uses = new Map<string, number>();
    for (const planned of plans) {
        if (!canSettle(planned) || Date.parse(planned.date) > Date.parse(data.today) + 3 * 86400000) continue;
        const candidates = new Set(byAmount.get(planned.job + ":" + planned.amount));
        for (const m of byDoc.get(planned.job + ":" + document(planned)) ?? []) candidates.add(m);
        for (const actual of candidates) {
            const reason = evidence(planned, actual);
            if (!reason) continue;
            uses.set(actual.id, (uses.get(actual.id) ?? 0) + 1);
            const options = possible.get(planned.id) ?? [];
            options.push({planned, actual, remaining: planned.amount - actual.amount, reason});
            possible.set(planned.id, options);
        }
    }
    return Array.from(possible.values())
        .filter(rows => rows.length === 1 && uses.get(rows[0].actual.id) === 1)
        .map(rows => rows[0]);
}

export function reconcileMoves(expanded: Move[], data: Snapshot, adjust: Map<string, Change>) {
    const settled = new Set<string>(), duplicates: Move[] = [], replaced: Move[] = [];
    const issued = new Set((data.postedTemplates ?? []).map(t => t.template + ":" + t.date));
    const active = new Map<string, Move>(), covered = new Set<string>();
    const cover = (e: Move, proof: Move) => {
        if (e.job || !e.included || e.amount >= 0) return;
        // A template, invoice and payment can all describe one expense.
        const id = proof.template ? "template:" + proof.template + ":" + proof.date : proof.id;
        if (covered.has(id)) return;
        covered.add(id);
        replaced.push(e);
    };
    for (const e of expanded) {
        if (active.has(e.id) || settled.has(e.id)) continue;
        if (e.source === "QuickBooks schedule" && e.template && issued.has(e.template + ":" + e.date) && !adjust.has(e.id)) {
            cover(e,e);
            settled.add(e.id);
        } else active.set(e.id, e);
    }
    const sources = new Map<string, Move[]>(), byParty = new Map<string, Move[]>(), byDoc = new Map<string, Move[]>();
    const claimed = new Set<string>();
    for (const m of [...active.values()].sort((a, b) => priority(a) - priority(b))) {
        if (m.simulation || !m.amount || (adjust.get(m.id)?.skip && !protectedMove(m))) continue;
        const id = m.job + ":" + m.amount, name = party(m);
        const ref = document(m);
        if (priority(m) && !adjust.has(m.id)) {
            const available = (x: Move) => !claimed.has(x.id + ":" + m.source) && competes(m, x);
            const other = (ref ? byDoc.get(m.job + ":" + ref)?.find(available) : undefined) ??
                (m.date ? sources.get(id + ":" + m.date)?.find(available) : undefined) ??
                (name ? byParty.get(id + ":" + name)?.find(available) : undefined);
            if (other) {
                claimed.add(other.id + ":" + m.source);
                if (other.source === "QuickBooks") cover(m,other);
                active.delete(m.id);
                settled.add(m.id);
                duplicates.push({...m, source: "Possible duplicate"});
                continue;
            }
        }
        if (ref && m.source === "QuickBooks") add(byDoc, m.job + ":" + ref, m);
        add(sources, id + ":" + m.date, m);
        if (name && m.source !== "Operating plan") add(byParty, id + ":" + name, m);
    }
    // A date edit moves the expected settlement window. It never makes an
    // already posted payment available for a second disbursement.
    const plans = [...active.values()].flatMap(m => {
        const edit = adjust.get(m.id);
        if (!edit) return [m];
        if (edit.skip || (edit.amount !== undefined && edit.amount !== m.amount)) return [];
        return [{...m, date: edit.date || m.date, needsDate: !edit.date && m.needsDate}];
    });
    const matches = findPayments(plans, data);
    for (const {planned, actual, remaining} of matches) {
        cover({...planned, amount: actual.amount},actual);
        if (remaining) active.set(planned.id, {...active.get(planned.id)!, amount: remaining});
        else {
            active.delete(planned.id);
            settled.add(planned.id);
        }
    }
    return {scheduled: [...active.values()], replaced, duplicates, matches, settled};
}
