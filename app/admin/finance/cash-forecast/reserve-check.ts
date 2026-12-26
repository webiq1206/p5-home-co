import {day, month, type Forecast, type Job, type Move} from "./model.ts";

type BankPoint = {date:string; bank:number};
type GoalPoint = {date:string; available:number; goal:number; short:number};
export type ReserveCheck = {
    limit:number;
    low:BankPoint & {held:number; available:number};
    bankLow:BankPoint;
    worstGoal:GoalPoint;
    deadline?:GoalPoint;
    daily:{date:string; held:number; closingHeld:number}[];
    monthly:(GoalPoint & {low:number})[];
    firstReserve?:string;
    firstNegative?:string;
    firstUncovered?:string;
    gap:number;
    caveat?:string;
};

type Hold = (from:string, until:string, amount:number)=>void;
type ClosingAdjustment = (date:string, amount:number)=>void;
type Warn = (text:string)=>void;
const original = (m:Move)=>m.splitDate || m.original || m.date;

// Pair each draw with the next ORIGINAL group of trade costs on its job.
// A late receipt cannot fund work already paid or take the next stage's costs.
// The actual forecast dates determine how long the cash needs to stay reserved.
function lender(rows:Move[], end:string, hold:Hold, warn:Warn) {
    const costs = new Map<string,Move[]>();
    for(const m of rows) {
        if(m.amount>=0 || !(m.planPhase==="lender" || m.kind==="Project cost"))continue;
        const key=original(m);
        const group=costs.get(key)??[];
        group.push(m);
        costs.set(key,group);
    }
    const dates=[...costs.keys()].sort();
    const allocated=new Map<Move,number>();
    const deposits=rows.filter(m=>m.amount>0 && (!m.simulation||m.splitOf) &&
        (m.progress || m.kind==="Lender draw" || m.kind==="Client payment" || m.kind==="Invoice"));
    for(const deposit of deposits.sort((a,b)=>a.date.localeCompare(b.date))) {
        const key=dates.find(d=>d>=original(deposit));
        const group=key && costs.get(key);
        if(!group) {
            hold(day(deposit.date,1),end,deposit.amount);
            warn("Check lender receipts with no matching trade schedule.");
            continue;
        }
        // Only the amount actually expected in our account can be held.
        // Protect later bills first if the receipt covers only part of a stage.
        let left=deposit.amount;
        for(const bill of group.sort((a,b)=>b.date.localeCompare(a.date))) {
            if(bill.date<=deposit.date)continue;
            const used=allocated.get(bill)??0;
            const amount=Math.min(left,-bill.amount-used);
            hold(day(deposit.date,1),bill.date,amount);
            allocated.set(bill,used+amount);
            left-=amount;
            if(!left)break;
        }
    }
}

// Positive ledger entries can only increase tomorrow's hold. Release money
// before today's deposits only to cover a matching expense on this same job.
function advance(j:Job, rows:Move[], start:string, end:string, hold:Hold, warn:Warn, close:ClosingAdjustment) {
    const ledger=j.plannedReserve;
    if(!ledger || (!ledger.start && !ledger.entries.length)) {
        if(j.progressBasis==="advance" || (!ledger && Math.max(j.held,j.advanceBalance??0)>0)){
            hold(start,end,Math.max(j.held,j.advanceBalance??0));
            warn("Check customer funds with no release schedule.");
        }
        return;
    }
    const entries=[...ledger.entries].sort((a,b)=>a.date.localeCompare(b.date));
    const opening=entries.filter(t=>t.date<start).reduce((v,t)=>v+t.amount,ledger.start);
    let held=Math.max(0,opening,j.advanceBalance??0),cursor=start;
    if(held!==opening || (j.advanceBalance!==undefined && j.advanceBalance!==opening))
        warn("The advance differs from the original plan. Check what remains.");
    const expenses=new Map<string,number>();
    for(const m of rows) {
        if(m.amount<0)expenses.set(m.date,(expenses.get(m.date)??0)-m.amount);
        if(m.date!==original(m) || (m.baseAmount!==undefined && m.amount!==m.baseAmount)){
            warn("Advance releases use the original schedule. Verify edited payments.");
            if(m.amount>0 && m.date<original(m)){
                hold(day(m.date,1),day(original(m),1),m.amount);
                close(m.date,m.amount);
                close(original(m),-m.amount);
            }
        }
    }
    for(const entry of entries) {
        if(entry.date<start || entry.date>=end)continue;
        hold(cursor,entry.date,held);
        const available=expenses.get(entry.date)??0;
        const applied=Math.min(available,held,Math.max(0,-entry.amount));
        expenses.set(entry.date,available-applied);
        const before=cursor<=entry.date?held-applied:held;
        if(cursor<=entry.date)hold(entry.date,day(entry.date,1),before);
        held+=entry.amount;
        if(held<0) {
            held=0;
            warn("Advance releases exceed the funds set aside.");
        }
        close(entry.date,held-before);
        cursor=day(entry.date,1);
    }
    hold(cursor,end,held);
}

