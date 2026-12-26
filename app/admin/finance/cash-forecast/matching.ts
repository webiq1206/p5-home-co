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
    if (plan.documentKey && other.documentKey && plan.documentKey !== other.documentKey) return false;
    const match = party(plan) && party(plan) === party(other);
    if (plan.documentKey && plan.documentKey === other.documentKey &&
        (plan.amount === other.amount || plan.amount === other.faceAmount)) return true;
    if (ref && ref === known && (match || (plan.job && plan.amount > 0)) &&
        (plan.amount === other.amount || plan.amount === other.faceAmount)) return true;
    if (plan.amount !== other.amount) return false;
    if (plan.template && plan.template === other.template && plan.date === other.date) return true;
    if (plan.job || ref) return false;
    if (match) return plan.date === other.date ||
        (!!(plan.party || other.party) && daysApart(plan, other) <= (plan.template ? 5 : 3));
    return false;
}

function canSettle(m: Move) {
    if (m.simulation || m.needsDate || !m.date || !m.amount) return false;
    if (m.source === "Registry") return ["Subscription", "Insurance"].includes(m.kind);
    if (m.source !== "Operating plan" && m.source !== "QuickBooks schedule") return false;
    if (m.amount > 0) return m.kind === "Client payment" && m.job > 0;
    return !["Card payment", "Debt service", "Tax", "Distribution", "Financing"].includes(m.kind);
}

function evidence(plan: Move, actual: Move) {
    if (plan.job !== actual.job ||
        Math.sign(plan.amount) !== Math.sign(actual.amount)) return "";
    const ref = document(plan), known = document(actual);
    if (ref && ref !== known) return "";
    if (plan.documentKey && plan.documentKey !== actual.documentKey) return "";
    if (plan.template && actual.template && plan.template !== actual.template) return "";
    const sameParty = party(plan) && party(plan) === party(actual);
    const close=daysApart(plan,actual)<=3;
    if (ref && ref === known && (sameParty || (plan.job && plan.amount > 0))) {
        if(Math.abs(actual.amount)>Math.abs(plan.amount))return "";
        // A changed collection date is not a second receivable. Require a
        // single linked document, same original value and explicit reference
        // for an extended date window. Never widen a recurring match.
        if(!close && (!actual.documentKey || plan.amount!==actual.faceAmount ||
            (plan.repeat && plan.repeat!=="Once") || !(daysApart(plan,actual)<=45)))return "";
        return close ? "Same document and project" : "Same linked document and original amount, different date";
    }
    if (!close) return "";
    if (plan.amount !== actual.amount) return "";
    if (plan.template && actual.template === plan.template)
        return "Same recurring template and amount";
    if (plan.job) return "";
    return sameParty ? "Same party, amount and project within three days" : "";
}

function findPayments(plans: Move[], data: Snapshot, alerts:Set<string>): CashMatch[] {
    // Require a unique candidate in both directions. One posted transaction
    // must never settle two plans, even when two source windows overlap.
    if (!data.connected || !data.fresh) return [];
    const ids = new Map<string, Move>();
    const conflicts = new Set<string>();
    const reversals:Move[]=[];
    for (const a of data.actuals) {
        if (!a.id || a.source !== "QuickBooks" || a.simulation || a.estimated || !a.date || a.date > data.today) continue;
        if (/credit|refund|reversal|void/i.test(a.kind)) reversals.push(a);
        const other = ids.get(a.id);
        if (other && (other.kind !== a.kind || other.job !== a.job || other.amount !== a.amount || other.date !== a.date ||
            party(other) !== party(a) || other.template !== a.template || document(other) !== document(a) ||
            other.documentKey!==a.documentKey || other.faceAmount!==a.faceAmount || other.documentBalance!==a.documentBalance))
            conflicts.add(a.id);
        ids.set(a.id, a);
    }
    if(conflicts.size) alerts.add("The same QuickBooks payment has different details. Check the original before spending.");
    const byAmount = new Map<string, Move[]>(), byDoc = new Map<string, Move[]>();
    for (const actual of ids.values()) {
        if (conflicts.has(actual.id)) continue;
        if (!(actual.amount > 0 && actual.kind === "Payment") &&
            !(actual.amount < 0 && ["Purchase", "BillPayment", "Card charge"].includes(actual.kind))) continue;
        add(byAmount, actual.job + ":" + actual.amount, actual);
        if (document(actual)) add(byDoc, actual.job + ":" + document(actual), actual);
    }
    const possible = new Map<string, CashMatch[]>();
    const uses = new Map<string, number>();
    for (const planned of plans) {
        if (!canSettle(planned) || Date.parse(planned.date) > Date.parse(data.today) + 45 * 86400000) continue;
        const candidates = new Set(byAmount.get(planned.job + ":" + planned.amount));
        for (const m of byDoc.get(planned.job + ":" + document(planned)) ?? []) candidates.add(m);
        for (const actual of candidates) {
            const reason = evidence(planned, actual);
            if (!reason) {
                if (planned.job && actual.amount===planned.amount && party(planned) && party(planned)===party(actual) &&
                    daysApart(planned,actual)<=3 && (!document(planned)||!document(actual)))
                    alerts.add(planned.label+" · Same project and amount. Link the bill or invoice before removing this payment.");
                continue;
            }
            uses.set(actual.id, (uses.get(actual.id) ?? 0) + 1);
            const options = possible.get(planned.id) ?? [];
            options.push({planned, actual, remaining: planned.amount - actual.amount, reason});
            possible.set(planned.id, options);
        }
    }
    const result:CashMatch[]=[];
    for(const rows of possible.values()){
        const {planned,actual}=rows[0];
        const ambiguous=rows.some(r=>uses.get(r.actual.id)!==1);
        const reversed=rows.some(({actual:a})=>reversals.some(r=>r.job===a.job &&
            (a.documentKey ? a.documentKey===r.documentKey :
                party(a) && party(a)===party(r) &&
                (document(a) ? document(a)===document(r) : r.amount===-a.amount && daysApart(a,r)<=3))));
        const sameDocument=!!document(planned) && !!actual.documentKey &&
            rows.every(r=>r.actual.documentKey===actual.documentKey && r.actual.faceAmount===planned.amount &&
                r.actual.documentBalance===actual.documentBalance && document(r.actual)===document(planned));
        const remaining=planned.amount-rows.reduce((n,r)=>n+r.actual.amount,0);
        const overpaid=!!remaining && Math.sign(remaining)!==Math.sign(planned.amount);
        if(ambiguous || reversed || overpaid || (rows.length>1&&!sameDocument) ||
            (document(planned) && actual.documentKey && !sameDocument) ||
            (sameDocument&&actual.documentBalance!=null&&actual.documentBalance!==remaining)){
            alerts.add(planned.label+" · Check the original document and payments. The amounts or links are unclear, so the plan was left unchanged.");
            continue;
        }
        // Returning each payment preserves the audit trail. Only the final
        // remainder is forecast, and no payment can cover two planned items.
        let due=planned.amount;
        for(const row of rows.sort((a,b)=>a.actual.date.localeCompare(b.actual.date)||a.actual.id.localeCompare(b.actual.id))){
            due-=row.actual.amount;
            result.push({...row,remaining:due,reason:rows.length>1?"Part payment on the same linked document":row.reason});
        }
    }
    return result;
}

