import {validDay} from "../margins/model.ts";
import {assumptions, day, money, month, plan, sum, type Book, type Forecast, type Mode, type Move, type Scenario, type Snapshot} from "./model.ts";
import {incomeFor} from "./income.ts";
import {revenueGoal} from "./insights.ts";
import {protectedMove} from "./matching.ts";

// Decision inputs and monetary outputs are integer cents. Only burden and margin
// are percentage points. No remote calls, private notes or changes to the plan.
export type Decision={
    kind:"priorities"|"hire"|"delay"|"marketing"|"overhead"|"spend"|"distribute"|"reserve"|"vendors"|"revenue"|"profit";
    amount?:number; days?:number; start?:string; burden?:number; nextOnly?:boolean;
};
export type Horizon={
    mode:Mode; label:string; through:string; low:number; lowDate:string; close:number;
    gap:number; baselineLow:number; net:number; incoming:number; outgoing:number;
};
export type Advice={
    kind:Decision["kind"]; title:string; recommendation:string; provisional:boolean;
    warnings:string[]; calculations:string[]; actions:string[];
    horizons:Horizon[]; history:{month:string;overhead:number}[];
    deadlines:{date:string;label:string;amount:number;kind:string}[];
    targets:{safeSpend:number|null;reserve:number;monthlyBurn:number;breakEven:number|null;additionalSales:number|null;margin:number|null};
};
const titles:Record<Decision["kind"],string>={
    priorities:"What to address first",hire:"Hiring cost and runway",delay:"Slower customer payments",
    marketing:"Monthly advertising budget",overhead:"Additional monthly overhead",spend:"One-time purchase",
    distribute:"Owner distribution",reserve:"Operating reserve",vendors:"Upcoming vendor payments",
    revenue:"Sales needed to cover overhead",profit:"Profit and sales targets"
};
const clientReceipt=(m:Move)=>m.amount>0&&["Client payment","Lender draw","Invoice"].includes(m.kind);
const ad=(m:Move)=>!m.job&&m.kind==="Advertising"&&m.amount<0;
const modes:Mode[]=["Expected","Conservative","Optimistic"];
const targetPct=18;
const fmt=(n:number)=>money(n);

