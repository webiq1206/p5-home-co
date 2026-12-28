import {validDay} from "../margins/model.ts";
import {assumptions, blank, maxTimingDays, between, day, goalOn, money, month, plan, reserveSchedule, sum, type Book, type Forecast, type Mode, type Move, type Scenario, type Snapshot} from "./model.ts";
import {incomeFor,receiptChecks} from "./income.ts";
import {revenueGoal} from "./insights.ts";
import {mapFor,period} from "./map-reserves.ts";
import {decisions,type DecisionReport} from "./cfo.ts";
import {clientReceipt,lenderReceipt,receiptPayer} from "./receipt-delay.ts";
import {drawReminder} from "../../guided-tasks.ts";
import {protectedMove} from "./matching.ts";

// Decision inputs and monetary outputs are integer cents. Only burden and margin
// are percentage points. No remote calls, private notes or changes to the plan.
export const windows=["30 days","90 days","365 days","24 months","36 months"] as const;
export type WindowName=typeof windows[number];
export type Decision={
    kind:"priorities"|"hire"|"delay"|"marketing"|"overhead"|"spend"|"distribute"|"reserve"|"vendors"|"revenue"|"profit";
    /** Only selected locally from verified, current, dated lender receipts. */
    funding?:DrawTarget;
    iccu?:DrawTarget;
    earlyBill?:DrawTarget & {days:number};
    additional?:boolean;
    payDay?:1|15;
    month?:string;
    pauseDays?:number;
    amount?:number; days?:number; start?:string; burden?:number; nextOnly?:boolean;
};
export type DrawTarget=Pick<Move,"id"|"job"|"label"|"amount"|"date">;
export function iccuDraws(f:Forecast,book:Book):DrawTarget[]{
    return f.events.filter(m=>m.date>=f.start&&m.date<=f.end&&!m.issuedOn&&!m.simulation&&!m.optionalScope&&
        clientReceipt(m)&&receiptPayer(m,f,book.funds)?.payer==="ICCU")
        .map(({id,job,label,amount,date})=>({id,job,label,amount,date}));
}
export function billChoices(f:Forecast):DrawTarget[]{
    return f.events.filter(m=>m.date>f.start&&m.date<=f.end&&!m.issuedOn&&!m.simulation&&!m.splitOf&&
        !m.needsDate&&m.amount<0&&["Bill","Contractor","Purchase order"].includes(m.kind))
        .map(({id,job,label,amount,date})=>({id,job,label,amount,date}));
}
export function drawScenario(book:Book,current:Scenario|undefined,draw:DrawTarget,days:number):Scenario{
    const base=current??blank("Draw timing test","draft");
    const original=base.changes.find(c=>c.id===draw.id)??book.base.changes.find(c=>c.id===draw.id);
    const change={...original,id:draw.id,skip:false,date:day(draw.date,days)};
    return {...base,changes:[...base.changes.filter(c=>c.id!==draw.id),change]};
}
export type Horizon={
    outside?:{low:number;date:string;gap:number;first?:string};
    mode:Mode; label:string; through:string; low:number; lowDate:string; close:number;
    gap:number; gapDate:string; gapGoal:number; headroom:number; firstShort?:string;
    baselineLow:number; baselineClose:number; net:number; incoming:number; outgoing:number;
};
export type Advice={
    scenario?:Scenario;
    monthDetail?:string;
    reserveTest?:{title:string;detail:string;preview:Scenario};
    kind:Decision["kind"]; title:string; recommendation:string; provisional:boolean;
    warnings:string[]; calculations:string[]; actions:string[];
    horizons:Horizon[]; history:{month:string;overhead:number}[];
    deadlines:{date:string;label:string;amount:number;kind:string}[];
    targets:{safeSpend:number|null;reserve:number;protectedNow:number;monthlyBurn:number;breakEven:number|null;additionalSales:number|null;margin:number|null};
};
const titles:Record<Decision["kind"],string>={
    priorities:"What to address first",hire:"Can we afford this hire?",delay:"Slower customer payments",
    marketing:"Monthly advertising budget",overhead:"Additional monthly overhead",spend:"One-time purchase",
    distribute:"Owner distribution",reserve:"Money to set aside",vendors:"Upcoming vendor payments",
    revenue:"Sales needed to cover regular bills",profit:"Profit and sales targets"
};
const ad=(m:Move)=>!m.job&&m.kind==="Advertising"&&m.amount<0;
const modes:Mode[]=["Expected","Conservative","Optimistic"];
const targetPct=18;
const fmt=(n:number)=>money(n);