export function reconcileMoves(expanded: Move[], data: Snapshot, adjust: Map<string, Change>) {
    const settled = new Set<string>(), duplicates: Move[] = [], replaced: Move[] = [];
    const conflicts=new Set<string>();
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
        const existing=active.get(e.id);
        if(existing){
            if(existing.amount!==e.amount || existing.date!==e.date || existing.job!==e.job || existing.source!==e.source ||
                document(existing)!==document(e))conflicts.add(e.label+" · Two records have the same ID but different details. Check before using this total.");
            continue;
        }
        if (settled.has(e.id)) continue;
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
        const edit=adjust.get(m.id);
        if (priority(m) && (!edit || (!!ref&&!edit.skip&&(edit.amount===undefined||edit.amount===m.amount)))) {
            const available = (x: Move) => !claimed.has(x.id + ":" + m.source) && competes(m, x);
            const collisions = sources.get(id + ":" + m.date) ?? [];
            const options = new Set([
                ...(ref ? byDoc.get(m.job + ":" + ref)??[] : []),
                ...(!edit&&m.date ? collisions : []),
                ...(!edit&&name ? byParty.get(id + ":" + name)??[] : [])
            ].filter(available));
            const other = options.size===1 ? [...options][0] : undefined;
            if (options.size>1 || (!edit&&!other&&collisions.some(x=>x.source==="QuickBooks" &&
                (!ref||!document(x)) && (!name||!party(x)||party(x)===name))))
                conflicts.add(m.label+" · Possible overlap with another payment. Both remain in the plan until the link is clear.");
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
    const matches = findPayments(plans, data, conflicts);
    for (const [idx,{planned, actual, remaining}] of matches.entries()) {
        if(matches[idx+1]?.planned.id!==planned.id)
            cover({...planned, amount: planned.amount-remaining},actual);
        if (remaining) active.set(planned.id, {...active.get(planned.id)!, amount: remaining});
        else {
            active.delete(planned.id);
            settled.add(planned.id);
        }
    }
    return {scheduled: [...active.values()], replaced, duplicates, matches, settled,conflicts:[...conflicts]};
}

type TradeLine={key:string;txnType:string;vendorId:string|null;description:string|null;paid:number;unpaid:number};
// The caller supplies just this project's costs. One vendor may have several
// contracts on it, plus separate purchases. A vendor total proves no allocation.
export function subcontractBalance(amount:number,vendor:string|null,ref:string|null,costs?:TradeLine[]){
    if(!vendor||!ref?.trim()||!costs||amount<=0)return {remaining:Math.max(0,amount),review:true};
    let review=false;
    const applied=new Map<string,number>();
    for(const line of costs){
        if(line.vendorId!==vendor)continue;
        if(!["Bill","Purchase","VendorCredit"].includes(line.txnType)){review=true;continue}
        const tags=(line.description??"").split(/[·\n]/).map(t=>/^subcontract\s*#\s*(.+)$/i.exec(t.trim())?.[1]?.trim()).filter(Boolean);
        if(tags.length!==1||!line.key){review=true;continue}
        if(tags[0]!==ref)continue;
        const value=Math.round(line.paid*100)+Math.round(line.unpaid*100);
        if(!Number.isSafeInteger(value)||applied.has(line.key)&&applied.get(line.key)!==value)
            return {remaining:amount,review:true};
        applied.set(line.key,value);
    }
    const spent=[...applied.values()].reduce((n,value)=>n+value,0);
    return {remaining:Math.max(0,amount-Math.max(0,spent)),review:review||spent<0||spent>amount};
}