export function analyzeDecision(d:Snapshot,book:Book,scenario:Scenario|undefined,input:Decision):Advice{
    const parameters=assumptions(d,book.rules,book.budget,book.decisions);
    const expected=plan(d,book,"Expected",scenario);
    const kind=input.kind,start=input.start??d.today;
    const checks=new Set<string>(),calculations:string[]=[],actions:string[]=[];
    const warn=(s:string)=>checks.add(s);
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
    else if(kind==="reserve"&&duration&&input.amount!==undefined)problem="Choose either reserve days or a dollar floor.";
    else if(kind==="reserve"&&duration&&!parameters.burn)problem="Confirm monthly overhead to calculate days of reserves.";
    const receipts=expected.events.filter(m=>clientReceipt(m)&&m.date>=start);
    const dated=input.nextOnly?receipts.filter(m=>m.date===receipts[0]?.date):receipts;
    const delayed=dated.filter(m=>!amount||m.amount===amount);
    if(!problem&&kind==="delay"&&(!delayed.length||((input.nextOnly||amount)&&delayed.length!==1)))
        problem=!delayed.length?"No matching dated customer receipts. Check the next collection date and amount.":
            input.nextOnly?"Several receipts share the earliest date. Choose a specific payment in the calendar.":
            "Several receipts match that amount. Choose the specific payment in the calendar.";
    if(problem)warn(problem);
    if(!d.connected||!d.fresh)warn("Refresh QuickBooks before relying on these amounts.");
    if(!d.balanceSync)warn("Verify the opening bank balances against the balance sheet.");
    if(!parameters.burn)warn("Confirm the monthly overhead budget.");
    if(!parameters.reserve)warn("Confirm the operating reserve.");
    if(!book.budget||book.rules.burn!==null){
        const covered=(label:string)=>d.overhead?.some(x=>x.kind===label&&x.amount>0)||
            d.moves.some(x=>!x.job&&x.kind===label&&x.amount<0&&x.repeat&&x.repeat!=="Once");
        if(!covered("Owner pay"))warn("Verify both owners’ payroll before committing funds.");
        if(!covered("Payroll tax"))warn("Confirm payroll taxes and their due dates before committing funds.");
    }
    if(book.budget&&(book.budget.annual<=0||!book.budget.monthly.some(m=>m.kind==="Payroll tax"&&m.amount>0)))
        warn("Review zero owner compensation or payroll taxes in the operating plan.");
    if(d.overdue>0)warn(fmt(d.overdue)+" is past due. Verify collection dates.");
    if(d.undeposited>0)calculations.push(fmt(d.undeposited)+" in transit is outside opening bank cash.");
    for(const w of d.warnings)warn(w);
    for(const i of expected.issues)warn(i.title+". "+i.detail);
    if(scenario)warn("This uses a what-if plan. Review its changes against the operating plan.");
    const reserve=!problem&&kind==="reserve"?
        duration?Math.ceil(parameters.burn*12*duration/365):input.amount??parameters.reserve:parameters.reserve;
    const floor=reserve+d.tax;
    if(reserve<parameters.reserve)warn("A lower reserve reduces protection. Check the existing reserve policy.");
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
    }else calculations.push("Two consecutive completed months are needed for an overhead trend.");
    const deadlines=d.moves.filter(m=>m.date&&!m.needsDate&&!m.estimated&&!m.simulation&&m.date<=day(today,89)&&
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
    const windows=[["30 days",day(today,29)],["90 days",day(today,89)],["365 days",day(today,364)],["24 months",expected.end]] as const;
    for(const mode of modes){
        const f:Forecast=mode==="Expected"?expected:plan(d,book,mode,scenario);
        for(const error of f.errors)warn(error);
        const adjustments=new Map<string,{incoming:number;outgoing:number}>();
        function change(date:string,incoming:number,outgoing:number){
            const delta=adjustments.get(date)??{incoming:0,outgoing:0};
            delta.incoming+=incoming;delta.outgoing+=outgoing;
            adjustments.set(date,delta);
            if(mode==="Expected"&&date<=firstYear)yearChange+=outgoing;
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
                        if(mode==="Expected"&&i<12)baseAds-=sum(ads);
                        for(const e of ads)if(!protectedMove(e))change(e.date,0,e.amount);
                        if(fixed>amount)warn("Existing advertising commitments exceed the target and remain scheduled.");
                        change(date,0,Math.max(0,amount-fixed));
                    }
                }
            }else if(kind==="spend"||kind==="distribute") change(start,0,amount);
            else if(kind==="delay"){
                for(const e of f.events)if(ids.has(e.id)){
                    change(e.date,-e.amount,0);
                    const arrival=day(e.date,duration);
                    if(arrival<=f.end)change(arrival,e.amount,0);
                    else if(mode==="Expected")beyond+=e.amount;
                }
            }
        }
        // Use the planner's existing timing, including scenario edits and
        // earlier/later receipts. Pay out before same-day deposits clear.
        let cash=d.bank,low=cash,lowDate=today,baselineLow=cash,incoming=0,outgoing=0;
        for(const row of f.days){
            const delta=adjustments.get(row.date);
            const paid=row.outgoing+(delta?.outgoing??0),received=row.incoming+(delta?.incoming??0);
            const trough=cash-paid;
            if(trough<floor&&!breaches.has(mode))breaches.set(mode,row.date);
            if(trough<low){low=trough;lowDate=row.date}
            baselineLow=Math.min(baselineLow,row.low);
            cash=trough+received;
            incoming+=received;
            outgoing+=paid;
            for(const [label,through] of windows)if(row.date===through)
                horizons.push({mode,label,through,low,lowDate,baselineLow,net:incoming-outgoing,close:cash,gap:Math.max(0,floor-low),incoming,outgoing});
        }
    }

    const projected=incomeFor(expected,scenario,today,firstYear,"Expected",book.rules);
    for(const issue of projected.issues)warn(issue);
    const overheadDelta=kind==="hire"||kind==="marketing"||kind==="overhead"?yearChange:0;
    const expenses=Math.max(0,projected.expenses+overheadDelta);
    const net=projected.net-overheadDelta;
    const margin=parameters.gross>0&&parameters.gross<=100?parameters.gross:null;
    const goal=margin?revenueGoal(expenses,margin,targetPct,projected.revenue,net):null;
    const annualTarget=!problem&&amount>0&&(kind==="profit"||kind==="revenue");
    const additionalSales=annualTarget?
        kind==="revenue"?Math.max(0,amount-projected.revenue):
        margin?Math.ceil(Math.max(0,amount-net)*100/margin):null:goal?.additional??null;
    const annualAds=book.budget?.monthly.find(r=>r.kind==="Advertising")?.amount??d.overhead?.find(r=>r.kind==="Advertising")?.amount??Math.round(baseAds/12);
    const monthlyBurn=Math.max(0,parameters.burn+(problem?0:kind==="hire"?Math.round(annual/12):kind==="overhead"?amount:kind==="marketing"?amount-annualAds:0));
    const full=horizons.find(h=>h.mode==="Expected"&&h.label==="24 months")!;
    const stress=horizons.find(h=>h.mode==="Conservative"&&h.label==="24 months")!;
    const near=horizons.find(h=>h.mode==="Expected"&&h.label==="90 days")!;
    if(!problem){
        if(kind==="hire"){
            calculations.push(fmt(amount)+" annual base plus "+burden+"% employer costs gives "+fmt(annual)+" a year. Reserve about "+fmt(Math.round(annual/12))+" monthly from "+start+".");
            if(input.burden===undefined)warn("Only base pay is included. Confirm payroll taxes, benefits and other employer costs.");
            if(margin)calculations.push("Covering this hire requires about "+fmt(Math.ceil(annual*100/margin))+" in extra annual sales at "+margin+"% contribution.");
            actions.push("Verify payroll dates, benefits and new signed work before making an offer.");
        }else if(kind==="marketing"){
            calculations.push("Replace planned company advertising with "+fmt(amount)+" every month from "+start+". Existing commitments stay. No new leads or sales are assumed.");
            if(book.rules.burn!==null||!book.budget&&!d.overhead?.length)warn("Advertising may be inside pooled overhead. Confirm its existing allocation.");
            if(margin&&amount>annualAds)calculations.push("The increase needs "+fmt(Math.ceil((amount-annualAds)*100/margin))+" in additional monthly sales at "+margin+"% contribution.");
            actions.push("Review signed gross profit attributable to the campaign before increasing spend.");
        }else if(kind==="overhead")calculations.push("Add "+fmt(amount)+" monthly from "+start+". No existing bill is removed.");
        else if(kind==="delay"){
            calculations.push((delayed.length===1?"Delay the "+fmt(delayed[0].amount)+" receipt from "+delayed[0].date+" to "+day(delayed[0].date,duration):
                "Move "+delayed.length+" scheduled receipts totaling "+fmt(sum(delayed))+" back "+duration+" days")+". Other inflows and all payments keep their dates.");
            if(beyond)calculations.push(fmt(beyond)+" of delayed collections falls beyond this forecast.");
            actions.push("Confirm the work and inspection milestones that release the next payments.");
        }else if(kind==="reserve"){
            calculations.push((duration?duration+" days of monthly burn annualized over 365 days. ":"")+"Operating reserve "+fmt(reserve)+" plus tax reserve "+fmt(d.tax)+" equals "+fmt(floor)+". No cash movement was added.");
        }else if((kind==="spend"||kind==="distribute")&&amount){
            calculations.push("One "+(kind==="spend"?"purchase":"owner distribution")+" of "+fmt(amount)+" on "+start+". This affects cash only. No tax or expense classification is assumed.");
        }
    }
    const recent=history.slice(-3);
    const average=recent.length?Math.round(recent.reduce((n,x)=>n+x.overhead,0)/recent.length):0;
    const reserveBasis=Math.max(average,monthlyBurn,0);
    const suggested=Math.ceil(reserveBasis*12*90/365);
    if(reserveBasis>0&&(kind==="reserve"||kind==="priorities"||kind==="distribute")){
        calculations.push("Planning assumption for a 90-day buffer is "+fmt(suggested)+" before tax, using "+
            (recent.length?"the higher of "+fmt(monthlyBurn)+" monthly operating costs and "+fmt(average)+" average posted overhead for "+recent.length+" completed months.":fmt(monthlyBurn)+" monthly operating costs. No completed months were available.")+
            " Tax funds of "+fmt(d.tax)+" stay separate.");
        if(suggested>reserve)actions.push("Test adding "+fmt(suggested-reserve)+" to the operating reserve before taking additional draws.");
    }
    calculations.push("Starting bank cash "+fmt(d.bank)+". The protected floor is "+fmt(floor)+", including tax. Payments clear before same-day receipts.");
    if(d.held)calculations.push(fmt(d.held)+" in customer funds is held back from spending capacity. Bank balances include these funds.");
    calculations.push("Expected 90-day low "+fmt(near.low)+" on "+near.lowDate+". The 24-month conservative low is "+fmt(stress.low)+" on "+stress.lowDate+".");
    if(due.length||kind==="vendors")calculations.push(fmt(dueAmount)+" of dated bills and orders fall due through "+day(today,6)+", including past due balances. Open bills total "+fmt(d.ap)+".");
    if(kind==="revenue"||kind==="profit"||kind==="priorities"){
        calculations.push("Over the next 12 months, modeled revenue is "+fmt(projected.revenue)+", operating expenses "+fmt(expenses)+" and net income "+fmt(net)+".");
        if(margin&&goal){
            calculations.push("Break-even sales are "+fmt(expenses)+" divided by "+margin+"% contribution. This assumes fixed overhead.");
            const objective=annualTarget?fmt(amount)+" annual "+(kind==="profit"?"net income":"revenue"):targetPct+"% net margin";
            calculations.push(additionalSales===null?"The contribution rate cannot close the gap to "+objective+".":fmt(additionalSales)+" additional sales to reach "+objective+". Signed work and cash collections can fall in different periods.");
        }else warn("Confirm a positive gross contribution margin before setting a sales target.");
    }
    if(due.length)actions.push("Verify "+due.length+" payments totaling "+fmt(dueAmount)+" through "+day(today,6)+" against due dates and amounts already paid.");
    if(kind==="vendors"){
        const oldest=deadlines.find(r=>r.amount<0);
        if(oldest)actions.push("Check "+oldest.label+" ("+fmt(-oldest.amount)+") "+(oldest.date<today?"now. The recorded date was ":"before ")+oldest.date+". Confirm payment terms and any partial payments.");
        const undated=d.moves.filter(m=>m.source==="QuickBooks"&&m.amount<0&&(!m.date||m.needsDate));
        if(undated.length)warn("Verify missing payment dates on "+fmt(-sum(undated))+" of open vendor obligations.");
        if(!oldest)actions.push("No verified bill or order date is available in the next 90 days. Reconcile the vendor list with open bills before scheduling payments.");
    }
    if(kind==="profit"||kind==="priorities"){
        const signed=expected.jobs.filter(j=>j.signed&&expected.selected.has(j.id));
        const exposure=signed.map(j=>({name:j.name,difference:j.budget?j.actual+j.committed-j.budget:0}))
            .sort((a,b)=>b.difference-a.difference).find(x=>x.difference>0);
        if(exposure)actions.push("Review "+exposure.name+" first. Posted and committed costs exceed budget by "+fmt(exposure.difference)+". Check scope changes and vendor allocations.");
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
        if(kind==="profit"&&additionalSales&&net<0)actions.push("Check the "+fmt(-net)+" projected operating loss against unpriced work and cash-only payments before setting a sales target.");
    }
    if(d.overdue)actions.push("Follow up on "+fmt(d.overdue)+" of overdue invoices. Confirm when funds will clear.");
    if(expected.pending.length)actions.push("Resolve "+expected.pending.length+" undated or potentially duplicated entries before relying on future receipts.");
    const breach=[breaches.get("Expected"),breaches.get("Conservative")].filter(Boolean).sort()[0];
    if(breach)actions.unshift("Confirm collections or defer optional spending "+(breach===today?"today":"before "+breach)+". That is the first reserve gap across the expected and conservative cases.");
    if(!actions.length)actions.push("Recheck the next payroll, project commitments and customer collections against the bank.");
    const firstMonth=horizons.find(h=>h.mode==="Expected"&&h.label==="30 days")!;
    const baseDue=expected.days.slice(0,30).reduce((n,row)=>n+row.outgoing,0);
    const extraDue=Math.max(0,firstMonth.outgoing-baseDue);
    const nowAvailable=expected.free+expected.floor-floor-extraDue;
    if(extraDue>0&&nowAvailable<0)warn("This would use cash reserved for taxes, project advances or upcoming payments.");
    const provisional=checks.size>0;
    const immediate=Math.min(nowAvailable,full.low-floor,stress.low-floor);
    const safeSpend=provisional?null:Math.max(0,immediate);
    if((kind==="spend"||kind==="distribute")&&safeSpend!==null)
        calculations.push("Spending capacity is limited by immediately available cash after holds and the lower of the expected and conservative 24-month lows above reserves.");
    const recommendation=problem||(
        full.gap>0?"Close a projected "+fmt(full.gap)+" reserve shortfall before taking on more spending.":
        stress.gap>0?"Keep funds available. The conservative forecast falls "+fmt(stress.gap)+" below the reserve.":
        provisional?"Verify the open items before committing funds. The calculated balances are provisional.":
        safeSpend===0?"Keep cash available for existing obligations and reserves.":
        "The modeled plan stays above the reserve. Recheck the dated obligations before committing funds.");
    return {kind,title:titles[kind],recommendation,provisional,warnings:[...checks],calculations,actions,horizons,history,deadlines,
        targets:{safeSpend,reserve:floor,monthlyBurn,breakEven:goal?.breakEven??null,additionalSales,margin}};
}
function sumDue(rows:{amount:number}[]){return rows.reduce((total,m)=>total+m.amount,0)}
