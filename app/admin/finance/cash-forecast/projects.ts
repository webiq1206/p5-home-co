import type {Book, Job, Move, Scenario, Snapshot} from "./model.ts";

export const stages = ["Active", "Upcoming", "Potential", "Completed", "Cancelled"] as const;
export type Stage = typeof stages[number];
export type Decision = {id:number; stage:Stage; basis:string};
export const confirmed = (stage:Stage) => stage === "Active" || stage === "Upcoming";
export const projectUrl = (id:number, tab:"payments"|"setup"|"lines"|"costs") =>
    "/admin/finance/projects/" + id + "?tab=" + tab;

// Imported projects default to Active in the registry even before a bid is accepted.
// An estimate, deposit or preconstruction invoice alone cannot authorize a build.
export function classify(status:string, imported:boolean, contract:number, start:string, today:string):Stage {
    if (status === "Cancelled") return "Cancelled";
    if (["Closed","Warranty"].includes(status)) return "Completed";
    if (imported || !["Active","Substantial Completion","Closeout","Deposit Pending","Ready to Start"].includes(status))
        return "Potential";
    if (["Deposit Pending","Ready to Start"].includes(status) || start > today) return "Upcoming";
    return contract > 0 || status === "Active" ? "Active" : "Potential";
}

export function classifyJobs(jobs:Job[], book:Pick<Book,"decisions">) {
    const byId = new Map(book.decisions?.map(x=>[x.id,x]));
    return jobs.map(j=>{
        const auto = j.stage ?? classify(j.status,false,j.contract,j.start,"9999-12-31");
        const decision = byId.get(j.id);
        const valid = !!decision && !!j.basis && decision.basis === j.basis;
        const stage = valid ? decision.stage : auto;
        return {...j, stage, reviewed:valid, stale:!!decision && !valid,
            signed:confirmed(stage) && j.contract+j.approved>0};
    });
}
export type ForecastJob = ReturnType<typeof classifyJobs>[number];
export function enabled(j:ForecastJob, scenario?:Scenario) {
    if (scenario?.cancel.includes(j.id)) return false;
    return confirmed(j.stage) || (j.stage==="Potential" && !!scenario?.include?.includes(j.id));
}
export function keepObligation(m:Move) {
    return m.source === "QuickBooks" || m.committed || m.simulation;
}
// Cover the whole forecast, even when the visible calendar is only 13 weeks.
// The customer owes the gross price. Only the net portion reaches our bank.
// Posted bills are inside actual costs, and orders are inside costs to finish.
export function jobCoverage(j:Job,events:Move[]){
    const rows=events.filter(m=>m.job===j.id&&(!m.simulation||m.splitOf));
    const invoices=rows.filter(m=>m.source==="QuickBooks"&&m.kind==="Invoice"&&m.amount>0);
    const scheduled=rows.filter(m=>m.amount>0&&!m.optionalScope&&
        ["Milestone","Invoice note","Progress plan","Operating plan","Registry"].includes(m.source)&&
        ["Client payment","Lender draw"].includes(m.kind));
    const invoiceBalance=invoices.reduce((s,m)=>s+(m.documentBalance??m.amount),0);
    const invoiceCash=invoices.reduce((s,m)=>s+m.amount,0);
    const direct=scheduled.reduce((s,m)=>s+(m.progress?.direct??0),0);
    const gross=scheduled.reduce((s,m)=>s+(m.progress?.gross??m.amount),0);
    const toBank=scheduled.reduce((s,m)=>s+m.amount,0);
    const price=j.contract+j.approved;
    const unbilled=Math.max(0,Math.min(j.unbilled,price-j.collected-j.open));
    const discrepancy=price-j.collected-j.open-j.unbilled;
    const costs=rows.filter(m=>m.amount<0&&m.kind!=="Bill"&&!m.issuedOn&&m.source!=="Issued payment"&&
        (m.committed||m.included||m.source==="Progress plan"||m.source==="Allowance"||m.source==="Job budget")&&
        !["change","garage","house"].includes(m.planPhase??""));
    const costsDated=-costs.reduce((s,m)=>s+m.amount,0);
    const openBills=-rows.filter(m=>m.kind==="Bill"&&m.amount<0&&m.source==="QuickBooks").reduce((s,m)=>s+m.amount,0);
    const reservedToday=-costs.filter(m=>m.needsDate&&!m.retimed).reduce((s,m)=>s+m.amount,0);
    const coveredByPayroll=Math.min(j.remaining,Math.max(0,j.plannedPayroll??j.salaryRemaining??0));
    // Use the same whole-job basis in job warnings and in the cost bridge.
    // A line-level payroll balance of zero is decisive once the work was
    // assigned. Never reinstate the original full allowance after posting.
    const guide=j.guide?.labor.reduce((n,[k,v])=>k==="base"?n+v:n,0)??0;
    const provisional=!j.salaryAssigned&&!j.salaryRemaining&&guide>0&&j.plannedPayroll!==0;
    const plannedLabor=j.plannedPayroll??(provisional?guide:Math.max(0,j.salaryRemaining??0));
    const issued=j.unpostedCost??0;
    // The approved budget remains a reference. Completed work and line
    // overruns can make today's estimate to finish different from that cap.
    const remaining=(j.liveCost?j.remaining:j.budget-j.actual)-issued-plannedLabor;
    const scheduledCosts=costsDated+direct;
    const base=j.progressBasis==="fixed"&&j.budget>0&&!j.approved&&j.actual>=0?
        {posted:j.actual,issued,plannedLabor,provisional,remaining,scheduled:scheduledCosts,difference:scheduledCosts-remaining}:undefined;
    return {base,price,discrepancy,unbilled,gross,toBank,direct,invoiceCash,invoiceBalance,openBills,costsDated,reservedToday,
        missingInvoices:Math.max(0,j.open-invoiceBalance),missingDraws:Math.max(0,unbilled-gross),
        uncoveredCosts:Math.max(0,base?-base.difference:j.remaining-coveredByPayroll-costsDated-direct)};
}

