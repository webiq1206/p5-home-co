import {planningCash} from "./bank-opening.ts";
import {applyJobPlanning,shiftEstimate,plannedAllowances,expenseOverride,ownerPaySplit,type Planning} from "./job-planning.ts";
import {lenderReceipt} from "./receipt-delay.ts";
import {drawPayroll} from "../../../lib/finance/p5-labor.ts";
import { contractReceipt, protectedMove, reconcileMoves } from "./matching.ts";
import {validDay} from "../margins/model.ts";
import {classifyJobs, collectIssues, enabled, keepObligation, type Decision, type Stage} from "./projects.ts";
// All amounts inside the planner are integer cents. Dates are Boise civil dates.
import { budgetTotal, monthlyBudget, twiceMonthlyPay, costName, type Allowance, type OperatingBudget, type ActualMonth } from "./cost-rules.ts";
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
// The rest of a month is its own stub. A full month starting on day one counts.
export const periodEnd = (start:string) => day(month(start.slice(0,7)+"-01",start.endsWith("-01")?36:37),-1);
export const maxTimingDays=1126; // 36 calendar months incl. leap day plus a 30-day stub
export const cadences = ["Once", "Weekly", "Biweekly", "1st & 15th", "15th & month end", "Monthly", "Quarterly", "Annual"] as const;
export type Cadence = typeof cadences[number];
export const kinds = ["Client payment", "Contractor", "Materials", "Equipment", "Payroll", "Owner pay", "Payroll tax", "Benefits", "Job labor", "Permits", "Freight", "Facilities", "Vehicle", "Content", "Accounting", "Licenses", "Contingency", "Fees", "Project cost", "Distribution", "Subscription", "Insurance", "Overhead", "Advertising", "Tax", "Debt service", "Card payment", "Financing", "Other income", "Other expense"] as const;
export const presets = ["Conservative", "Expected", "Optimistic"] as const;
export type Mode = typeof presets[number];
export type Entry = {
    shares?:{job:number;bp:number}[];
    principalOnly?:boolean;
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
    amount?: number;
};
export type TrialJob = {
    id:string; name:string; start:string; finish:string; collect:string;
    revenue:number; cost:number; office:number;
};
export type Scenario = Planning & {
    reservePlan?: import("./map-reserves.ts").ReservePlan;
    /** Private comparison only. Draft preferences never enter persisted plan data. */
    origin?:import("./scenario-origin.ts").ScenarioOrigin;
    keepOrigin?:boolean;
    trialJobs?:TrialJob[];
    dates?: {job:number; start:string; finish:string}[];
    overrun?: number;
    excludeKinds?: string[];
    id: string;
    name: string;
    entries: Entry[];
    changes: Change[];
    cancel: number[];
    include?: number[];
};
export type Rules = {
    minimum?:number;
    savingsBy?:string;
    stretch?:number|null;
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
export type Payer={id:string;job:number;amount:number;label:string;payer:"ICCU"|"Client"|"Other";lead?:number};
export type Verification={id:string;asOf:string;balance:number;external:number;add:number;subtract:number;proof:string};
export type TaxLink={id:string;label:string;date:string;amount:number;hold:number;proof:string};
export const isProvisionPayment=(m:Move)=>m.source==="Operating plan"&&!m.job&&!m.simulation&&!m.estimated&&m.kind==="Tax"&&m.amount<0;
export function provisionMatch(m:Move,link:TaxLink,hold:number){
    return isProvisionPayment(m)&&m.id===link.id&&m.label===link.label&&m.date===link.date&&
        m.amount===-link.amount&&link.hold===hold&&link.proof.trim().length>=2;
}
export type Book = {
    taxLinks?:TaxLink[];
    funds?:Payer[];
    verified?:Verification[];
    renewals?:{key:string;status:"Already included"|"Ended"|"Not applicable";until:string;last:string}[];
    base: Scenario;
    decisions?: Decision[];
    cases: Scenario[];
    rules: Rules;
    budget?: OperatingBudget;
};
export type Move = {
    milestoneName?:string;
    principalOnly?:boolean;
    /** Scenario installment that replaces part of an existing payment. */
    splitOf?:string;
    splitDate?:string;
    issuedOn?:string;
    paymentCostKey?:string;
    progress?:{gross:number;direct:number;credit:number;phase:string;condition:string;ref:string};
    projection?:string; ownerExpected?:boolean; optionalScope?:boolean; planPhase?:string;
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
    baseAmount?: number;
    repeat?: Cadence;
    end?: string;
    party?: string;
    /** Original invoice or bill reference, not a payment/check number. */
    document?: string;
    /** Unique QBO document type and ID, only for a single verified target. */
    documentKey?: string;
    documentBalance?: number;
    /** Signed, unsplit face value of an open document before partial settlement. */
    faceAmount?: number;
    simulation?: boolean;
    committed?: boolean;
    anchor?: number;
    template?: string;
    needsDate?: boolean;
    retimed?: boolean;
    invoiceOn?: string;
};
export type ProjectGuide = {
    terms:string;notes:string[];agreement:string;labor:[string,number][];
    statements:[string,number,number,number][];
};
export type Job = {
  drawLedger?:import("./draw-ledger.ts").DrawLedger;
    /** Already included in the private spent baseline, pending matching in the books. */
    unpostedCost?:number;
    salaryAssigned?:number;
    /** The matched QuickBooks projection drives the cost to finish. */
    liveCost?:boolean;
    /** Portion of remaining work already included in the pay schedule. */
    plannedPayroll?:number;
    constructionExcluded?:boolean;
    constructionReview?:boolean;
    previewHiddenPhases?:string[];
    constructionPlan?:{sheetCosts?:boolean;provisionalAsOf?:string;quotePrice?:number;received?:number;number:string;price:number;cost:number;labor:number;scheduled:number;credit:number;linkedPending?:number;source:"guide"|"qbo"};
    phasePlans?:{phase:string;start:string;finish:string;revenue:number;direct:number;office:number;draft?:boolean}[];
    progressOriginals?:{id:string; amount:number}[];
    officePlan?:{management:number;admin:number;accounting:number;rate:number;total:number;included:number;draft:boolean;basis:string};
    guide?:ProjectGuide;advanceBalance?:number;
    costLines?:{priorIssued?:number;documentKeys?:string[];docId?:string;lineId?:string;division:string;price:number|null;budget:number|null;projection?:number|null;actual:number;committed:number;complete:boolean}[];
    estimates?:{url:string;number:string;amount:number;status:string}[];
    registryKey?:string; uniqueCustomer?:boolean;
    progressBasis?:"bank"|"advance"|"fixed"|"invoice";
    plannedReserve?:{start:number;entries:{date:string;amount:number}[]};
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
    advanceChecks?:import("./advance-evidence.ts").AdvanceEvidence[];
    register?:import("./job-register.ts").Register;
    /** Local forecast switches only. Never part of a stored project, case or plan. */
    previewJobs?:{include:number[];exclude:number[]};
    budgetCoverage?:import("./budget-coverage.ts").BudgetCoverage;
    evidence?: import("../../../lib/finance/qbo/recovery.ts").FinanceSyncEvidence;
    bankPreview?:boolean;
    holdRelease?:string;
    bankRecord?:import("./bank-record.ts").BankRecord;
    bankObservation?:import("./bank-opening.ts").Opening;
    bankCheck?: import("./statement.ts").BankCheck;
    collectionHistory?:import("./collection-history.ts").CollectionHistory;
    reconciliation?:{id:string;name:string;balance:number|null;card:boolean}[];
    integrityChecks?:string[];
    reserveAccountsVerified?:boolean;
    reserveBuild?:{start:string;finish:string;protected:number;required?:number};
    taxBasis?:{rate:number;confirmed:boolean;book:number;calculated:number;source:string};
    progressDate?:string;progressFailed?:boolean;
    ownerPayPosted?:{date:string;amount:number;id?:string;owner?:string}[];
    today: string;
    /** Issued draws. Remaining is unposted to the opening QuickBooks balance.
     * Bank clearance is separate and must not reduce that amount a second time. */
    ownerDraw?: {postedOwners?:string[];date:string; total:number; remaining:number; cleared:number};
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
    if (m.repeat === "15th & month end" || m.repeat === "1st & 15th") {
        const out: Move[] = [];
        for (let first = start.slice(0, 7) + "-01"; first <= end; first = month(first, 1)) {
            for (const date of m.repeat==="1st & 15th" ? [first,day(first,14)] : [day(first, 14), day(month(first, 1), -1)])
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
    return { size, gross, burn: r.burn ?? (budget?budgetTotal(budget):d.burn), reserve: Math.max(d.reserveBuild?.required??0,r.reserve??d.reserve) };
}
// Existing saved plans express a split as a reduced payment and one extra
// installment. Recognize it only on a unique, cent-exact match, in both
// directions, within a job. All unrelated what-if entries stay incremental.
function scenarioPayments(d:Snapshot, b:Book, scenario:Scenario|undefined, selected:Set<number>,
    adjust:Map<string,Change>, errors:string[]):Move[] {
    if (!scenario?.entries.length) return [];
    const added:Move[]=scenario.entries.map(e=>({...e,simulation:true,source:"What-if"}));
    const originals=new Map(d.jobs.flatMap(job=>(job.progressOriginals??[])
        .map(row=>[row.id,{...row,job:job.id}] as const)));
    const current=new Map(d.moves.filter(m=>m.source==="Progress plan").map(m=>[m.id,m]));
    const pairs=scenario.changes.flatMap(edit=>{
        const original=originals.get(edit.id);
        if(!original || edit.skip || !edit.amount || Math.sign(edit.amount)!==Math.sign(original.amount))return [];
        const part=original.amount-edit.amount;
        if(Math.sign(part)!==Math.sign(original.amount))return [];
        const candidates=added.filter(e=>e.job===original.job && e.repeat==="Once" && e.amount===part &&
            (part>0 ? e.kind==="Client payment" : ["Materials","Contractor","Project cost","Equipment","Job labor"].includes(e.kind)));
        if(candidates.length>1)
            errors.push("More than one added payment fits the same split. All are included. Check the amounts in Plans before spending.");
        return candidates.length===1?[{entry:candidates[0],original}]:[];
    });
    return added.flatMap(entry=>{
        const matches=pairs.filter(p=>p.entry===entry);
        if(matches.length>1)
            errors.push(entry.label+" · This payment fits more than one split. It is included as extra money. Check the amounts in Plans.");
        if(matches.length!==1)return [entry];
        const {original}=matches[0];
        const source=current.get(original.id);
        if(!source || source.amount!==original.amount || !selected.has(entry.job)){
            // A source payment can be settled, reduced or switched off.
            // Keep any remaining source balance without either old installment.
            const base=b.base.changes.find(c=>c.id===original.id);
            if(base && base.amount===undefined)adjust.set(original.id,base);
            else adjust.delete(original.id);
            adjust.delete(entry.id);
            errors.push(entry.label+" · The original payment changed or is no longer active. The split was left out. Check the remaining amount in Plans.");
            return [];
        }
        // Count this installment toward the contract and the existing job
        // budget. Lender payments or credits stay on the original part only.
        return [{...entry,source:source.source,splitOf:original.id,splitDate:source.date,planPhase:source.planPhase,
            optionalScope:source.optionalScope,
            progress:source.progress?{...source.progress,gross:entry.amount,direct:0,credit:0}:undefined}];
    });
}
// Count the 1st and 15th through a civil date, inclusive. The same schedule
// drives both the CFO comparison and the reserve transfer planner.
function savingsIndex(date:string){
    return Number(date.slice(0,4))*24+Number(date.slice(5,7))*2+Number(date.slice(8)>="15");
}
export function reserveSchedule(d:Snapshot,r:Rules){
    const build=d.reserveBuild;
    return build&&r.savingsBy&&r.savingsBy>build.start?{...d,reserveBuild:{...build,finish:r.savingsBy}}:d;
}
export function goalOn(d:Snapshot,reserve:number,date:string) {
    const build=d.reserveBuild;
    if(!build)return reserve+d.tax;
    const target=Math.max(reserve,build.protected);
    if(date>=build.finish)return target+d.tax;
    if(date<build.start)return build.protected+d.tax;
    const first=savingsIndex(build.start)-Number(build.start.endsWith("-01")||build.start.endsWith("-15"));
    const total=savingsIndex(build.finish)-first;
    if(total<=0)return build.protected+d.tax;
    // Round cumulative shares, then fund only the gap to the latest target.
    // Missed dates carry forward and a refresh never restarts the clock.
    const progress=savingsIndex(date)-first;
    return d.tax+Math.max(build.protected,Math.round(target*progress/total));
}
export function plan(d: Snapshot, b: Book, mode: Mode, scenario?: Scenario, coverageDays:0|365=0) {
    const r = b.rules, { reserve, size, gross } = assumptions(d, r, b.budget, b.decisions);
    const start = d.today, end = day(periodEnd(start),coverageDays), adjust = new Map([...b.base.changes, ...(scenario?.changes ?? [])].map(c => [c.id, c]));
    const projectOverrun = scenario?.overrun ?? b.base.overrun ?? 0;
    const excluded = new Set(scenario?.excludeKinds ?? b.base.excludeKinds);
    const excludeKind = (m: Move) => excluded.has(m.kind) && !protectedMove(m) &&
        !m.job && !m.simulation && m.source !== "Scenario job" && m.amount < 0;
    const budget = r.burn === null ? b.budget : undefined;
    const windows = new Map([...(b.base.dates ?? []), ...(scenario?.dates ?? [])].map(w => [w.job, w]));
    const originalJobs = classifyJobs(d.jobs,b);
    const withinWindow=(old:Job,window:{start:string;finish:string},date:string)=>{
        if(!old.start||!old.finish||date<old.start||date>old.finish)return date;
        const span=between(old.start,old.finish);
        return span>0 ? day(window.start,Math.round(between(old.start,date)*between(window.start,window.finish)/span)) : date;
    };
    const jobs = originalJobs.map(job => {
        const window = windows.get(job.id);
        return window ? {...job, start: window.start, finish: window.finish,
            phasePlans:job.phasePlans?.map(p=>({...p,start:withinWindow(job,window,p.start),finish:withinWindow(job,window,p.finish)}))
        } : job;
    });
    const include=new Set(d.previewJobs?.include),exclude=new Set(d.previewJobs?.exclude);
    const selected = new Set(jobs.filter(j=>!exclude.has(j.id)&&(enabled(j,scenario)||
        (include.has(j.id)&&j.stage!=="Completed"&&j.stage!=="Cancelled"))).map(j=>j.id));
    const dropped = new Set([...jobs.filter(j=>!selected.has(j.id)).map(j=>j.id),
        ...(scenario?.cancel??[]).filter(id=>!selected.has(id))]);
    // Existing invoices already consume contract value, even if an overdue
    // invoice has no forecast date. Only explicit what-if additions can
    // exceed the balance left after cash received and recorded invoices.
    const room = new Map<number,number>();
    for (const j of jobs) {
        const price = j.contract + j.approved;
        if (!(price > 0)) continue;
        const invoices = new Map(d.moves.filter(m => m.job === j.id && m.source === "QuickBooks" &&
            m.kind === "Invoice" && m.amount > 0).map(m => [m.id, m]));
        const open = Math.max(j.open, sum([...invoices.values()]));
        room.set(j.id, Math.max(0, Math.min(j.unbilled, price - j.collected - open)));
    }
    const exceptions: Move[] = [], pending: Move[] = [], events: Move[] = [], removed: Move[] = [];
    const beyond: Move[] = [];
    const seen = new Set<string>(), errors: string[] = [];
    // De-duplicate a repeated import, but never silently choose between
    // different dates or amounts that claim to be the same source entry.
    const imported=new Map<string,Move>();
    for(const m of d.moves){
        const first=imported.get(m.id);
        if(first&&(m.job!==first.job||m.amount!==first.amount||m.date!==first.date||m.issuedOn!==first.issuedOn))
            errors.push("Conflicting source entries for "+first.label+". Check the project, payment dates and amounts before relying on this plan.");
        if(!first)imported.set(m.id,m);
    }
    const reported = d.ownerDraw;
    const validDraw = reported && validDay(reported.date) && reported.total>0 &&
        [reported.total,reported.remaining,reported.cleared].every(n=>Number.isSafeInteger(n) && n>=0 && n<=reported.total);
    if (reported && !validDraw) errors.push("Check the owner draw date, issued total, QuickBooks postings and cleared amounts.");
    const draw = validDraw && reported.date<=start ? reported : undefined;
    const paidMonth = draw?.date.slice(0,7);
    if (draw?.remaining) {
        // Already issued. This is a cash-only bridge to the bank book, never
        // a new payment. Insert before matching or applying what-if edits.
        const id = "owner-draw:"+draw.date;
        seen.add(id);
        if (adjust.has(id)) errors.push("Issued owner draws cannot be changed in a forecast. Reset the saved edit.");
        events.push({id,job:0,date:start,original:draw.date,label:"Issued owner draws · awaiting QuickBooks",
            amount:-draw.remaining,kind:"Distribution",source:"Owner draw",committed:true,estimated:false});
    }
    // Money already sent stays out of spendable cash even if a scenario
    // removes the job, changes the payment date or skips a future expense.
    for(const m of d.moves) if((m.source==="Issued payment"||m.issuedOn)&&!seen.has(m.id)){
        seen.add(m.id);
        if(adjust.has(m.id))errors.push("A payment already sent cannot be edited here. Check the bank record.");
        events.push({...m,date:start});
    }
    const override = (m: Move) => {
        const amount = adjust.get(m.id)?.amount;
        if (amount === undefined) return m;
        if (contractReceipt(m) && !scenario?.changes.some(c=>c.id===m.id&&c.amount!==undefined)) {
            if (amount!==m.amount) errors.push("The contract amount is unchanged. Reset the old price edit or use a separate what-if plan.");
            return m;
        }
        if (protectedMove(m)) {
            if (amount !== m.amount)
                errors.push("Amounts on QuickBooks documents, reserve holds and commitments are fixed. The source amount is retained.");
            return m;
        }
        if (!Number.isSafeInteger(amount) || !amount || Math.sign(amount) !== Math.sign(m.amount)) {
            errors.push("An amount edit has the wrong payment direction or precision. The source amount is retained.");
            return m;
        }
        return {...m, amount, progress:m.progress?{...m.progress,gross:amount+m.progress.direct+m.progress.credit}:undefined};
    };
    const estimatedCosts = new Map<string, number>();
    const push = (m: Move) => {
        if (seen.has(m.id))
            return;
        seen.add(m.id);
        const change = adjust.get(m.id);
        if (change?.skip && protectedMove(m))
            errors.push("A saved exclusion cannot remove a QuickBooks document, reserve hold or commitment.");
        if ((change?.skip && !protectedMove(m)) || excludeKind(m) || (dropped.has(m.job) && !keepObligation(m))) {
            removed.push(m);
            return;
        }
        const baseAmount = m.amount;
        m = override(m);
        const date = change?.date || m.date;
        const item = { ...m, baseAmount, date, original: m.date, retimed: !!change?.date };
        if (date > end) {
            // A moved expense still covers its original allowance. Show it
            // for review after the budget has been calculated.
            beyond.push(item);
            return;
        }
        if (!date || (date < start && m.amount > 0) || (date < start && !m.committed && ["Operating plan", "What-if"].includes(m.source))) {
            pending.push(item);
            return;
        }
        if (date < start) {
            item.date = start;
            if(m.source!=="Pay review")exceptions.push({...m, date, original:m.date});
        }
        if (item.amount < 0 && item.estimated && !item.splitOf && !protectedMove(item) && change?.amount === undefined &&
            !["Owner pay", "Debt service", "Card payment", "Distribution", "Tax"].includes(item.kind)) {
            const rate = mode === "Expected" ? 0 : mode === "Conservative" ? r.overrun : -r.savings;
            if ((projectOverrun || rate) && (item.job || item.source === "Scenario job")) {
                // Round cumulatively so spreading a job over weeks preserves cents.
                const key = item.job ? String(item.job) : item.id.slice(0, item.id.lastIndexOf(":"));
                const previous = estimatedCosts.get(key) ?? 0;
                const next = previous - item.amount;
                const scale = (cost: number) => Math.round(cost * (100 + rate + projectOverrun) / 100);
                item.amount = scale(previous) - scale(next);
                estimatedCosts.set(key, next);
            } else if (rate) item.amount = Math.round(item.amount * (100 + rate) / 100);
        }
        if (item.date < start || item.date > end) return;
        const available = room.get(item.job);
        if (available !== undefined && item.amount > 0 && (!item.simulation || item.splitOf) && !item.optionalScope && item.source !== "QuickBooks") {
            const applied=item.progress?.gross??item.amount;
            if (applied > available) {
                pending.push({...item, source:"Possible duplicate"});
                errors.push(item.label+" exceeds the unbilled contract balance of "+money(available)+". Review the receipt before including it.");
                return;
            }
            room.set(item.job, available - applied);
        }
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
    // Project timing edits move the planning milestones and their costs together.
    // Posted documents and individual date overrides retain their own dates.
    const splitWarnings:string[]=[];
    const additions=scenarioPayments(d,b,scenario,selected,adjust,splitWarnings);
    errors.push(...splitWarnings);
    const shifted=d.moves.filter(m=>m.source!=="Issued payment"&&!m.issuedOn).map(m=>{
        if(m.source!=="Progress plan"||!m.date||!windows.has(m.job)||adjust.get(m.id)?.date)return m;
        const old=originalJobs.find(x=>x.id===m.job);
        const window=windows.get(m.job)!;
        return old?{...m,date:withinWindow(old,window,m.date)}:m;
    });
    const timed = shifted.map(m=>shiftEstimate(m,jobs,b.base,scenario,adjust));
    const input: Move[] = [...timed, ...b.base.entries.map(e => ({ ...e, source: "Operating plan", committed: !!e.job && !e.estimated && e.amount<0 })), ...additions];
    // Budget lines are allowances, never evidence of a duplicate payment.
    const eligible = input.filter(e=>{
        if (!dropped.has(e.job) && (!e.job || selected.has(e.job))) return true;
        if (e.source==="QuickBooks" || e.committed) return true;
        // A temporary project selection can return to its default (off). The
        // project, not the presence of an explicit exclusion, owns its draft rows.
        if(e.simulation||e.source==="Operating plan"||e.source==="Progress plan") removed.push(e);
        return false;
    });
    const schedule=(j:typeof jobs[number], rescheduled = windows.has(j.id))=>{
        const assumed=j.stage==="Potential"?day(start,r.sales+r.start):start;
        const begin=j.start>=start ? j.start : rescheduled || j.finish>=start ? start : assumed;
        const finish=j.finish>=begin ? j.finish : rescheduled ? begin : day(begin,90);
        return {begin,finish};
    };
    // A selected bid is a scenario only. Never stack alternative quotes,
    // posted invoices, deposits, or a manually entered receipt on the same bid.
    for(const j of jobs) {
        // A project switch only selects existing plans. An offer without a
        // payment schedule is not a dated deposit, even in a payment preview.
        if (!selected.has(j.id) || j.stage!=="Potential" || !scenario || include.has(j.id)) continue;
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
        const rows = recurring(e,start,end).flatMap(row=>expenseOverride(row,b.base,scenario));
        // An active budget specifies pay dates and annual compensation. Keep
        // prior register dates and explicitly edited occurrences only.
        if (e.source === "Owner register")
            return rows.filter(row => row.date.slice(0,7)!==paidMonth &&
                (!budget || row.date < budget.start || adjust.has(row.id)));
        return rows;
    });
    // Match before moving dates or applying scenario percentages. Actuals are
    // already reflected in cash or card balances and are never future events.
    const excludedItems = expanded.filter(excludeKind);
    const { scheduled, replaced, duplicates, matches, settled, conflicts } = reconcileMoves(expanded.filter(e => !excludeKind(e)), d, adjust);
    errors.push(...conflicts);
    for(const {planned,remaining} of matches){
        const edit=adjust.get(planned.id);
        if(remaining && edit?.amount===planned.amount)
            adjust.set(planned.id,{...edit,amount:undefined});
    }
    for (const id of settled) seen.add(id);
    pending.push(...duplicates);
    const accepted: Move[] = [];
    const actualsByMonth = new Map((d.actualMonths??[]).map(m=>[m.month,m.lines]));
    // Reserve room for the contracted schedule before considering manual receipts.
    const order = (m: Move) => m.source === "Milestone" ? 0 : m.source === "Operating plan" ? 2 : 1;
    for (const e of [...scheduled, ...excludedItems].sort((a,b) => order(a)-order(b))) {
        if (!seen.has(e.id)) accepted.push(override(e));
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
    const firstMonth=start.slice(0,7);
    const currentPayments=regular.filter(e=>e.date<start).flatMap(e=>recurring(e,firstMonth+"-01",day(start,-1)));
    const ownerPayments=new Map<string,NonNullable<Snapshot["ownerPayPosted"]>[number]>();
    for(const [index,row] of (d.ownerPayPosted??[]).entries()){
        if(!validDay(row.date)||row.date>start||row.date===draw?.date||!Number.isSafeInteger(row.amount)||row.amount<=0)continue;
        const id=row.id||"local:"+index;
        const prior=ownerPayments.get(id);
        if(prior&&(prior.amount!==row.amount||prior.date!==row.date||prior.owner!==row.owner)){
            errors.push("The same owner payment has two different records. Check QuickBooks before approving pay.");
            continue;
        }
        ownerPayments.set(id,row);
    }
    const payLedger:{
        date:string;effective:string;planned:number;target:number;posted:number;covered:number;due:number;
        withheld:boolean;deferred:boolean;checks:NonNullable<Snapshot["ownerPayPosted"]>;
    }[]=[];
    // A draw by itself isn't evidence of a scheduled check. Require the
    // combined target or a rounded half, then consume the source only once.
    // Keep owner labels for inspection. A repeated owner cannot cover a peer.
    function payday(date:string,amount:number,label:string,scheduled:number) {
        const id="payday:"+date, change=adjust.get(id);
        const effective=change?.date||date;
        const edited=change?.amount;
        const split=edited===undefined?ownerPaySplit(date,b.base,scenario):undefined;
        const target=edited!==undefined&&Number.isSafeInteger(edited)&&edited<0?-edited:split?split.first+split.second:amount;
        const candidates=[...ownerPayments.entries()].filter(([,x])=>{
            if(split){
                const expected=x.owner==="Nick"?split.first:x.owner==="Other owner"?split.second:x.owner?-1:target;
                if(x.amount!==expected)return false;
            }else if(x.amount!==target&&Math.abs(x.amount*2-target)>1)return false;
            // A date change moves only the unpaid remainder. Keep checks
            // already posted for the original payday attached to it.
            return [date,effective].some(anchor=>{
                const lead=between(x.date,anchor);
                return lead===0||!!x.id&&lead>0&&lead<=3;
            });
        });
        const owners=new Set<string>();
        const checks:NonNullable<Snapshot["ownerPayPosted"]>=[];
        let posted=0;
        for(const [key,x] of candidates){
            const owner=x.owner?.trim().toLowerCase();
            if((owner&&owners.has(owner))||posted+x.amount>target+1){
                errors.push("Check the owner draws near "+effective+". More than one payment could cover the same check.");
                continue;
            }
            if(owner)owners.add(owner);
            posted+=x.amount;
            checks.push(x);
            ownerPayments.delete(key);
        }
        const unpaid=Math.max(0,target-posted);
        const covered=Math.min(unpaid,scheduled);
        const due=unpaid-covered;
        const deferred=!!change?.skip||excluded.has("Owner pay");
        const withheld=effective<start&&due>0&&!deferred;
        payLedger.push({date,effective,planned:amount,target,posted,covered,due,withheld,deferred,checks});
        if(!due){seen.add(id);return scheduled-covered}
        // Consume gross amount edits here, before deducting the posted portion.
        if(change&&edited!==undefined&&edited===-target)adjust.set(id,{...change,amount:undefined});
        const next=fixed(date,-due,label,"Owner pay",id);
        if(withheld){
            // A reserve for review is never another payroll instruction. Keep
            // this cash out of projected balances until reconciled or moved.
            push({...next,label:"Check owner pay from "+effective+" before paying",source:"Pay review",kind:"Distribution",committed:true});
        }else push(next);
        return scheduled-covered;
    }
    // Restore passed dates on each refresh, including any that were moved
    // forward. Check the preceding year too so Dec 31 isn't a reset button.
    if(budget?.payFrequency==="Semimonthly"&&budget.payday<start){
        const priorYear=String(Number(start.slice(0,4))-1)+"-01-01";
        const origin=budget.payday.slice(0,7)+"-01";
        if(origin<priorYear)errors.push("Check older owner pay. Automatic matching begins "+priorYear+".");
        for(let cursor=origin>priorYear?origin:priorYear;cursor<start;cursor=month(cursor,1)){
            const key=cursor.slice(0,7);
            if(key===paidMonth)continue;
            let scheduled=-sum((byMonth.get(key)??[]).filter(r=>r.kind==="Owner pay"&&r.date<start));
            for(const {date,amount} of twiceMonthlyPay(budget,key))if(date<start)
                scheduled=payday(date,amount,"Owner pay · 1st and 15th · combined",scheduled);
        }
    }
    for (let cursor = start; cursor <= end;) {
        const key = cursor.slice(0, 7), next = month(key + "-01", 1);
        const finish = next > end ? end : day(next, -1);
        const fraction = (between(cursor, finish) + 1) / between(key + "-01", next);
        const active = budget && budget.start<=finish ? budget : undefined;
        const separate = r.burn===null && (!!active || !!d.overhead?.length);
        const pools = plannedAllowances(active ? monthlyBudget(active,key) : separate ? d.overhead! : [{kind:"Overhead",amount:r.burn??d.burn}],cursor,b.base,scenario);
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
            if (key===paidMonth && pool.kind==="Owner pay") continue;
            if(budget && !active && (pool.kind==="Owner pay" || pool.kind==="Advertising"))continue;
            if(active && pool.kind==="Owner pay"){
                // Round cumulative pay to preserve the annual amount to
                // the cent. An explicit included amount covers that much pay.
                // Use verified withdrawals on this period, not accrued wages or an
                // owner bank note. The opening balance includes posted withdrawals.
                let scheduled=covered;
                if(active.payFrequency==="Semimonthly"&&key===firstMonth)
                    scheduled=Math.max(0,scheduled+sum((byMonth.get(key)??[]).filter(r=>r.kind==="Owner pay"&&r.date<start)));
                if(active.payFrequency==="Semimonthly"){
                    for(const {date,amount} of twiceMonthlyPay(active,key)){
                        if(date<cursor||date>finish)continue;
                        scheduled=payday(date,amount,"Owner pay · 1st and 15th · combined",scheduled);
                    }
                    continue;
                }
                const monthly = active.payFrequency === "Monthly";
                const periods = monthly ? 12 : 52;
                const first = monthly ? Math.floor(monthsUntil(active.payday, cursor)) : Math.ceil(between(active.payday, cursor) / 7);
                for(let i=Math.max(0,first);;i++){
                    const date=monthly ? month(active.payday, i) : day(active.payday,i*7);
                    if(date>finish)break;
                    if(date<cursor)continue;
                    const pay=Math.round((i+1)*active.annual/periods)-Math.round(i*active.annual/periods);
                    scheduled=payday(date,pay,(monthly ? "Monthly" : "Weekly")+" owner pay · combined",scheduled);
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
        // Open order commitments remain payable even outside an active
        // project. Only scheduled order balances cover them, never allowances.
        const linked=-sum(events.filter(e=>e.job===j.id&&e.kind==="Purchase order"&&e.amount<0&&!e.simulation));
        const undated=Math.max(0,j.committed-linked);
        if (undated) {
            push({id:"commitment:"+j.id,job:j.id,label:j.name+" · confirm commitment date",date:start,
                amount:-undated,kind:"Purchase order",source:"Job budget",estimated:false,
                included:true,committed:true,needsDate:true});
        }
        if (!selected.has(j.id) || !j.remaining) continue;
        const {begin,finish}=schedule(j);
        if(j.progressBasis){
            // Current progress installments exclude a potential payroll share.
            // Use the same finite payroll pool as all other jobs. Put any
            // uncovered labor back into cash once, with an estimated date.
            const requested=j.plannedPayroll??0;
            if(requested){
                const covered=drawPayroll(payroll,begin,finish,requested);
                j.plannedPayroll=covered;
                if(requested>covered){
                    errors.push(j.name+" · "+money(requested-covered)+" in P5 labor is not covered by scheduled payroll. Included as estimated payments.");
                    for(const [date,amt] of spread(requested-covered,begin,finish))
                        if(amt)push(fixed(date,-amt,j.name+" · uncovered P5 labor","Job labor","p5labor:"+j.id+":"+date,j.id));
                }
            }
            continue;
        }
        const original = windows.has(j.id) ? schedule(originalJobs.find(x => x.id === j.id)!, false) : undefined;
        const scheduled = -sum(included.filter(e=>e.job===j.id));
        let rest = Math.max(0,j.remaining-scheduled-undated);
        let offset=drawPayroll(payroll,begin,finish,Math.min(rest,j.salaryRemaining??0));
        let labor=Math.min(rest,j.laborRemaining??0);
        const lines=d.moves.filter(e=>e.job===j.id && e.source==="Job budget" && e.amount<0)
            .sort((x,y)=>x.date.localeCompare(y.date));
        for(const line of lines) {
            const amount=Math.min(rest,-line.amount);
            if(!amount || !line.date)continue;
            const inHouse=Math.min(labor,line.laborRemaining??0,amount);
            const covered=Math.min(offset,line.salaryRemaining??0,inHouse);
            // Only estimated budget lines move with a work window. Bills,
            // commitments, milestones and explicitly chosen dates stay fixed.
            let date = line.date;
            if (original && line.estimated && !line.committed && !adjust.get(line.id)?.date) {
                const span = between(original.begin, original.finish);
                const through = Math.max(0, Math.min(span, between(original.begin, date)));
                date = span ? day(begin, Math.round(between(begin, finish) * through / span)) : finish;
            }
            if(amount>covered)push({...line,date,amount:covered-amount});
            offset-=covered;
            labor-=inHouse;
            rest-=amount;
        }
        if(rest&&include.has(j.id)&&j.stage==="Potential"&&
           (!validDay(j.start)||!validDay(j.finish)||j.finish<start||j.finish<j.start)){
            errors.push(j.name+" · Add dates for the remaining "+money(rest)+" in proposed costs. Only scheduled amounts are included.");
            continue;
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
    applyJobPlanning(d,b,scenario,mode,jobs,selected,events,errors,end,push);
    for (const id of adjust.keys())
        if (!seen.has(id))
            errors.push("An edit no longer matches a forecast item. Check saved adjustments.");
    // A split payment can inherit its confirmed payer only after both pieces
    // have their final amounts. Keep lender dates in every outlook, even when
    // the general customer timing assumption changes.
    if (mode !== "Expected") {
        const sources = {jobs,events:[...events,...beyond,...pending.filter(e=>e.source!=="Possible duplicate")]};
        for (let i=events.length-1;i>=0;i-=1) {
            const item=events[i];
            if (item.amount <= 0 || item.kind === "Financing" || item.issuedOn ||
                item.source === "Issued payment" || lenderReceipt(item,sources,b.funds)) continue;
            const shifted = day(item.date, mode === "Conservative" ? r.late : -r.early);
            item.date = shifted < start ? start : shifted;
            if(item.date>end){
                beyond.push(item);
                events.splice(i,1);
            }
        }
    }
    if(beyond.length){
        errors.push("Some payments fall beyond the forecast ending "+end+".");
        pending.push(...beyond);
    }
    const byDate = new Map<string, Move[]>();
    events.sort((a, b) => a.date.localeCompare(b.date) || a.amount - b.amount);
    for (const e of events) {
        const list = byDate.get(e.date) ?? [];
        list.push(e);
        byDate.set(e.date, list);
    }
    const minimum=scenario?.reservePlan?.minimum??r.minimum??b.base.reservePlan?.minimum??0;
    const build=d.reserveBuild;
    if(build&&r.savingsBy&&r.savingsBy<=build.start)errors.push("Set the savings deadline after the start of the savings plan.");
    const target=reserveSchedule(d,r);
    const floor = Math.max(minimum,reserve,build?.protected??0) + d.tax;
    const protectedToday=Math.max(minimum,build?.protected??reserve)+d.tax;
    // A verified tax payment consumes its share of the opening hold on
    // its own scheduled day. A changing tax estimate invalidates the link.
    const releases=new Set<string>();
    const possibleTaxDuplicates=new Set<string>();
    for(const payment of events){
        if(payment.source!=="Operating plan"||payment.job||payment.kind!=="Tax"||payment.amount>=0)continue;
        const posted=d.actuals.find(m=>m.source==="QuickBooks"&&m.amount===payment.amount&&m.date<=d.today&&
            m.date>=day(payment.date,-14)&&m.date<=day(payment.date,14));
        if(posted){
            possibleTaxDuplicates.add(payment.id);
            errors.push(payment.label+" · "+money(-payment.amount)+" may already be recorded on "+posted.date+
                " ("+posted.label+"). Check the original before paying. If verified, exclude this occurrence in Calendar and review its tax hold.");
        }
    }
    let provisionPaid=0;
    for(const link of b.taxLinks??[]){
        if(possibleTaxDuplicates.has(link.id)||!events.some(m=>provisionMatch(m,link,d.tax))){
            errors.push("Review a changed or settled tax payment in Check the numbers.");
            continue;
        }
        if(releases.has(link.id)||provisionPaid+link.amount>d.tax){
            errors.push("The linked tax payments exceed the opening hold or repeat an item. Check the numbers.");
            releases.clear();
            break;
        }
        releases.add(link.id);
        provisionPaid+=link.amount;
    }
    let taxUsed=0;
    let roomForGoal=Infinity;
    let cash = d.bank, low = cash, lowDate = start, breach = "", zero = cash <= 0 ? start : "";
    const days: Day[] = [];
    for (let date = start; date <= end; date = day(date, 1)) {
        const items = byDate.get(date) ?? [];
        const incoming = sum(items.filter(e => e.amount > 0)), outgoing = Math.abs(sum(items.filter(e => e.amount < 0)));
        const opening = cash;
        // Payments can clear before receipts on the same civil day.
        const trough = opening - outgoing;
        cash = trough + incoming;
        if (trough < low) {
            low = trough;
            lowDate = date;
        }
        taxUsed-=sum(items.filter(m=>releases.has(m.id)));
        const operatingGoal=goalOn(target,reserve,date)-d.tax;
        const goal=Math.max(minimum,operatingGoal)+d.tax-taxUsed;
        roomForGoal=Math.min(roomForGoal,trough-goal);
        if (!breach && trough < goal)
            breach = date;
        if (!zero && trough <= 0)
            zero = date;
        days.push({ date, opening, goal, operatingGoal, ...(taxUsed?{taxUsed}:{}), incoming, outgoing, low: trough, lowDate: date, cash, items });
    }
    const gap = Math.max(0, -roomForGoal), salesNeeded = gross > 0 && gross <= 100 ? Math.ceil(gap * 100 / gross) : null;
    const sign = breach ? day(breach, -r.start - r.collection) : "";
    const lead = sign ? day(sign, -r.sales) : "";
    const plannedHolds = Math.abs(sum(events.filter(m => !releases.has(m.id) && m.amount < 0 && (!m.estimated||m.source==="Pay review") && !m.simulation && (m.source !== "QuickBooks" || m.kind === "Purchase order") && m.source !== "Reserve hold" && m.kind !== "Card payment" && m.date <= day(start, 29))));
    const customerFunds=customerProtection(jobs,selected,start,d.held);
    // Today's commitments can only use the available balance at the last
    // bank check. A future hold release cannot fund a payment today.
    const availableNow = planningCash(d);
    const free = availableNow - customerFunds.opening - d.ap - d.cards - d.taxDue - protectedToday - plannedHolds;
    const excludedPlans=removed.filter(m=>m.source==="Operating plan" && !excludeKind(m) && !adjust.get(m.id)?.skip);
    if(excludedPlans.length) errors.push(excludedPlans.length+" planned items belong to excluded projects. Review project status and entries in Plans.");
    const issues=collectIssues(d,jobs,selected,pending,exceptions,events,removed);
    for(const issue of issues)if(issue.move&&issue.move.date>end&&issue.move.source!=="Possible duplicate")
        issue.detail="Scheduled for "+issue.move.date+", after the forecast ends on "+end+". Excluded from cash.";
    const carry=payLedger.filter(row=>row.withheld);
    const payReview=carry.reduce((n,row)=>n+row.due,0);
    if(payReview)issues.unshift({job:0,title:"Check past owner pay",amount:payReview,
        detail:"Money set aside for "+carry.length+" past pay date(s). Check Costs and the bank before sending anything. Move the date in Calendar if postponed."});
    const unmatchedDraws=[...ownerPayments.values()].filter(row=>budget&&row.date>=budget.payday);
    if(unmatchedDraws.length)issues.unshift({job:0,title:"Check unmatched owner withdrawals",amount:unmatchedDraws.reduce((n,row)=>n+row.amount,0),
        detail:"These bank entries do not match a scheduled check. Confirm the payee and amount in Costs before sending more money."});
    if (draw) {
        if (draw.remaining || draw.cleared<draw.total) issues.unshift({
            job:0,title:"Check issued owner draws",amount:draw.remaining,
            detail:money(draw.total)+" issued on "+draw.date+". "+money(draw.cleared)+" cleared at the bank. "+
                money(draw.remaining)+" held until reflected in QuickBooks. Match the original payments and do not pay again."
        });
        const overlap=events.filter(m=>!m.job && m.amount<0 && m.date.slice(0,7)===paidMonth &&
            (m.source==="Operating plan" || m.source==="What-if" || m.source==="QuickBooks schedule") &&
            (m.kind==="Owner pay" || m.kind==="Distribution" || m.kind==="Payroll"));
        if (overlap.length) issues.unshift({
            job:0,title:"Check for duplicate owner payments",amount:-sum(overlap),
            detail:"These entries are still included for "+paidMonth+". Check whether any repeat an issued draw before counting them again."
        });
        if (paidMonth===firstMonth && (r.burn??d.burn)>0 && (r.burn!==null || (!d.overhead?.length && !budget)))
            issues.push({job:0,title:"Check the combined overhead allowance",amount:0,
                detail:"Owner pay cannot be separated from a single monthly total. Check this month’s total for overlap with the issued draws."});
    }
    const conditionalReceipts=sum(events.filter(m=>m.amount>0&&m.progress&&["change","garage","house","lender"].includes(m.progress.phase)));
    const incompleteReceipts=!!d.progressFailed||pending.some(m=>m.amount>0)||issues.some(i=>
        ["Missing payment schedule","Check contract balance","Check remaining costs","Check milestone amounts","Project details changed","Check signed scope","Contract amount missing"].includes(i.title))
        ||jobs.some(j=>selected.has(j.id)&&j.unbilled>0&&!events.some(e=>e.job===j.id&&e.amount>0)&&j.progressBasis!=="advance");
    const stretch=r.stretch&&r.stretch>reserve?r.stretch:undefined;
    if(r.stretch!=null&&r.stretch<=reserve)errors.push("The stretch savings goal must exceed the first goal. Check Plans.");
    const recentStaffCosts=d.actualMonths?.some(m=>m.month>=month(start,-2).slice(0,7)&&m.month<=firstMonth&&
        m.lines.some(l=>(l.kind==="Payroll"||l.kind==="Benefits")&&l.amount>0));
    return { scenario, customerFunds, start, end, stretch, operatingBudget:budget, recentStaffCosts, payLedger, unmatchedDraws, jobs, selected, issues, protectedToday, plannedHolds, events, incompleteReceipts,conditionalReceipts, pending, exceptions, removed, matches, projectOverrun, errors: [...new Set(errors)], floor, free, days, low, lowDate, breach, zero, cash, gap, lead, sign, salesNeeded,
        jobsNeeded: salesNeeded !== null && size > 0 ? Math.ceil(salesNeeded / size) : null,
        safe: !!d.previewJobs || !d.connected || !d.fresh || d.integrityChecks?.length || d.warnings.length || issues.length ||
            errors.length || incompleteReceipts || conditionalReceipts ? 0 : Math.max(0, Math.min(free, roomForGoal)),
        runway: zero ? monthsUntil(start, zero) : null };
}
// Compare protections by job before checking the company total. A balance
// already set aside for one project cannot satisfy a different job's hold.
// Disabled jobs keep every opening dollar but cannot release it in a preview.
export function customerProtection(jobs:Job[],selected:Set<number>,start:string,company:number){
    const jobHolds=jobs.map(j=>{
        const ledger=j.plannedReserve;
        const opening=ledger?ledger.entries.filter(t=>t.date<start).reduce((v,t)=>v+t.amount,ledger.start):0;
        const advance=Math.max(0,opening,j.advanceBalance??0);
        const amount=Math.max(advance,j.held);
        const scheduled=!!ledger&&!!(ledger.start||ledger.entries.length);
        // Keep this in step with advance() in reserve-check. If a customer
        // has no schedule, a fixed hold may already be carried by that loop.
        const applied=scheduled?advance:(!ledger||j.progressBasis==="advance")?amount:0;
        const mapped=selected.has(j.id)?applied:0;
        return {id:j.id,name:j.name,held:j.held,collected:j.collected,earned:j.earned,
            amount,advance,mapped,unmapped:amount-mapped,scheduled:scheduled&&selected.has(j.id)};
    }).filter(j=>j.amount>0);
    const subtotal=jobHolds.reduce((v,j)=>v+j.amount,0),mapped=jobHolds.reduce((v,j)=>v+j.mapped,0);
    const opening=Math.max(company,subtotal),unmatched=opening-mapped;
    return {opening,subtotal,jobHolds,mapped,unmatched,unassigned:opening-subtotal};
}

export type Day = {
    taxUsed?:number;
    goal?:number;
    operatingGoal?:number;
    date: string;
    opening: number;
    low: number;
    lowDate: string;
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
            if (v.low < prev.low) {
                prev.low = v.low;
                prev.lowDate = v.lowDate;
            }
            prev.cash = v.cash;
            if(v.goal!==undefined)prev.goal=v.goal;
            if(v.operatingGoal!==undefined)prev.operatingGoal=v.operatingGoal;
            prev.incoming += v.incoming;
            prev.outgoing += v.outgoing;
            prev.items.push(...v.items);
        }
        else
            groups.set(key, { ...v, items: [...v.items] });
    }
    return Array.from(groups, ([label, row]) => ({ label, ...row }));
}
