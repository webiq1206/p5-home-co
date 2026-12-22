import {drawPayroll} from "../../../lib/finance/p5-labor.ts";
import {classifyJobs, collectIssues, enabled, keepObligation, type Decision, type Stage} from "./projects.ts";
// All amounts inside the planner are integer cents. Dates are Boise civil dates.
import { budgetTotal, monthlyBudget, costName, type Allowance, type OperatingBudget, type ActualMonth } from "./cost-rules.ts";
export const cents = (dollars: number | string) => Math.round(Number(dollars) * 100);
export const money = (value: number) => ((value===0?0:value) / 100).toLocaleString("en-US", { style: "currency", currency: "USD" });
export const day = (s: string, n = 0) => new Date(Date.parse(s + "T00:00:00Z") + 86400000 * n).toISOString().slice(0, 10);
export const between = (a: string, b: string) => Math.round((Date.parse(b) - Date.parse(a)) / 86400000);
export function month(s: string, n: number) {
    const [y, m, d] = s.split("-").map(Number);
    return new Date(Date.UTC(y, m - 1 + n, Math.min(d, new Date(Date.UTC(y, m + n, 0)).getUTCDate()))).toISOString().slice(0, 10);
}
export function monthsUntil(start: string, end: string) {
    const n = (+end.slice(0, 4) - +start.slice(0, 4)) * 12 + +end.slice(5, 7) - +start.slice(5, 7);
    const whole = month(start, n) > end ? n - 1 : n;
    return whole + between(month(start, whole), end) / between(month(start, whole), month(start, whole + 1));
}
export const periodEnd = (start: string) => day(month(start, 24), -1);
export const cadences = ["Once", "Weekly", "Biweekly", "15th & month end", "Monthly", "Quarterly", "Annual"] as const;
export type Cadence = typeof cadences[number];
export const kinds = ["Client payment", "Contractor", "Materials", "Equipment", "Payroll", "Owner pay", "Payroll tax", "Benefits", "Job labor", "Permits", "Freight", "Facilities", "Vehicle", "Content", "Accounting", "Licenses", "Contingency", "Fees", "Project cost", "Distribution", "Subscription", "Insurance", "Overhead", "Advertising", "Tax", "Debt service", "Card payment", "Financing", "Other income", "Other expense"] as const;
export const presets = ["Conservative", "Expected", "Optimistic"] as const;
export type Mode = typeof presets[number];
export type Entry = {
    id: string;
    label: string;
    date: string;
    amount: number;
    kind: string;
    job: number;
    repeat: Cadence;
    end: string;
    estimated: boolean;
    included: boolean;
};
export type Change = {
    id: string;
    date: string;
    skip: boolean;
};
export type TrialJob = {
    id:string; name:string; start:string; finish:string; collect:string;
    revenue:number; cost:number; office:number;
};
export type Scenario = {
    trialJobs?:TrialJob[];
    id: string;
    name: string;
    entries: Entry[];
    changes: Change[];
    cancel: number[];
    include?: number[];
};
export type Rules = {
    reserve: number | null;
    burn: number | null;
    size: number;
    gross: number;
    sales: number;
    start: number;
    collection: number;
    late: number;
    overrun: number;
    early: number;
    savings: number;
};
export type Book = {
    base: Scenario;
    decisions?: Decision[];
    cases: Scenario[];
    rules: Rules;
    budget?: OperatingBudget;
};
export type Move = {
    salaryRemaining?:number; laborRemaining?:number;
    id: string;
    label: string;
    date: string;
    amount: number;
    job: number;
    kind: string;
    source: string;
    estimated: boolean;
    included?: boolean;
    link?: string;
    original?: string;
    repeat?: Cadence;
    end?: string;
    party?: string;
    simulation?: boolean;
    committed?: boolean;
    anchor?: number;
    template?: string;
    needsDate?: boolean;
    retimed?: boolean;
    invoiceOn?: string;
};
export type Job = {
    incomePlan?:{revenue:number;cost:number;office:number}|null;
    incomeIssue?:string;
    salaryRemaining?:number; laborRemaining?:number;
    id: number;
    name: string;
    brand: string;
    status: string;
    signed: boolean;
    stage?: Stage;
    basis?: string;
    accepted?: boolean;
    offer?: number;
    capped?: number;
    contract: number;
    approved: number;
    pending: number;
    collected: number;
    open: number;
    unbilled: number;
    budget: number;
    actual: number;
    paid: number;
    committed: number;
    remaining: number;
    net: number | null;
    gross: number | null;
    earned: number;
    held: number;
    finish: string;
    start: string;
    notes: string[];
};
export type Snapshot = {
    today: string;
    sync: string;
    balanceSync?: string;
    connected: boolean;
    fresh: boolean;
    warnings: string[];
    bank: number;
    operating: number;
    savings: number;
    undeposited: number;
    held: number;
    tax: number;
    reserve: number;
    cards: number;
    taxDue: number;
    burn: number;
    ar: number;
    ap: number;
    overdue: number;
    ytd: number | null;
    overhead?: Allowance[];
    actualMonths?: ActualMonth[];
    actualSync?: string;
    costsPosted?: {job:number; date:string; name:string; amount:number; paid:number}[];
    recurringSync?: string;
    postedTemplates?: {template:string;date:string}[];
    jobs: Job[];
    moves: Move[];
    pipeline: {
        label: string;
        amount: number;
        stage: string;
        job?: number;
    }[];
    accounts: {
        name: string;
        balance: number;
    }[];
    actuals: Move[];
};
export type Saved = {
    viewer?: number;
    version: string;
    book: Book;
    history: string[];
};
export const blank = (name: string, id: string): Scenario => ({ id, name, entries: [], changes: [], cancel: [] });
export const defaults = (): Book => ({ base: blank("Operating plan", "base"), cases: [], rules: { reserve: null, burn: null, size: 0, gross: 0, sales: 30, start: 14, collection: 30, late: 14, overrun: 10, early: 7, savings: 5 } });
export const sum = (moves: Move[]) => moves.reduce((s, e) => s + e.amount, 0);
export function recurring(m: Move, start: string, end: string): Move[] {
    if (!m.repeat || m.repeat === "Once" || !m.date)
        return [m];
    if (m.repeat === "15th & month end") {
        const out: Move[] = [];
        for (let first = start.slice(0, 7) + "-01"; first <= end; first = month(first, 1)) {
            for (const date of [day(first, 14), day(month(first, 1), -1)])
                if (date >= start && date >= m.date && date <= end && (!m.end || date <= m.end))
                    out.push({ ...m, id: m.id + "@" + date, date });
        }
        return out;
    }
    const interval = m.repeat === "Weekly" ? 7 : m.repeat === "Biweekly" ? 14 : 0;
    const step = m.repeat === "Annual" ? 12 : m.repeat === "Quarterly" ? 3 : 1;
    const rows: Move[] = [];
    for (let i = interval ? Math.max(0, Math.floor(between(m.date, start) / interval)) : Math.max(0, Math.floor(monthsUntil(m.date, start) / step));; i++) {
        let date = interval ? day(m.date, i * interval) : month(m.date, i * step);
        if (m.anchor && i && !interval) {
            const first = date.slice(0, 7) + "-01";
            date = day(first, Math.min(m.anchor, between(first, month(first, 1))) - 1);
        }
        if (date > end || (m.end && date > m.end))
            break;
        if (date >= start)
            rows.push({ ...m, id: m.id + "@" + date, date });
    }
    return rows;
}
export function spread(amount: number, start: string, finish: string): [
    string,
    number
][] {
    const n = Math.max(1, Math.ceil((between(start, finish) + 1) / 7));
    return Array.from({ length: n }, (_, i) => [day(start, 7 * i), Math.round(amount * ((i + 1) / n)) - Math.round(amount * (i / n))] as [
        string,
        number
    ]);
}
const fixed = (date: string, amount: number, label: string, kind: string, id: string, job = 0): Move => ({ date, amount, label, kind, id, job, estimated: true, source: "Allowance" });
export function assumptions(d: Snapshot, r: Rules, budget?:OperatingBudget, decisions?: Decision[]) {
    const known = classifyJobs(d.jobs,{decisions}).filter(j => j.signed && j.gross !== null && j.contract + j.approved > 0);
    const value = known.reduce((s, j) => s + j.contract + j.approved, 0);
    const size = r.size || (known.length ? Math.round(value / known.length) : 0);
    const gross = r.gross || (value ? Math.round(10000 * known.reduce((s, j) => s + (j.gross ?? 0), 0) / value) / 100 : 0);
    return { size, gross, burn: r.burn ?? (budget?budgetTotal(budget):d.burn), reserve: r.reserve ?? d.reserve };
}
export function plan(d: Snapshot, b: Book, mode: Mode, scenario?: Scenario) {
    const r = b.rules, { reserve, size, gross } = assumptions(d, r, b.budget, b.decisions);
    const start = d.today, end = periodEnd(start), adjust = new Map([...b.base.changes, ...(scenario?.changes ?? [])].map(c => [c.id, c]));
    const jobs = classifyJobs(d.jobs,b);
    const selected = new Set(jobs.filter(j=>enabled(j,scenario)).map(j=>j.id));
    const dropped = new Set([...jobs.filter(j=>!selected.has(j.id)).map(j=>j.id),...scenario?.cancel??[]]);
    const exceptions: Move[] = [], pending: Move[] = [], events: Move[] = [], removed: Move[] = [];
    const seen = new Set<string>(), errors: string[] = [];
    const push = (m: Move) => {
        if (seen.has(m.id))
            return;
        seen.add(m.id);
        const change = adjust.get(m.id);
        if (change?.skip || (dropped.has(m.job) && !keepObligation(m))) {
            removed.push(m);
            return;
        }
        const date = change?.date || m.date;
        const item = { ...m, date, original: m.date, retimed: !!change?.date };
        if (date > end) {
            errors.push("Some payments fall beyond the 24-month forecast.");
            return;
        }
        if (!date || (date < start && m.amount > 0) || (date < start && ["Operating plan", "What-if"].includes(m.source))) {
            pending.push(item);
            return;
        }
        if (date < start) {
            item.date = start;
            exceptions.push({...m, date, original:m.date});
        }
        if (item.amount > 0 && item.kind !== "Financing" && mode !== "Expected") {
            const shifted = day(item.date, mode === "Conservative" ? r.late : -r.early);
            item.date = shifted < start ? start : shifted;
        }
        if (item.amount < 0 && item.estimated && mode !== "Expected" && !["Debt service", "Card payment", "Distribution", "Tax"].includes(item.kind))
            item.amount = Math.round(item.amount * (100 + (mode === "Conservative" ? r.overrun : -r.savings)) / 100);
        if (item.date >= start && item.date <= end)
            events.push(item);
    };
    // Additional work affects cash on the chosen receipt date and as the work is
    // performed. Office recovery uses existing payroll, never a second payment.
    for (const job of scenario?.trialJobs??[]) {
        if(job.start<start)errors.push(job.name+" started before today. Update the what-if dates.");
        const prefix="trial:"+job.id+":";
        const trial = (date:string, amount:number, kind:string) => {
            if(!amount || date<start)return;
            push({...fixed(date,amount,job.name,kind,prefix+kind+":"+date),source:"Scenario job",simulation:true});
        };
        trial(job.collect,job.revenue,"Client payment");
        for(const [date,amount] of spread(job.cost-job.office,job.start,job.finish))
            trial(date,-amount,"Project cost");
    }
    const input: Move[] = [...d.moves, ...b.base.entries.map(e => ({ ...e, source: "Operating plan", committed: !!e.job && !e.estimated && e.amount<0 && !scenario?.cancel.includes(e.job) })), ...(scenario?.entries ?? []).map(e => ({ ...e, simulation: true, source: "What-if" }))];
    // Budget lines are allowances, never evidence of a duplicate payment.
    const eligible = input.filter(e=>{
        if (!dropped.has(e.job) && (!e.job || selected.has(e.job))) return true;
        if (e.source==="QuickBooks" || e.committed) return true;
        if (e.simulation && !scenario?.cancel.includes(e.job)) return true;
        if(e.source==="Operating plan") removed.push(e);
        return false;
    });
    const schedule=(j:typeof jobs[number])=>{
        const assumed=j.stage==="Potential"?day(start,r.sales+r.start):start;
        const begin=j.start>=start ? j.start : j.finish>=start ? start : assumed;
        const finish=j.finish>=begin ? j.finish : day(begin,90);
        return {begin,finish};
    };
    // A selected bid is a scenario only. Never stack alternative quotes,
    // posted invoices, deposits, or a manually entered receipt on the same bid.
    for(const j of jobs) {
        if (!selected.has(j.id) || j.stage!=="Potential" || !scenario) continue;
        if (eligible.some(e=>e.job===j.id && e.amount>0 && e.source!=="QuickBooks")) continue;
        const price=j.contract+j.approved;
        const available=Math.max(0, price>0 ? Math.min(j.unbilled,price-j.collected-j.open) : (j.offer??0)-j.collected-j.open);
        if (available>0) {
            const finish=day(schedule(j).finish,r.collection);
            eligible.push({id:"bid:"+j.id,job:j.id,label:j.name+" · estimated receipt",amount:available,
                date:finish,kind:"Client payment",source:"What-if",estimated:true,simulation:true,needsDate:true});
        }
    }
    const expanded = eligible.filter(e => e.source !== "Job budget").flatMap(e => {
        if(e.source==="Milestone" && !e.date && e.invoiceOn) {
            return [{...e,date:day(e.invoiceOn,r.collection),needsDate:true}];
        }
        return recurring(e,start,end);
    });
    // A matching manual entry is parked for review, never counted on top of a bill.
    const bookedKeys = new Set(expanded.filter(e => e.source === "QuickBooks").map(e => [e.job, e.date, e.amount].join(":")));
    const sourceKeys = new Set(expanded.filter(e => e.source !== "Operating plan" && !e.simulation).map(e => [e.job, e.date, e.amount].join(":")));
    const matches = new Set<string>();
    const otherSchedules = expanded.filter(e => e.source === "Registry" || e.source === "QuickBooks");
    const accepted: Move[] = [], replaced: Move[] = [];
    const issued = new Set((d.postedTemplates??[]).map(t=>t.template+":"+t.date));
    const actualsByMonth = new Map((d.actualMonths??[]).map(m=>[m.month,m.lines]));
    const templateAlreadyIssued = (m:Move) => m.template && issued.has(m.template+":"+m.date);
    for (const e of expanded) {
        const key = [e.job, e.date, e.amount].join(":");
        if (templateAlreadyIssued(e)) {
            if (!e.job && e.included) replaced.push(e);
            seen.add(e.id);
            continue;
        }
        const templateMatch = !!e.template ? otherSchedules.find(x =>
            x.job === e.job && x.amount === e.amount && (x.date === e.date ||
              (x.date && Math.abs(between(x.date,e.date)) <= 5 && e.party && x.label.toLowerCase().includes(e.party.toLowerCase())))) : undefined;
        if (!e.simulation && !adjust.has(e.id) && (templateMatch || (e.source === "Operating plan" && (sourceKeys.has(key) || matches.has(key + ":" + e.label.toLowerCase()))) || (e.source === "Registry" && bookedKeys.has(key) && e.amount !== 0))) {
            seen.add(e.id);
            if (!e.job && e.included && (bookedKeys.has(key) || templateMatch?.source === "QuickBooks"))
                replaced.push(e);
            pending.push({ ...e, source: "Possible duplicate" });
            continue;
        }
        matches.add(key + ":" + e.label.toLowerCase());
        if (!seen.has(e.id)) accepted.push(e);
        push(e);
    }
    // Subtract scheduled baseline amounts from existing budgets only. Added hypothetical
    // spending is always incremental. Re-timing a payment must not recreate its allowance.
    const parked = new Set(pending.map(e => e.id));
    const included = accepted.filter(e => e.included && e.amount < 0 && !e.simulation && !parked.has(e.id));
    // An explicit total replaces the automatic breakdown. With the automatic
    // budget an oversized renewal must never consume wages or ad allowances.
    const company = included.filter(e => !e.job);
    const regular = input.filter(e => !e.job && e.included && !e.simulation && e.amount < 0 && e.repeat && e.repeat !== "Once");
    const bySchedule = new Map<string, Move[]>();
    const byMonth = new Map<string, Move[]>();
    const index = (map:Map<string,Move[]>,key:string,m:Move) => {
        const list = map.get(key) ?? [];
        list.push(m);
        map.set(key,list);
    };
    for(const e of [...company,...replaced]){
        const original=e.date || adjust.get(e.id)?.date;
        if(!original) continue;
        index(byMonth,original.slice(0,7),e);
        if(e.id.includes("@"))index(bySchedule,e.id.slice(0,e.id.lastIndexOf("@")),e);
    }
    // Only finance plan inputs affect estimates. Paid history is already in
    // opening cash. The private budget supersedes past averages from its start.
    const budget = r.burn===null ? b.budget : undefined;
    const firstMonth=start.slice(0,7);
    const currentPayments=regular.filter(e=>e.date<start).flatMap(e=>recurring(e,firstMonth+"-01",day(start,-1)));
    for (let cursor = start; cursor <= end;) {
        const key = cursor.slice(0, 7), next = month(key + "-01", 1);
        const finish = next > end ? end : day(next, -1);
        const fraction = (between(cursor, finish) + 1) / between(key + "-01", next);
        const active = budget && budget.start<=finish ? budget : undefined;
        const separate = r.burn===null && (!!active || !!d.overhead?.length);
        const pools = active ? monthlyBudget(active) : separate ? d.overhead! : [{kind:"Overhead",amount:r.burn??d.burn}];
        const booked = new Map<string,number>();
        const bucket = (e:Move) => !separate || ["Other expense","Reimbursement"].includes(e.kind) ? "Overhead" : e.kind;
        for (const e of byMonth.get(key)??[])
            booked.set(bucket(e), (booked.get(bucket(e)) ?? 0) - e.amount);
        // A scheduled amount already in the opening balance must not return
        // as an allowance in a partial month. Keep posted and scheduled amounts
        // separate from actual history for variance reporting.
        const posted = new Map<string,number>();
        if(key===firstMonth && separate) {
            const prior = new Map<string,number>();
            for(const e of currentPayments)prior.set(bucket(e),(prior.get(bucket(e))??0)-e.amount);
            for(const line of actualsByMonth.get(key)??[])posted.set(line.kind,(posted.get(line.kind)??0)+line.amount);
            for(const [kind,amount] of prior)posted.set(kind,Math.max(posted.get(kind)??0,amount));
        }
        for (const e of regular) {
            const payments = bySchedule.get(e.id);
            if (!payments?.length || (e.end && e.end < cursor)) continue;
            const rate = e.repeat === "Annual" ? 1 : e.repeat === "Quarterly" ? 4 : e.repeat === "Weekly" ? 52 : e.repeat==="Biweekly"?26:0;
            if(!rate || (active && e.kind==="Owner pay"))continue;
            const equivalent = Math.round(-e.amount * rate / 12 * fraction);
            const current = -sum(payments.filter(x => x.date.startsWith(key)));
            if (equivalent > current && (e.date <= finish || rate <= 4 && month(e.date, -12/rate) < cursor))
                booked.set(bucket(e), (booked.get(bucket(e)) ?? 0) + equivalent - current);
        }
        let total = 0;
        for (const pool of pools) {
            const target = Math.round((total + pool.amount) * fraction) - Math.round(total * fraction);
            total += pool.amount;
            const covered=booked.get(pool.kind)??0;
            if(budget && !active && (pool.kind==="Owner pay" || pool.kind==="Advertising"))continue;
            if(active && pool.kind==="Owner pay"){
                // Round cumulative weekly pay to preserve the annual amount to
                // the cent. An explicit included amount covers that much pay.
                let scheduled=covered;
                for(let i=Math.max(0,Math.ceil(between(active.payday,cursor)/7));;i++){
                    const date=day(active.payday,i*7);
                    if(date>finish)break;
                    const pay=Math.round((i+1)*active.annual/52)-Math.round(i*active.annual/52);
                    const due=Math.max(0,pay-scheduled);
                    scheduled=Math.max(0,scheduled-pay);
                    if(due)push(fixed(date,-due,"Weekly owner pay · combined","Owner pay","payday:"+date));
                }
                continue;
            }
            const begin=active && pool.kind==="Advertising" && active.advertising>cursor?active.advertising:cursor;
            if(begin>finish)continue;
            const applicable=begin===cursor?target:Math.round(pool.amount*(between(begin,finish)+1)/between(key+"-01",next));
            const spent=Math.max(0,posted.get(pool.kind)??0);
            // Posted expenses can overlap an issued template or accrued bill.
            // Do not subtract that same covered amount twice.
            const amount=Math.max(0,Math.min(applicable-covered,pool.amount-spent));
            if (!amount) continue;
            const label = pool.kind === "Overhead" ? "Remaining overhead" : costName(pool.kind) + " · monthly allowance";
            const id = pool.kind === "Overhead" ? "overhead:" : "allowance:" + pool.kind + ":";
            for (const [date, amt] of spread(amount, begin, finish))
                if (amt) push(fixed(date, -amt, label, pool.kind, id + date));
        }
        cursor = next;
    }
    // Allocate only pay actually represented by this scenario, once across
    // concurrent projects. A lump sum overhead assumption proves no overlap.
    const payroll = events.filter(e=>!e.job && e.kind==="Owner pay" && e.amount<0 && !e.simulation &&
        (e.included || e.id.startsWith("payday:") || e.id.startsWith("allowance:Owner pay:")))
        .map(e=>({date:e.date, amount:-e.amount})).sort((x,y)=>x.date.localeCompare(y.date));
    for (const j of jobs) {
        if (!selected.has(j.id) || !j.remaining) continue;
        const {begin,finish}=schedule(j);
        const scheduled = -sum(included.filter(e=>e.job===j.id));
        let rest = Math.max(0,j.remaining-scheduled);
        const room = Math.max(0,rest-Math.max(0,j.committed-scheduled));
        let offset=drawPayroll(payroll,begin,finish,Math.min(room,j.salaryRemaining??0));
        let labor=Math.min(room,j.laborRemaining??0);
        const lines=d.moves.filter(e=>e.job===j.id && e.source==="Job budget" && e.amount<0)
            .sort((x,y)=>x.date.localeCompare(y.date));
        for(const line of lines) {
            const amount=Math.min(rest,-line.amount);
            if(!amount || !line.date)continue;
            const inHouse=Math.min(labor,line.laborRemaining??0,amount);
            const covered=Math.min(offset,line.salaryRemaining??0,inHouse);
            if(amount>covered)push({...line,amount:covered-amount});
            offset-=covered;
            labor-=inHouse;
            rest-=amount;
        }
        const own=Math.min(rest,labor);
        if(own>offset)
            for(const [date,amt] of spread(own-offset,begin,finish))
                if(amt)push(fixed(date,-amt,j.name+" · P5 labor","Job labor","p5labor:"+j.id+":"+date,j.id));
        rest-=own;
        if(rest)
            for(const [date,amt] of spread(rest,begin,finish))
                if(amt)push(fixed(date,-amt,j.name+" · work remaining","Project cost","etc:"+j.id+":"+date,j.id));
    }
    for (const id of adjust.keys())
        if (!seen.has(id))
            errors.push("A timing edit no longer matches a forecast item. Check saved adjustments.");
    const byDate = new Map<string, Move[]>();
    events.sort((a, b) => a.date.localeCompare(b.date) || a.amount - b.amount);
    for (const e of events) {
        const list = byDate.get(e.date) ?? [];
        list.push(e);
        byDate.set(e.date, list);
    }
    const floor = reserve + d.tax;
    let cash = d.bank, low = cash, lowDate = start, breach = cash < floor ? start : "", zero = cash <= 0 ? start : "";
    const days: Day[] = [];
    for (let date = start; date <= end; date = day(date, 1)) {
        const items = byDate.get(date) ?? [];
        const incoming = sum(items.filter(e => e.amount > 0)), outgoing = -sum(items.filter(e => e.amount < 0));
        const opening = cash;
        cash += incoming - outgoing;
        if (cash < low) {
            low = cash;
            lowDate = date;
        }
        if (!breach && cash < floor)
            breach = date;
        if (!zero && cash <= 0)
            zero = date;
        days.push({ date, opening, incoming, outgoing, cash, items });
    }
    const gap = Math.max(0, floor - low), salesNeeded = gross > 0 && gross <= 100 ? Math.ceil(gap * 100 / gross) : null;
    const sign = breach ? day(breach, -r.start - r.collection) : "";
    const lead = sign ? day(sign, -r.sales) : "";
    const plannedHolds = -sum(events.filter(m => m.amount < 0 && !m.estimated && !m.simulation && (m.source !== "QuickBooks" || m.kind === "Purchase order") && m.source !== "Reserve hold" && m.kind !== "Card payment" && m.date <= day(start, 29)));
    const free = d.bank - d.held - d.ap - d.cards - d.taxDue - floor - plannedHolds;
    const excludedPlans=removed.filter(m=>m.source==="Operating plan" && !adjust.get(m.id)?.skip);
    if(excludedPlans.length) errors.push(excludedPlans.length+" planned items belong to excluded projects. Review project status and entries in Plans.");
    const issues=collectIssues(d,jobs,selected,pending,exceptions,events,removed);
    return { start, end, jobs, selected, issues, plannedHolds, events, pending, exceptions, removed, errors: [...new Set(errors)], floor, free, days, low, lowDate, breach, zero, cash, gap, lead, sign, salesNeeded,
        jobsNeeded: salesNeeded !== null && size > 0 ? Math.ceil(salesNeeded / size) : null,
        safe: Math.max(0, Math.min(free, low - floor)), runway: zero ? monthsUntil(start, zero) : null };
}
export type Day = {
    date: string;
    opening: number;
    incoming: number;
    outgoing: number;
    cash: number;
    items: Move[];
};
export type Forecast = ReturnType<typeof plan>;
export const views = ["Day", "Week", "Month", "Quarter", "Half year", "Year"] as const;
export function periods(days: Day[], unit: typeof views[number]) {
    const groups = new Map<string, Day>();
    for (const v of days) {
        const date = v.date;
        const key = unit === "Day" ? date : unit === "Week" ? day(date, -((new Date(date).getUTCDay() + 6) % 7)) : unit === "Month" ? date.slice(0, 7) : unit === "Quarter" ? date.slice(0, 4) + " Q" + Math.ceil(+date.slice(5, 7) / 3) : unit==="Half year" ? date.slice(0,4)+" H"+(+date.slice(5,7)<=6?1:2) : date.slice(0, 4);
        const prev = groups.get(key);
        if (prev) {
            prev.cash = v.cash;
            prev.incoming += v.incoming;
            prev.outgoing += v.outgoing;
            prev.items.push(...v.items);
        }
        else
            groups.set(key, { ...v, items: [...v.items] });
    }
    return Array.from(groups, ([label, row]) => ({ label, ...row }));
}
