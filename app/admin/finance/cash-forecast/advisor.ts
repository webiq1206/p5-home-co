import {validDay} from "../margins/model.ts";
import {assumptions, between, day, goalOn, money, month, plan, sum, type Book, type Forecast, type Mode, type Move, type Scenario, type Snapshot} from "./model.ts";
import {incomeFor,receiptChecks} from "./income.ts";
import {revenueGoal} from "./insights.ts";
import type {DecisionReport} from "./cfo.ts";
import {receiptDelay,type ReceiptScope} from "./receipt-delay.ts";
import {protectedMove} from "./matching.ts";

// Decision inputs and monetary outputs are integer cents. Only burden and margin
// are percentage points. No remote calls, private notes or changes to the plan.
export const windows=["30 days","90 days","365 days","24 months"] as const;
export type WindowName=typeof windows[number];
export type Decision={
    kind:"priorities"|"hire"|"delay"|"marketing"|"overhead"|"spend"|"distribute"|"reserve"|"vendors"|"revenue"|"profit";
    amount?:number; days?:number; start?:string; burden?:number; nextOnly?:boolean;scope?:ReceiptScope;
};
export type Horizon={
    mode:Mode; label:string; through:string; low:number; lowDate:string; close:number;
    gap:number; gapDate:string; gapGoal:number; headroom:number; firstShort?:string;
    baselineLow:number; baselineClose:number; net:number; incoming:number; outgoing:number;
};
export type Advice={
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
    const outlook=view.mode??"Expected",horizon=view.horizon??"24 months";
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
    else if(timed&&(!validDay(start)||start<today||start>expected.end))problem="Choose a start date inside the 24-month forecast.";
    else if(required&&(input.amount===undefined||(!amount&&kind!=="marketing")))
        problem=kind==="hire"?"Enter an annual base salary.":"Enter the proposed amount.";
    else if(kind==="hire"&&(!Number.isFinite(burden)||burden<0||burden>100))problem="Specify an employer cost percentage from 0 to 100.";
    else if((kind==="delay"||kind==="reserve"&&input.days!==undefined)&&(!Number.isInteger(duration)||duration<=0||duration>730))
        problem="Specify a whole number of days from 1 to 730.";
    else if(kind==="reserve"&&duration&&input.amount!==undefined)problem="Choose how many days to cover or how much to save.";
    else if(kind==="reserve"&&duration&&!parameters.burn)problem="Enter our monthly costs to see how many days our savings would cover.";
    const label=input.scope==="iccu"?"ICCU":input.scope==="lender"?"lender":"customer";
    const delay=kind==="delay"&&!problem?receiptDelay(expected,input.scope??"all",duration,scenario?.name,book.funds):null;
    const receipts=delay?.moves.filter(m=>m.date>=start)??[];
    for(const w of delay?.warnings??[])warn(w);
    const dated=input.nextOnly?receipts.filter(m=>m.date===receipts[0]?.date):receipts;
    const delayed=dated.filter(m=>!amount||m.amount===amount);
    if(!problem&&kind==="delay"&&(!delayed.length||((input.nextOnly||amount)&&delayed.length!==1)))
        problem=!delayed.length?"No matching dated "+label+" receipts. Check the payment dates, source and amounts. No dates were moved.":
            input.nextOnly?"Several customer payments share the earliest date. Choose a specific payment in the calendar.":
            "Several payments match that amount. Choose the specific payment in the calendar.";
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
    const protectedNow=d.tax+Math.max(book.rules.minimum??0,d.reserveBuild?.protected??0);
    const floor=Math.max(reserve+d.tax,protectedNow);
    if(reserve<parameters.reserve)warn("Saving less leaves us less room for surprises. Check our savings goal.");
    const annual=!problem&&kind==="hire"?Math.round(amount*(1+burden/100)):0;
    const annualShare=(n:number)=>Math.round(n*annual/12);
    const ids=new Set(delayed.map(m=>m.id));
    const history=(d.actualMonths??[]).filter(m=>m.month<today.slice(0,7)).map(m=>({
        month:m.month,overhead:m.lines.reduce((n,l)=>n+l.amount,0)
    })).sort((a,b)=>a.month.localeCompare(b.month)).slice(-12);
    const prior=history.at(-2),latest=history.at(-1);
    if(prior&&latest&&month(prior.month+"-01",1).startsWith(latest.month)){
        const difference=latest.overhead-prior.overhead;
        calculations.push("Posted operating expenses were "+fmt(latest.overhead)+" in "+latest.month+
            (difference?" ("+fmt(Math.abs(difference))+(difference>0?" higher":" lower")+" than "+prior.month+").":" (unchanged from "+prior.month+")."));
    }else calculations.push("We need two full months in a row to compare regular costs.");
    const periods={"30 days":day(today,29),"90 days":day(today,89),"365 days":day(today,364),"24 months":expected.end};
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
    // The shared report already checks taxes, restricted cash, principal and
    // an ICCU delay. New spending may lower that limit but never raise it.
    let ceiling=report?.safe??Infinity;
    const exactIccu=kind==="delay"&&input.scope==="iccu"&&duration===30&&!amount&&!input.nextOnly&&start===today&&!problem;
    let selected=expected;
    for(const mode of modes){
        const f:Forecast=mode==="Expected"?expected:plan(d,book,mode,scenario);
        if(mode===outlook)selected=f;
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
                        const ads=f.events.filter(m=>ad(m)&&m.date>=date&&m.date<next);
                        const fixed=-sum(ads.filter(protectedMove));
                        if(mode===outlook&&i<12)baseAds-=sum(ads);
                        for(const e of ads)if(!protectedMove(e))change(e.date,0,e.amount);
                        if(fixed>amount)warn("Existing advertising commitments exceed the target and remain scheduled.");
                        change(date,0,Math.max(0,amount-fixed));
                    }
                }
            }else if(kind==="spend"||kind==="distribute") change(start,0,amount);
            else if(kind==="delay"){
                for(const e of f.events)if(ids.has(e.id)){
                    change(e.date,-e.amount,0);
                    const arrival=delay!.arrival(e);
                    if(arrival<=f.end)change(arrival,e.amount,0);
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
        for(const row of f.days){
            const delta=adjustments.get(row.date);
            const paid=row.outgoing+(delta?.outgoing??0),received=row.incoming+(delta?.incoming??0);
            const trough=cash-paid;
            if(report&&mode===outlook&&kind!=="delay"){
                const i=between(today,row.date);
                const onTime=report.expected.daily[i],late=report.late.daily[i];
                if(onTime&&late){
                    const difference=trough-row.low;
                    ceiling=Math.min(ceiling,onTime.ownRoom+difference,late.ownRoom+difference);
                }
            }
            const target=Math.max(protectedNow,d.tax+(book.rules.minimum??0),goalOn(d.reserveBuild&&book.rules.savingsBy?{...d,reserveBuild:{...d.reserveBuild,finish:book.rules.savingsBy}}:d,reserve,row.date))-(row.taxUsed??0);
            if(trough<target&&!breaches.has(mode))breaches.set(mode,row.date);
            if(trough<0&&!firstShort)firstShort=row.date;
            if(trough-target<headroom){
                headroom=trough-target;
                gapDate=headroom<0?row.date:"";
                gapGoal=headroom<0?target:0;
            }
            if(trough<low){low=trough;lowDate=row.date}
            baselineLow=Math.min(baselineLow,row.low);
            cash=trough+received;
            incoming+=received;
            outgoing+=paid;
            for(const label of windows)if(row.date===periods[label])
                horizons.push({mode,label,through:row.date,low,lowDate,baselineLow,baselineClose:row.cash,net:incoming-outgoing,close:cash,
                    gap:Math.max(0,-headroom),gapDate,gapGoal,headroom,firstShort,incoming,outgoing});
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
    const full=horizons.find(h=>h.mode==="Expected"&&h.label==="24 months")!;
    const stress=horizons.find(h=>h.mode==="Conservative"&&h.label==="24 months")!;
    const primary=horizons.find(h=>h.mode===outlook&&h.label===horizon)!;
    const downside=horizons.find(h=>h.mode==="Conservative"&&h.label===horizon)!;
    if(report&&kind==="delay"&&!exactIccu)
        warn("This timing test compares bank balances. Recheck project holds and taxes in a saved plan before committing funds.");
    if(report&&(exactIccu||["priorities","profit","revenue","vendors"].includes(kind))){
        const daily=(exactIccu?report.late:report.expected).daily.filter(r=>r.date<=throughDate);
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
            calculations.push("Replace planned company advertising with "+fmt(amount)+" every month from "+start+". Existing commitments stay. No new leads or sales are assumed.");
            if(book.rules.burn!==null||!book.budget&&!d.overhead?.length)warn("Check if ads are already part of the monthly budget.");
            if(margin)calculations.push("At "+margin+"% after job costs, "+fmt(amount)+" in ads needs "+fmt(Math.ceil(amount*100/margin))+" of paid sales per month to cover this line alone."+
                (amount>annualAds?" Compared with "+fmt(annualAds)+" monthly, the increase needs "+fmt(Math.ceil((amount-annualAds)*100/margin))+" more in paid monthly sales.":""));
            actions.push("Check the profit on signed jobs that came from these ads before spending more.");
        }else if(kind==="overhead")calculations.push("Add "+fmt(amount)+" monthly from "+start+". No existing bill is removed.");
        else if(kind==="delay"){
            const changed=delayed.filter(m=>delay!.arrival(m)!==m.date);
            const first=changed[0];
            calculations.unshift(changed.length?
                "Test "+duration+" days from the original dates. Move "+changed.length+" "+label+" payment"+(changed.length===1?"":"s")+" totaling "+fmt(sum(changed))+
                ". First change is "+fmt(first.amount)+" from "+first.date+" to "+delay!.arrival(first)+". Keep bills and other receipts on their existing dates.":
                "The selected "+label+" payments already include this delay or a later date. No second delay was added.");
            if(input.scope&&input.scope!=="all")calculations.push("Lender receipts roll forward past weekends and standard bank holidays. Check actual funding dates with the lender.");
            if(!changed.some(m=>m.date<=throughDate)&&changed.length)calculations.push("The first change is outside this period. Select a longer view to see it.");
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
    if(d.reserveBuild){
        calculations.push("Protect "+fmt(d.reserveBuild.protected)+" already saved and "+fmt(d.tax)+" for taxes today. "+
            "The monthly savings goals rise toward "+fmt(floor-d.tax)+" by "+d.reserveBuild.finish+". Only add savings when bills are covered. This does not move money or add an expense.");
    }else calculations.push("We aim to keep "+fmt(floor)+" for savings and taxes.");
    if(expected.customerFunds.opening)calculations.push(fmt(expected.customerFunds.opening)+" of the bank balance is set aside for customers. We leave it out of what we can spend.");
    const tightest=(h:Horizon)=>h.low<0?"we’d be short by "+fmt(-h.low)+" on "+h.lowDate:"we’d have as little as "+fmt(h.low)+" left on "+h.lowDate;
    calculations.push("Through "+throughDate+", "+tightest(primary)+" before deposits. This checks the bank balance. The cash available after customer funds and other commitments can be lower.");
    if(primary.through!==full.through&&stress.low<0&&stress.lowDate>throughDate)
        calculations.push("Looking further out, in the downside case "+tightest(stress)+". Spending is checked over the full 24 months.");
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
        actions.push("Verify "+fmt(next.amount)+" on "+delay!.arrival(next)+" before promising those funds to trades. Request written changes before any earlier bill is due.");
    }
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
        calculations.push("We check what’s free to spend today. Then we check how much stays above each day’s goal over 24 months, even if things go worse. We use the smaller amount.");
    const savingsRisk=(h:Horizon)=>h.low<protectedNow?
        "We could use "+fmt(protectedNow-h.low)+" of the money held for taxes and existing savings on "+h.lowDate+". Put extra spending on hold.":
        "Scheduled bills are covered, but we could be "+fmt(h.gap)+" below the "+fmt(h.gapGoal)+" savings and tax goal on "+h.gapDate+". "+
        (d.reserveBuild?"Save less that month and check again when deposits clear.":"Hold off on extra spending.");
    const recommendation=problem||(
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
    return {kind,title:titles[kind],recommendation,provisional,warnings:[...checks],calculations,actions,horizons,history,deadlines,
        targets:{safeSpend,reserve:floor,protectedNow,monthlyBurn,breakEven:goal?.breakEven??null,additionalSales,margin}};
}
function sumDue(rows:{amount:number}[]){return rows.reduce((total,m)=>total+m.amount,0)}