// Cents, Boise civil dates. Never mutate the forecast or subtract reserves
// from the bank ledger. This compares one year of daily pre-deposit lows.
export function reserveCheck(f:Forecast,targetDate?:string,through?:string):ReserveCheck {
    const limit=f.floor, end=through?day(through,1):month(f.start,12);
    const daily:ReserveCheck["daily"]=[];
    const warnings=new Set<string>();
    const warn:Warn=text=>warnings.add(text);
    const deltas=new Map<string,number>();
    // Daily lows are before deposits. At close, include funds received
    // today and any advance credits released after today's bills cleared.
    const closing=new Map<string,number>();
    const close:ClosingAdjustment=(date,amount)=>closing.set(date,(closing.get(date)??0)+amount);
    const hold:Hold=(from,until,amount)=>{
        if(amount<=0 || from>=until || from>=end || until<=f.start)return;
        const first=from<f.start?f.start:from;
        deltas.set(first,(deltas.get(first)??0)+amount);
        deltas.set(until,(deltas.get(until)??0)-amount);
    };
    const lenderHold:Hold=(from,until,amount)=>{
        hold(from,until,amount);
        // The first protected morning is the day after the deposit.
        // Even when costs clear that morning, the money is held overnight.
        close(day(from,-1),amount);
    };
    // Carry any opening difference not protected by the per-job schedule
    // through every day. It cannot be spent on another project's work.
    if(f.customerFunds.unmatched){
        hold(f.start,end,f.customerFunds.unmatched);
        warn("Check customer funds without a verified release schedule.");
    }
    for(const j of f.jobs) {
        if(!f.selected.has(j.id))continue;
        const rows=f.events.filter(m=>m.job===j.id);
        advance(j,rows,f.start,end,hold,warn,close);
        if(j.progressBasis==="bank")lender(rows,end,lenderHold,warn);
    }
    if(f.incompleteReceipts || f.pending.length || f.errors.length || f.days.at(-1)?.date!==f.end || f.end<day(end,-1))
        warn("The forecast is incomplete. Check missing payments and costs.");
    if(f.conditionalReceipts)warn("Some deposits depend on funding or approvals.");
    let firstReserve:string|undefined,firstNegative:string|undefined,firstUncovered:string|undefined;
    let low:ReserveCheck["low"]|undefined,bankLow:BankPoint|undefined,held=0;
    let worstGoal:GoalPoint|undefined,deadline:GoalPoint|undefined;
    const monthly:ReserveCheck["monthly"]=[];
    for(const d of f.days){
        const {date,low:bank,cash}=d,goal=d.goal??limit;
        if(date>=end)break;
        held+=deltas.get(date)??0;
        const closingHeld=held+(closing.get(date)??0);
        daily.push({date,held,closingHeld});
        const available=bank-held;
        if(!low || available<low.available)low={date,bank,held,available};
        if(!bankLow || bank<bankLow.bank)bankLow={date,bank};
        if(available<goal)firstReserve??=date;
        if(available<0)firstUncovered??=date;
        if(bank<0)firstNegative??=date;
        if(!worstGoal || goal-available>worstGoal.goal-worstGoal.available)
            worstGoal={date,available,goal,short:Math.max(0,goal-available)};
        const balance=cash-held-(closing.get(date)??0);
        if(date===targetDate)deadline={date,available:balance,goal,short:Math.max(0,goal-balance)};
        const last=monthly.at(-1);
        const same=last && last.date.slice(0,7)===date.slice(0,7);
        const point={date,available:balance,goal,short:Math.max(0,goal-balance),
            low:same?Math.min(last.low,available):available};
        if(same)monthly[monthly.length-1]=point;
        else monthly.push(point);
    }
    if(!low || !bankLow || !worstGoal)throw new Error("No daily balances for the reserve check.");
    return {limit,daily,low,bankLow,firstReserve,firstNegative,firstUncovered,worstGoal,monthly,deadline,
        gap:worstGoal.short,caveat:[...warnings].join(" ") || undefined};
}