export function analyzeDecision(d:Snapshot,book:Book,scenario:Scenario|undefined,input:Decision,
    view:{mode?:Mode;horizon?:WindowName;report?:DecisionReport}={}):Advice{
    const outlook=view.mode??"Expected",horizon=view.horizon??"36 months";
    const report=view.report;
    const parameters=assumptions(d,book.rules,book.budget,book.decisions);
    const expected=plan(d,book,"Expected",scenario);
    const kind=input.kind;
    // Never insert another full month of ads into a month already underway.
    const start=input.start??(kind==="marketing"&&!d.today.endsWith("-01")?month(d.today.slice(0,7)+"-01",1):d.today);
    const checks=new Set<string>(),calculations:string[]=[],actions:string[]=[];
    const warn=(s:string)=>checks.add(s);
    for(const issue of d.integrityChecks??[])warn(issue);
    for(const issue of report?.issues??[])warn(issue);
    if(expected.events.some(m=>m.amount>0&&m.optionalScope))
        warn("Some receipts depend on unsigned work. Use confirmed work before approving extra spending.");
    if(expected.incompleteReceipts)warn("Some payments are missing. Check the project schedule before relying on these numbers.");
    if(expected.conditionalReceipts)warn("Some payments depend on approvals or bank draws. Confirm them before committing money.");
    const amount=input.amount??0;
    const today=d.today;
    const duration=input.days??0;
    const burden=input.burden??0;
    const valueOK=Number.isSafeInteger(amount)&&amount>=0&&amount<=100_000_000_000;
    const timed=["hire","delay","marketing","overhead","spend","distribute"].includes(kind);
    const required=["hire","marketing","overhead"].includes(kind);
    let problem="";
    if(!valueOK)problem="Enter the amount as a positive dollar value with at most two decimal places.";
    else if(timed&&(!validDay(start)||start<today||start>expected.end))problem="Choose a start date inside the 36-month forecast.";
    else if(required&&(input.amount===undefined||(!amount&&kind!=="marketing")))
        problem=kind==="hire"?"Enter an annual base salary.":"Enter the proposed amount.";
    else if(kind==="hire"&&(!Number.isFinite(burden)||burden<0||burden>100))problem="Specify an employer cost percentage from 0 to 100.";
    else if((kind==="delay"||kind==="reserve"&&input.days!==undefined)&&(!Number.isInteger(duration)||duration<=0||duration>maxTimingDays))
        problem="Specify a whole number of days from 1 to "+maxTimingDays+".";
    else if(kind==="reserve"&&duration&&input.amount!==undefined)problem="Choose how many days to cover or how much to save.";
    else if(kind==="reserve"&&duration&&!parameters.burn)problem="Enter our monthly costs to see how many days our savings would cover.";
    // A general timing question never moves lender funds. The isolated draw
    // preview needs an exact local match, including the original date/amount.
    const selectedDraw=kind==="delay"?input.iccu:undefined;
    if(selectedDraw&&!problem){
        const matches=iccuDraws(expected,book).filter(m=>m.id===selectedDraw.id&&m.amount===selectedDraw.amount&&
            m.job===selectedDraw.job&&m.label===selectedDraw.label&&m.date===selectedDraw.date);
        if(matches.length!==1)problem="This draw changed or is no longer verified. Select the current ICCU draw again.";
        else if(day(selectedDraw.date,duration)>expected.end)problem="This draw would fall outside the forecast. Check it separately before relying on funds.";
    }
    if(kind==="delay"&&"scope" in input&&input.scope!=="all")problem=drawReminder;
    const receipts=kind==="delay"&&!problem?expected.events.filter(m=>clientReceipt(m)&&m.date>=start&&
        (selectedDraw?m.id===selectedDraw.id:!lenderReceipt(m,expected,book.funds))):[];
    const dated=input.nextOnly?receipts.filter(m=>m.date===receipts[0]?.date):receipts;
    const delayed=dated.filter(m=>!amount||m.amount===amount);
    if(!problem&&kind==="delay"&&(!delayed.length||((input.nextOnly||amount)&&delayed.length!==1)))
        problem=!delayed.length?"No direct customer payment matches. Check the payer and amount. No dates were moved.":
            input.nextOnly?"Several customer payments share the earliest date. Choose a specific payment in the calendar.":
            "Several payments match that amount. Choose the specific payment in the calendar.";
    const bill=input.earlyBill;
    if(bill&&!problem){
        const matches=billChoices(expected).filter(m=>m.id===bill.id&&m.amount===bill.amount&&
            m.job===bill.job&&m.label===bill.label&&m.date===bill.date);
        if(!selectedDraw||matches.length!==1)problem="Choose one current unpaid bill and one confirmed draw.";
        else if(!Number.isInteger(bill.days)||bill.days<1||bill.days>maxTimingDays||day(bill.date,-bill.days)<today)
            problem="The proposed bill date needs to be today or later.";
    }
    let preview=selectedDraw&&!problem?drawScenario(book,scenario,selectedDraw,duration):undefined;
    if(preview&&bill)preview=drawScenario(book,preview,bill,-bill.days);
    if(preview)warn((bill?"The test changes a draw date and a bill date.":"Only this confirmed ICCU draw moves in the test.")+" Verify inspection, submission, approval and clearance dates.");
    if(problem)warn(problem);
    if(!d.connected||!d.fresh)warn("Refresh QuickBooks before relying on these amounts.");
    if(d.taxBasis&&!d.taxBasis.confirmed)warn("The tax amount is an estimate. Verify the amount and payment dates with your accountant.");
    if(!d.balanceSync)warn("Check that the starting cash matches the bank accounts on the balance sheet.");
    if(!parameters.burn)warn("Check our regular monthly costs.");
    if(!parameters.reserve)warn("Confirm how much we want to keep in savings.");
    if(!book.budget||book.rules.burn!==null){
        const covered=(label:string)=>d.overhead?.some(x=>x.kind===label&&x.amount>0)||
            d.moves.some(x=>!x.job&&x.kind===label&&x.amount<0&&x.repeat&&x.repeat!=="Once");
        if(!covered("Owner pay"))warn("Check what both owners will be paid before spending more.");
        if(!covered("Payroll tax"))warn("Check payroll taxes and when we owe them before spending more.");
    }
    if(book.budget&&(book.budget.annual<=0||!book.budget.monthly.some(m=>m.kind==="Payroll tax"&&m.amount>0)))
        warn("The plan shows zero for owner pay or payroll taxes. Check both amounts.");
    if(d.overdue>0)warn(fmt(d.overdue)+" is past due. Check when we expect to be paid.");
    if(d.undeposited>0)calculations.push(fmt(d.undeposited)+" in payments waiting for deposit is left out of our starting cash.");
    for(const w of d.warnings)warn(w);
    for(const i of expected.issues)warn(i.title+". "+i.detail);
    if(scenario)warn("This is a what-if plan. Compare the changes with our regular plan.");
    const reserve=!problem&&kind==="reserve"?
        duration?Math.ceil(parameters.burn*12*duration/365):input.amount??parameters.reserve:parameters.reserve;
    const schedule=reserveSchedule(d,book.rules);
    const protectedNow=d.tax+Math.max(book.rules.minimum??0,d.reserveBuild?.protected??0);
    const floor=Math.max(reserve+d.tax,protectedNow);
    if(reserve<parameters.reserve)warn("Saving less leaves us less room for surprises. Check our savings goal.");
    const annual=!problem&&kind==="hire"?Math.round(amount*(1+burden/100)):0;
    const annualShare=(n:number)=>Math.round(n*annual/12);
    const arrivals=new Map(delayed.map(m=>[m.id,day(m.date,duration)]));
    const arrival=(m:Move)=>{const date=arrivals.get(m.id);return date&&date>m.date?date:m.date};
    const history=(d.actualMonths??[]).filter(m=>m.month<today.slice(0,7)).map(m=>({
        month:m.month,overhead:m.lines.reduce((n,l)=>n+l.amount,0)
    })).sort((a,b)=>a.month.localeCompare(b.month)).slice(-12);
    const prior=history.at(-2),latest=history.at(-1);
    if(prior&&latest&&month(prior.month+"-01",1).startsWith(latest.month)){
        const difference=latest.overhead-prior.overhead;
        calculations.push("Posted operating expenses were "+fmt(latest.overhead)+" in "+latest.month+
            (difference?" ("+fmt(Math.abs(difference))+(difference>0?" higher":" lower")+" than "+prior.month+").":" (unchanged from "+prior.month+")."));
    }else calculations.push("We need two full months in a row to compare regular costs.");
    const periods={"30 days":day(today,29),"90 days":day(today,89),"365 days":day(today,364),"24 months":day(month(today,24),-1),"36 months":expected.end};
    const throughDate=periods[horizon];
    const deadlineEnd=view.horizon?throughDate:periods["90 days"];
    const deadlines=d.moves.filter(m=>m.date&&!m.needsDate&&!m.estimated&&!m.simulation&&m.date<=deadlineEnd&&
        (m.kind==="Deadline"||m.source==="QuickBooks"&&["Bill","Purchase order","Invoice"].includes(m.kind)))
        .filter(m=>kind!=="vendors"||m.amount<0)
        .map(({date,label,kind,amount})=>({date,label,kind,amount}))
        .sort((a,b)=>a.date.localeCompare(b.date)||a.amount-b.amount);
    const due=deadlines.filter(x=>x.amount<0&&x.date<=day(today,6));
    const dueAmount=-sumDue(due);
    const firstYear=day(month(today,12),-1);
    const horizons:Horizon[]=[];
    const breaches=new Map<Mode,string>();
    let yearChange=0,baseAds=0,beyond=0;
    // The shared report protects tax, job money, principal and savings.
    // New spending may lower that limit but never raise it.
    const active=outlook==="Expected"?expected:plan(d,book,outlook,scenario);
    const base=report?.expected.coverage?mapFor(d,active,book,scenario,report):undefined;
    let ceiling=Math.min(report?.safe??Infinity,base?base.available??0:Infinity);
    let selected=expected;
    for(const mode of modes){
        const f:Forecast=mode===outlook?active:mode==="Expected"?expected:plan(d,book,mode,scenario);
        const shifted=preview?plan(d,book,mode,preview):undefined;
        if(shifted)for(const error of shifted.errors)warn(error);
        if(mode===outlook)selected=shifted??f;
        for(const error of f.errors)warn(error);
        const adjustments=new Map<string,{incoming:number;outgoing:number}>();
        function change(date:string,incoming:number,outgoing:number){
            const delta=adjustments.get(date)??{incoming:0,outgoing:0};
            delta.incoming+=incoming;delta.outgoing+=outgoing;
            adjustments.set(date,delta);
            if(mode===outlook&&date<=firstYear)yearChange+=outgoing;
        }
        if(!problem){
            if(kind==="hire"||kind==="overhead"||kind==="marketing"){
                for(let i=0;month(start,i)<=f.end;i++){
                    const date=month(start,i),next=month(start,i+1);
                    if(kind==="hire")change(date,0,annualShare(i+1)-annualShare(i));
                    if(kind==="overhead")change(date,0,amount);
                    if(kind==="marketing"){
                        if(input.additional){change(date,0,amount);continue}
                        const ads=f.events.filter(m=>ad(m)&&m.date>=date&&m.date<next);
                        const fixed=-sum(ads.filter(protectedMove));
                        if(mode===outlook&&i<12)baseAds-=sum(ads);
                        for(const e of ads)if(!protectedMove(e))change(e.date,0,e.amount);
                        if(fixed>amount)warn("Existing advertising commitments exceed the target and remain scheduled.");
                        change(date,0,Math.max(0,amount-fixed));
                    }
                }
            }else if(kind==="spend"||kind==="distribute") change(start,0,amount);
            else if(kind==="delay"&&!preview){
                for(const e of f.events)if(arrivals.has(e.id)&&clientReceipt(e)&&!lenderReceipt(e,f,book.funds)){
                    change(e.date,-e.amount,0);
                    const date=arrival(e);
                    if(date<=f.end)change(date,e.amount,0);
                    else if(mode==="Expected")beyond+=e.amount;
                }
            }
        }
        // Use the planner's existing timing, including scenario edits and
        // earlier/later receipts. Pay out before same-day deposits clear.
        let cash=d.bank,low=cash,lowDate=today,baselineLow=cash,incoming=0,outgoing=0;
        // The smallest bank balance and the biggest savings gap may be on
        // different days. Savings stay in cash. They are never a cash payment.
        let headroom=Infinity,gapDate="",gapGoal=0,firstShort:string|undefined;
        for(const [index,baseline] of f.days.entries()){
            const row=shifted?.days[index]??baseline;
            const delta=adjustments.get(row.date);
            const paid=row.outgoing+(delta?.outgoing??0),received=row.incoming+(delta?.incoming??0);
            const trough=cash-paid;
            if(report&&mode===outlook&&kind!=="delay"){
                const i=between(today,row.date);
                const onTime=report.expected.daily[i];
                if(onTime){
                    const difference=trough-row.low;
                    ceiling=Math.min(ceiling,Math.min(onTime.ownRoom,base?.days[i]?.usable??Infinity)+difference);
                }
            }
            const target=Math.max(protectedNow,goalOn(schedule,reserve,row.date))-(row.taxUsed??0);
            if(trough<target&&!breaches.has(mode))breaches.set(mode,row.date);
            if(trough<0&&!firstShort)firstShort=row.date;
            if(trough-target<headroom){
                headroom=trough-target;
                gapDate=headroom<0?row.date:"";
                gapGoal=headroom<0?target:0;
            }
            if(trough<low){low=trough;lowDate=row.date}
            baselineLow=Math.min(baselineLow,baseline.low);
            cash=trough+received;
            incoming+=received;
            outgoing+=paid;
            for(const label of windows)if(row.date===periods[label])
                horizons.push({mode,label,through:row.date,low,lowDate,baselineLow,baselineClose:baseline.cash,net:incoming-outgoing,close:cash,
                    gap:Math.max(0,-headroom),gapDate,gapGoal,headroom,firstShort,incoming,outgoing});
        }
    }

    // Use exactly the selected plan and reserve rules in Money Map. Legacy
    // standalone calculations lack a verified report and never overrule it.
    let monthDetail:string|undefined,reserveTest:Advice["reserveTest"];
    if(base){
        if(input.month&&kind==="priorities"){
            const span=base.months.find(m=>m.start.startsWith(input.month!));
            if(span){
                const bill=span.low.items.filter(m=>m.amount<0).sort((a,b)=>a.amount-b.amount)[0];
                const incoming=span.points.filter(p=>p.date>=span.low.date).reduce((n,p)=>n+p.incoming,0);
                monthDetail=span.start+" to "+span.end+". "+
                    (span.low.short?"Short by "+fmt(span.low.short):"Above the minimum by "+fmt(span.low.outside-base.policy.minimum))+
                    " on "+span.low.date+" before deposits. "+(bill?bill.label+" takes "+fmt(-bill.amount)+" that day. ":"")+
                    fmt(incoming)+" in receipts is due on or after the low. Closing bank balance is "+fmt(span.closing)+".";
            }
        }
        if(kind==="reserve"&&!input.amount&&!input.days){
            const next=base.days.find(p=>p.due);
            if(next){
                const days=input.pauseDays??1;
                const end=day(next.date,days-1);
                if(base.policy.caps.length<300&&days>0&&end<=active.end){
                    const preview={...(scenario??blank("Set-aside test","draft")),reservePlan:{...base.policy,
                        caps:[...base.policy.caps,{date:next.date,end,tax:0,operating:0}]}};
                    const after=mapFor(d,active,book,preview,report!);
                    const caught=after.days.find(p=>p.date>end&&p.due&&p.taxGap===0&&p.opGap===0);
                    reserveTest={preview,title:next.date+" · New requirements of "+fmt(next.budgetTax)+" for tax and "+fmt(next.budgetOperating)+" for operations.",
                        detail:"Pausing transfers through "+end+" keeps the reserve requirement in place. The next 90 days’ low after savings is "+fmt(after.near.low.outside)+
                            ". "+(caught?"Both targets are funded on "+caught.date+".":"The plan does not fully fund both targets within this window.")+
                            " Taxes due and actual payments stay scheduled."};
                }
            }
        }
        for(const issue of base.problems)warn(issue);
        const compared=preview?mapFor(d,selected,book,preview,decisions(d,selected,book,outlook,preview,true)):
            problem||!["hire","marketing","overhead","spend","distribute","delay","reserve"].includes(kind)?base:undefined;
        if(compared)for(const h of horizons)if(h.mode===outlook){
            const part=period(compared.days.slice(0,between(today,h.through)+1));
            h.outside={low:part.low.outside,date:part.low.date,gap:part.low.short,first:part.first};
        }
    }
    const projected=incomeFor(selected,scenario,today,firstYear,outlook,book.rules);
    for(const issue of projected.issues)warn(issue);
    const coverage=receiptChecks(expected);
    if(coverage.incomplete)warn("Some project payments are missing or need a date. Check Income.");
    if(coverage.conditional)warn(fmt(coverage.conditional)+" of the full forecast depends on work or payments still to be confirmed.");
    const missingWork=projected.estimatedOnly||projected.missingEarnings.length>0||coverage.incomplete||coverage.conditional>0||
        (!projected.earningsComplete&&projected.jobs.length>0);
    const incomplete=missingWork||!projected.earningsComplete;
    if(incomplete){
        warn("Check the job schedule and costs before relying on profit or extra spending.");
        actions.push("Open Income to check job payments, dates and missing costs before setting a sales goal.");
    }
    const overheadDelta=kind==="hire"||kind==="marketing"||kind==="overhead"?yearChange:0;
    const expenses=Math.max(0,projected.expenses+overheadDelta);
    const net=projected.net-overheadDelta;
    const margin=parameters.gross>0&&parameters.gross<=100?parameters.gross:null;
    const goal=margin&&!missingWork?revenueGoal(expenses,margin,targetPct,projected.revenue,net):null;
    const annualTarget=!problem&&amount>0&&(kind==="profit"||kind==="revenue");
    const additionalSales=missingWork?null:annualTarget?
        kind==="revenue"?Math.max(0,amount-projected.revenue):
        margin?Math.ceil(Math.max(0,amount-net)*100/margin):null:goal?.additional??null;
    const annualAds=book.budget?.monthly.find(r=>r.kind==="Advertising")?.amount??d.overhead?.find(r=>r.kind==="Advertising")?.amount??Math.round(baseAds/12);
    const monthlyBurn=Math.max(0,parameters.burn+(problem?0:kind==="hire"?Math.round(annual/12):kind==="overhead"?amount:kind==="marketing"?amount-annualAds:0));
    const full=horizons.find(h=>h.mode==="Expected"&&h.label==="36 months")!;
    const stress=horizons.find(h=>h.mode==="Conservative"&&h.label==="36 months")!;
    const primary=horizons.find(h=>h.mode===outlook&&h.label===horizon)!;
    const downside=horizons.find(h=>h.mode==="Conservative"&&h.label===horizon)!;
    if(report&&kind==="delay"&&!problem)
        warn("This timing test compares bank balances. Recheck project holds and taxes in a saved plan before committing funds.");
    if(report&&["priorities","profit","revenue","vendors"].includes(kind)){
        const daily=report.expected.daily.filter(r=>r.date<=throughDate);
        if(daily.length){
            const worst=daily.reduce((a,z)=>a.ownRoom<=z.ownRoom?a:z);
            calculations.unshift("After protecting customer funds, estimated taxes, loan principal and savings through "+daily.at(-1)!.date+
                ", the smallest cushion is "+fmt(worst.ownRoom)+" on "+worst.date+".");
            if(worst.ownRoom<0)actions.push("Find "+fmt(-worst.ownRoom)+" by "+worst.date+
                " to protect the plan. Verify earned draws, update trade dates by agreement and pause optional purchases.");
        }
    }
    if(outlook!=="Expected")warn("Alternate outlook selected. Review the operating plan and underlying assumptions before acting.");
    if(!problem&&timed&&start>throughDate)warn("The change begins after the selected period. Choose a longer view.");
    if(!problem&&timed&&kind!=="delay"&&start<=throughDate)calculations.push(
        "Through "+throughDate+", this changes the ending bank balance from "+fmt(primary.baselineClose)+" to "+fmt(primary.close)+
        ". The lowest bank balance changes from "+fmt(primary.baselineLow)+" to "+fmt(primary.low)+".");
    if(!problem){
        if(kind==="hire"){
            calculations.push(fmt(amount)+" in pay plus "+burden+"% employer costs gives "+fmt(annual)+" a year. Set aside about "+fmt(Math.round(annual/12))+" monthly from "+start+".");
            if(input.burden===undefined)warn("Only base pay is included. Confirm payroll taxes, benefits and other employer costs.");
            if(margin)calculations.push("At the assumed margin, covering this hire requires about "+fmt(Math.ceil(annual*100/margin))+" in extra sales a year if we keep "+margin+"% after job costs.");
            actions.push("Verify payroll dates, benefits and new signed work before making an offer.");
        }else if(kind==="marketing"){
            calculations.push((input.additional?"Add to planned advertising by ":"Replace planned company advertising with ")+fmt(amount)+" every month from "+start+". Existing commitments stay. No new leads or sales are assumed.");
            if(book.rules.burn!==null||!book.budget&&!d.overhead?.length)warn("Check if ads are already part of the monthly budget.");
            if(margin)calculations.push("At "+margin+"% after job costs, "+fmt(amount)+" in ads needs "+fmt(Math.ceil(amount*100/margin))+" of paid sales per month to cover this line alone."+
                (amount>annualAds?" Compared with "+fmt(annualAds)+" monthly, the increase needs "+fmt(Math.ceil((amount-annualAds)*100/margin))+" more in paid monthly sales.":""));
            actions.push("Check the profit on signed jobs that came from these ads before spending more.");
        }else if(kind==="overhead")calculations.push("Add "+fmt(amount)+" monthly from "+start+". No existing bill is removed.");
        else if(kind==="delay"){
            const first=delayed[0];
            if(preview){
                const name=expected.jobs.find(j=>j.id===first.job)?.name;
                calculations.unshift((name?name+" · ":"")+first.label+" · "+fmt(first.amount)+" moves from "+first.date+" to "+arrival(first)+". "+
                    (bill?bill.label+" · "+fmt(-bill.amount)+" moves from "+bill.date+" to "+day(bill.date,-bill.days)+". All other dates stay scheduled.":"Bills and all other receipts stay scheduled."));
                actions.push(drawReminder);
            }else calculations.unshift("Test "+duration+" days from the planned dates. Move "+delayed.length+" direct customer payment"+(delayed.length===1?"":"s")+" totaling "+fmt(sum(delayed))+
                ". First change is "+fmt(first.amount)+" from "+first.date+" to "+arrival(first)+". Bills and lender draws keep their scheduled dates.");
            if(!delayed.some(m=>m.date<=throughDate))calculations.push("The first change is outside this period. Select a longer view to see it.");
            if(beyond)calculations.push(fmt(beyond)+" in payments would arrive beyond the end of this forecast.");
            actions.push("Confirm the work and inspection milestones that release the next payments.");
        }else if(kind==="reserve"){
            calculations.push((duration?"We used a year of regular costs divided by 365, then multiplied by "+duration+" days. ":"")+"Our goal is "+fmt(floor-d.tax)+" in savings plus "+fmt(d.tax)+" for taxes, or "+fmt(floor)+" in all."+
                (floor>reserve+d.tax?" We keep all existing savings even if the new goal is smaller.":""));
        }else if((kind==="spend"||kind==="distribute")&&amount){
            calculations.push("One "+(kind==="spend"?"purchase":"owner distribution")+" of "+fmt(amount)+" on "+start+". This affects cash only. No tax or expense classification is assumed.");
        }
    }
    const recent=history.slice(-3);
    const average=recent.length?Math.round(recent.reduce((n,x)=>n+x.overhead,0)/recent.length):0;
    const reserveBasis=Math.max(average,monthlyBurn,0);
    const suggested=Math.ceil(reserveBasis*12*90/365);
    if(reserveBasis>0&&(kind==="reserve"||kind==="priorities"||kind==="distribute")){
        calculations.push("Planning assumption for 90 days of bills is "+fmt(suggested)+" before tax, using "+
            (recent.length?"the higher of "+fmt(monthlyBurn)+" in planned monthly costs and "+fmt(average)+" in average monthly costs for "+recent.length+" completed months.":fmt(monthlyBurn)+" monthly operating costs. No completed months were available.")+
            " Tax funds of "+fmt(d.tax)+" stay separate.");
        if(suggested>floor-d.tax)actions.push("When bills are covered, test a longer-term savings goal of "+fmt(suggested)+" before taking extra owner draws.");
    }
    calculations.push("We start with "+fmt(d.bank)+" in the bank. Each day we count bills before deposits.");
        if(schedule.reserveBuild){
            calculations.push("Protect "+fmt(schedule.reserveBuild.protected)+" already set aside and "+fmt(d.tax)+" for taxes today. "+
            "The operating goal rises on the 1st and 15th to "+fmt(Math.max(reserve,schedule.reserveBuild.protected))+" by "+schedule.reserveBuild.finish+". Both reserves reduce the cash budget even when transfers have to wait. No money moves.");
    }else calculations.push("We aim to keep "+fmt(floor)+" for savings and taxes.");
    if(expected.customerFunds.opening)calculations.push(fmt(expected.customerFunds.opening)+" of the bank balance is set aside for customers. We leave it out of what we can spend.");
    const tightest=(h:Horizon)=>h.low<0?"we’d be short by "+fmt(-h.low)+" on "+h.lowDate:"we’d have as little as "+fmt(h.low)+" left on "+h.lowDate;
    calculations.push("Through "+throughDate+", "+tightest(primary)+" before deposits. This checks the bank balance. The cash available after customer funds and other commitments can be lower.");
    if(primary.through!==full.through&&stress.low<0&&stress.lowDate>throughDate)
        calculations.push("Looking further out, in the downside case "+tightest(stress)+". Spending is checked over the full 36 months.");
    if(projected.jobs.length&&(kind==="profit"||kind==="priorities"||kind==="revenue")){
        calculations.push("For priced work over 12 months, "+fmt(projected.profit)+" in job profit plus "+fmt(projected.office)+
            " for P5 labor leaves "+fmt(projected.before)+" before company payroll and expenses. These amounts are inside customer payments. "+
            (incomplete?"Only jobs with an earnings schedule are included. Check unpriced work before using this subtotal.":"We count payroll once."));
    }
    if(due.length||kind==="vendors")calculations.push(fmt(dueAmount)+" in bills and orders is due by "+day(today,6)+", including past due balances. Open bills total "+fmt(d.ap)+".");
    if(kind==="revenue"||kind==="profit"||kind==="priorities"){
        if(incomplete){
            calculations.push("The next 12 months include "+fmt(projected.projectCash)+" in scheduled job payments and "+fmt(expenses)+" in operating costs. We need more details to estimate sales and profit.");
            if(projected.unassignedCash)calculations.push(fmt(projected.unassignedCash)+" in other customer payments still needs a job. This is included in money in.");
        }else calculations.push("Over the next 12 months, we expect sales of "+fmt(projected.revenue)+", operating expenses "+fmt(expenses)+" and net income "+fmt(net)+".");
        if(!incomplete&&margin&&goal){
            calculations.push("To cover our regular costs, divide "+fmt(expenses)+" by the "+margin+"% we keep after job costs. This assumes our regular costs stay the same.");
            const objective=annualTarget?fmt(amount)+" annual "+(kind==="profit"?"net income":"revenue"):targetPct+"% net margin";
            calculations.push(additionalSales===null?"We’d have to keep more after job costs to reach "+objective+".":fmt(additionalSales)+" additional sales to reach "+objective+". Clients may pay after we finish the work.");
        }else if(!incomplete)warn("Check how much we keep after job costs before setting a sales goal.");
    }
    if(due.length)actions.push("Check "+due.length+(due.length===1?" payment totaling ":" payments totaling ")+fmt(dueAmount)+" through "+day(today,6)+" against due dates and amounts already paid.");
    if(kind==="vendors"){
        const oldest=deadlines.find(r=>r.amount<0);
        if(oldest)actions.push("Check "+oldest.label+" ("+fmt(-oldest.amount)+") "+(oldest.date<today?"now. The recorded date was ":"before ")+oldest.date+". Confirm payment terms and any partial payments.");
        const undated=d.moves.filter(m=>m.source==="QuickBooks"&&m.amount<0&&(!m.date||m.needsDate));
        if(undated.length)warn("Check due dates for "+fmt(-sum(undated))+" we owe vendors.");
        if(!oldest)actions.push("No verified bill or order date is available through "+deadlineEnd+". Reconcile the vendor list with open bills before scheduling payments.");
    }
    if(kind==="profit"||kind==="priorities"){
        const signed=expected.jobs.filter(j=>j.signed&&expected.selected.has(j.id));
        const exposure=signed.map(j=>({name:j.name,difference:j.budget?j.actual+j.committed-j.budget:0}))
            .sort((a,b)=>b.difference-a.difference).find(x=>x.difference>0);
        if(exposure)actions.push("Review "+exposure.name+" first. Costs on the books and orders we agreed to put us over budget by "+fmt(exposure.difference)+". Check changes to the job and which bills belong to it.");
        const short=signed.flatMap(j=>j.net==null?[]:[{name:j.name,gap:Math.round((j.contract+j.approved)*targetPct/100)-j.net}])
            .sort((a,b)=>b.gap-a.gap).find(x=>x.gap>0);
        if(short)actions.push("Review remaining costs and approved pricing on "+short.name+". Projected profit falls "+fmt(short.gap)+" short of "+targetPct+"% at the existing price.");
        if(latest&&prior&&month(prior.month+"-01",1).startsWith(latest.month)){
            const changes=new Map<string,number>();
            for(const m of d.actualMonths??[])if(m.month===latest.month||m.month===prior.month)
                for(const line of m.lines)changes.set(line.kind,(changes.get(line.kind)??0)+line.amount*(m.month===latest.month?1:-1));
            const increase=[...changes].filter(([,amount])=>amount>0).sort((a,b)=>b[1]-a[1])[0];
            if(increase)actions.push("Inspect "+increase[0]+" first among operating costs. It rose "+fmt(increase[1])+" in "+latest.month+". Separate one-time charges from recurring increases.");
        }
        if(!incomplete&&kind==="profit"&&additionalSales&&net<0)actions.push("Check the "+fmt(-net)+" projected operating loss against unpriced work and cash-only payments before setting a sales target.");
    }
    if(d.overdue)actions.push("Follow up on "+fmt(d.overdue)+" of overdue invoices. Confirm when funds will clear.");
    if(expected.pending.length)actions.push("Resolve "+expected.pending.length+" undated or potentially duplicated entries before relying on future receipts.");
    const breach=[breaches.get(outlook),breaches.get("Conservative")].filter((date):date is string=>!!date&&date<=throughDate).sort()[0];
    if(breach)actions.unshift("Check customer payments and extra spending "+(breach===today?"today":"before "+breach)+
        (d.reserveBuild?". We may fall behind on savings. Cover bills and keep taxes and existing savings protected first.":". That’s when we might start using money set aside for savings and taxes."));
    if(primary.firstShort&&(d.reserveBuild||!breach||breach>=primary.firstShort))actions.unshift("Confirm deposits and payment dates "+(primary.firstShort===today?"today":"before "+primary.firstShort)+". We could run out of cash for bills even if we pause new savings.");
    if(!problem&&kind==="delay"&&delayed.length){
        const next=delayed[0];
        actions.push("Verify "+fmt(next.amount)+" on "+arrival(next)+" before promising those funds to trades. Request written changes before any earlier bill is due.");
    }
    if(!preview&&[...expected.pending,...expected.events].some(m=>clientReceipt(m)&&lenderReceipt(m,expected,book.funds)))
        actions.push(drawReminder);
    if(!actions.length)actions.push("Check the bank against our next payday, job bills and customer payments.");
    const firstMonth=horizons.find(h=>h.mode==="Expected"&&h.label==="30 days")!;
    const baseDue=expected.days.slice(0,30).reduce((n,row)=>n+row.outgoing,0);
    const extraDue=Math.max(0,firstMonth.outgoing-baseDue);
    // A phased plan's free balance already protects funded savings and tax.
    // A larger future goal cannot release more spending money today.
    const nowAvailable=expected.free+(d.reserveBuild?0:expected.floor-floor)-extraDue;
    if(extraDue>0&&nowAvailable<0)warn("This would use cash reserved for taxes, project advances or upcoming payments.");
    if(report&&ceiling<0)warn("This choice could consume protected money or take P5 below its savings schedule.");
    const provisional=checks.size>0;
    const immediate=Math.min(nowAvailable,full.headroom,stress.headroom,ceiling);
    const safeSpend=provisional?null:Math.max(0,immediate);
    if((kind==="spend"||kind==="distribute")&&safeSpend!==null)
        calculations.push("We check what’s free to spend today. Then we check how much stays above each day’s goal over 36 months, even if things go worse. We use the smaller amount.");
    const savingsRisk=(h:Horizon)=>h.low<protectedNow?
        "We could use "+fmt(protectedNow-h.low)+" of the money held for taxes and existing savings on "+h.lowDate+". Put extra spending on hold.":
        "Scheduled bills are covered, but we could be "+fmt(h.gap)+" below the "+fmt(h.gapGoal)+" savings and tax goal on "+h.gapDate+". "+
        (d.reserveBuild?"Save less that month and check again when deposits clear.":"Hold off on extra spending.");
    const recommendation=problem||(
        primary.outside?.gap?"Short by "+fmt(primary.outside.gap)+" on "+primary.outside.date+" after reserves and the cash minimum. Check payments due by "+primary.outside.first+" before committing more.":
        primary.low<0?"Hold off on extra spending. Through "+throughDate+", "+tightest(primary)+" before deposits.":
        report&&ceiling<0?"Hold off. This plan needs "+fmt(-ceiling)+" more to protect project cash, taxes, debt and savings over the extended cash check.":
        incomplete?"Wait before committing extra money. Check the payments and job costs in Income. These cash figures are estimates.":
        primary.low<protectedNow?savingsRisk(primary):
        downside.low<0?"Keep money available. If things go worse, "+tightest(downside)+" before deposits.":
        primary.gap>0?savingsRisk(primary):
        downside.gap>0?"Check the downside plan. "+savingsRisk(downside):
        provisional?"Check the missing items before you count on these numbers.":
        safeSpend===0?"Keep this money for bills, taxes and savings.":
        "This plan meets our savings and tax goal. Check when bills are due before spending more.");
    return {kind,monthDetail,reserveTest,scenario:preview,title:selectedDraw?"ICCU draw timing":titles[kind],recommendation,provisional,warnings:[...checks],calculations,actions,horizons,history,deadlines,
        targets:{safeSpend,reserve:floor,protectedNow,monthlyBurn,breakEven:goal?.breakEven??null,additionalSales,margin}};
}
function sumDue(rows:{amount:number}[]){return rows.reduce((total,m)=>total+m.amount,0)}