export type Issue = { job:number; title:string; detail:string; amount:number; action?:string; link?:string; move?:Move };
export function collectIssues(d:Snapshot, jobs:ForecastJob[], selected:Set<number>, pending:Move[],
                              exceptions:Move[], events:Move[], removed:Move[]) {
    const issues:Issue[]=[];
    for(const j of jobs){
        const add=(title:string,detail:string,amount:number,tab:Parameters<typeof projectUrl>[1],action:string)=>{
            issues.push({job:j.id,title,detail,amount,link:projectUrl(j.id,tab),action});
        };
        if(j.stale || (!j.reviewed && j.stage==="Potential" && (j.accepted || j.contract>0 || j.collected>0 || j.committed>0 || j.status==="On Hold") &&
            !(j.contract>0&&j.collected>=j.contract+j.approved&&!j.open&&!j.committed&&!j.remaining))){
            issues.push({job:j.id,title:j.stale?"Project details changed":"Check signed scope",
                detail:j.accepted?"QuickBooks shows acceptance. Confirm the signed phase and price in Jobs.":"Verify the contract before including future work.",
                amount:Math.max(j.contract+j.approved-j.collected,0)});
        }
        if(!selected.has(j.id)) continue;
        if(d.moves.some(m=>m.job===j.id&&m.source==="Invoice note"))
            add("Confirm contract milestones","Amounts from an invoice note are provisional. Enter the signed schedule to replace them.",0,"payments","Review milestones");
        const preview=j.stage==="Potential";
        const room=Math.max(0,Math.min(j.unbilled,j.contract+j.approved-j.collected-j.open));
        if(!preview && !j.signed)
            add("Contract amount missing","Only posted receipts and known costs are available.",0,"setup","Check contract");
        if(j.gross===null)
            add("Cost budget incomplete","Unpriced work can overstate closing cash.",Math.max(0,j.remaining),"lines","Review budget");
        if(j.remaining>j.committed && (!j.finish || j.finish<d.today || j.finish<j.start))
            add("Check finish date","Undated work is estimated over 13 weeks.",j.remaining-j.committed,"setup","Set job dates");
        if(j.stage==="Upcoming" && (!j.start || j.start<d.today))
            add("Start date needed","Undated costs can begin too early.",j.remaining,"setup","Set job dates");
        const coverage=jobCoverage(j,events);
        if(coverage.missingDraws&&!preview)
            add("Missing payment schedule","This unbilled amount is outside projected receipts. Add or check the contract milestones.",coverage.missingDraws,"payments","Review milestones");
        if(coverage.discrepancy&&!preview&&j.signed&&j.progressBasis!=="advance")
            add("Check contract balance","The revised price differs from recorded receipts, open invoices and work left to bill. Check credits or missing records.",Math.abs(coverage.discrepancy),"payments","Review invoices");
        if(coverage.uncoveredCosts&&!preview&&j.gross!==null)
            add("Check remaining costs","Some budgeted work has no matching cost in this forecast. Check dated costs and P5 payroll.",coverage.uncoveredCosts,"costs","Review costs");
        if(j.capped)
            add("Check milestone amounts","Scheduled payments exceed the amount still to bill. Excess excluded.",j.capped,"payments","Reconcile draws");
        if(preview && !events.concat(pending).some(m=>m.job===j.id && m.amount>0 && m.source!=="QuickBooks"))
            issues.push({job:j.id,title:"No scenario receipts",detail:"Choose a quote or add the expected payments to this scenario.",amount:room||j.offer||0});
        if(preview && !events.some(m=>m.job===j.id&&m.amount<0))
            issues.push({job:j.id,title:"No scenario costs",detail:"Add estimated project costs before comparing cash.",amount:0});
    }
    for(const m of pending) issues.push({job:m.job,move:m,title:m.label,amount:Math.abs(m.amount),
        detail:m.source==="Invoice note"?"Check the invoice terms against the contract, then set a collection date. Excluded until dated.":m.source==="Possible duplicate"?"Possible duplicate. Excluded until reviewed.":m.amount>0?"Excluded from receipts until you set a collection date.":"Excluded until you check the payment date."});
    for(const m of exceptions) issues.push({job:m.job,move:m,title:m.label,amount:Math.abs(m.amount),
        detail:"Past due. Reserved today until you set a payment date."});
    for(const m of events) if(m.needsDate && !m.retimed && !exceptions.some(x=>x.id===m.id))
        issues.push({job:m.job,move:m,title:m.label,amount:Math.abs(m.amount),
            detail:m.amount>0?"Collection date is estimated. Confirm when cash will arrive.":"Payment date is estimated. Confirm when cash will leave."});
    for(const m of removed) if(keepObligation(m) && !m.simulation)
        issues.push({job:m.job,title:m.label,amount:Math.abs(m.amount),detail:"An existing timing edit excludes this obligation. Reset it in Plans.",action:"Review exclusions"});
    return issues.sort((a,b)=>b.amount-a.amount || a.title.localeCompare(b.title));
}

// Read only explicitly numbered, conditional installments. Do not send the
// private memo to the browser, infer dates, or combine conflicting schedules.
export function installmentHints(note:string, room:number) {
    const result:{number:number;amount:number}[]=[];
    if (!room || !note || /void|superseded|do not use|cancelled/i.test(note)) return [];
    for (const match of note.matchAll(/^\s*Payment +(\d+) *: *\$((?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d{2})?) +(?:after|upon|when)\b/gim)) {
        const number=Number(match[1]),amount=Math.round(Number(match[2].replaceAll(",",""))*100);
        if(!Number.isSafeInteger(amount)||!Number.isSafeInteger(number)||amount<=0||!number||
            (result.length && number!==result[result.length-1].number+1))return [];
        result.push({number,amount});
    }
    return result.reduce((s,x)=>s+x.amount,0)===room ? result : [];
}
