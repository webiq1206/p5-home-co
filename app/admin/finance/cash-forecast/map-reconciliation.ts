import {restrictedCash} from "./bank-opening.ts";
import {validDay} from "../margins/model.ts";
import {between,day,isProvisionPayment,money,periodEnd,type Forecast,type Move,type Snapshot} from "./model.ts";
import type {CashPoint,Period,Policy} from "./map-reserves.ts";

type LedgerView={
  days:CashPoint[];months:Period[];halves:Period[];years:Period[];all:Period;near:Period;policy:Policy;
};

// The forecast assigns a unique ID to each occurrence, including installments.
// Compare by that ID, not by amount or object identity. Two equal checks can be real.
function sameItems(left:Move[],right:Move[]){
  if(left===right)return true;
  const remaining=new Map(left.filter(m=>m.amount!==0).map(m=>[m.id,m]));
  for(const m of right){
    if(m.amount===0)continue;
    const original=remaining.get(m.id);
    if(!original||original.date!==m.date||original.amount!==m.amount||original.job!==m.job)return false;
    remaining.delete(m.id);
  }
  return !remaining.size;
}

function samePoint(p:CashPoint,q:CashPoint){
  return p===q||!!q&&p.date===q.date&&p.opening===q.opening&&p.cash===q.cash&&
    p.incoming===q.incoming&&p.outgoing===q.outgoing&&p.low===q.low&&p.outside===q.outside&&
    p.plannedOperating===q.plannedOperating&&p.plannedTax===q.plannedTax&&p.usedPlanTax===q.usedPlanTax&&
    p.budgetOperating===q.budgetOperating&&p.budgetTax===q.budgetTax&&
    p.taxTarget===q.taxTarget&&p.operatingTarget===q.operatingTarget&&p.taxGap===q.taxGap&&p.opGap===q.opGap&&
    p.restricted===q.restricted&&p.short===q.short&&p.tax===q.tax&&p.operating===q.operating&&p.toTax===q.toTax&&
    p.toOperating===q.toOperating&&sameItems(p.items,q.items);
}

// Walk the verified days in order, independently of group() and period().
// A partial first month or year starts on the first visible day.
function checkRows(days:CashPoint[],rows:Period[],label:string,starts:(date:string)=>boolean){
  let index=0;
  for(const row of rows){
    const first=days[index];
    if(!first||row.start!==first.date)return "Check the "+label+" dates near "+(first?.date??row.start)+".";
    let addedOp=0,addedTax=0,usedTax=0;
    let incoming=0,outgoing=0,tax=0,operating=0,low=first,count=0,below=0;
    do{
      const p=days[index++];
      if(!samePoint(p,row.points[count++]))return "Check the "+label+" entries for "+p.date+".";
      incoming+=p.incoming;outgoing+=p.outgoing;
      addedOp+=p.budgetOperating;addedTax+=p.budgetTax;usedTax+=p.usedPlanTax;
      tax+=p.toTax;operating+=p.toOperating;
      if(p.outside<low.outside)low=p;
      if(p.short>0){
        if(!row.below[below]||!samePoint(p,row.below[below])||(!below&&row.first!==p.date))
          return "Check the "+label+" shortfall dates near "+p.date+".";
        below++;
      }
    }while(index<days.length&&!starts(days[index].date));
    if(row.below.length!==below||(!below&&row.first!==undefined))
      return "Check the "+label+" shortfall count from "+first.date+".";
    const last=days[index-1];
    if(row.end!==last.date||row.points.length!==count)return "Check the "+label+" dates starting "+first.date+".";
    if(![incoming,outgoing,tax,operating].every(Number.isSafeInteger)||
       row.opening!==first.opening||row.closing!==last.cash||row.incoming!==incoming||
       row.outgoing!==outgoing||row.net!==incoming-outgoing||row.opening+row.net!==row.closing)
      return "Check the "+label+" totals for "+first.date+" to "+last.date+". They differ from daily cash.";
    if(row.budgetOperating!==addedOp||row.budgetTax!==addedTax||row.usedPlanTax!==usedTax)
      return "Check required reserves for "+first.date+" to "+last.date+".";
    if(row.toTax!==tax||row.toOperating!==operating||!samePoint(low,row.low))
      return "Check the "+label+" transfers and lowest cash after savings for "+first.date+" to "+last.date+".";
  }
  if(index<days.length)return "The "+label+" schedule is missing dates starting "+days[index].date+".";
}

/** Stop at the first ledger error so one bad opening does not create years of alerts. */
export function reconcileMap(d:Snapshot,f:Forecast,view:LedgerView):string[]{
  const {days,policy}=view;
  if(!validDay(d.today)||f.start!==d.today||f.end!==periodEnd(d.today)||
     f.days.length!==between(f.start,f.end)+1||days.length!==f.days.length)
    return ["Check the forecast dates. Include 36 full months plus any partial opening month."];
  if(!Number.isSafeInteger(d.bank)||d.accounts.length&&d.accounts.reduce((sum,a)=>sum+a.balance,0)!==d.bank)
    return ["Verify opening bank cash against the account balances."];

  // Only final dated events affect bank cash. Pending items, posted actuals and
  // receipts shifted beyond the map by a timing assumption stay outside it.
  const remaining=new Map<string,Move>();
  for(const m of f.events){
    if(!m.date||m.date<f.start||m.date>f.end||m.amount===0)continue;
    if(remaining.has(m.id))return ["Check the repeated forecast entry for "+m.label+" on "+m.date+"."];
    remaining.set(m.id,m);
  }
  let cash=d.bank,lowest=cash,lowDate=f.start;
  let tax=Math.max(0,d.taxBasis?.book??0),operating=Math.max(0,d.savings-tax),released=0;
  let planTax=tax,planOp=operating;
  for(let i=0;i<days.length;i++){
    const date=day(f.start,i),bank=f.days[i],p=days[i];
    if(bank?.date!==date||p?.date!==date)return ["Check for a missing or repeated day at "+date+"."];
    if(bank.opening!==cash||p.opening!==cash)
      return ["Check opening cash on "+date+". It should be "+money(cash)+"."];
    let incoming=0,outgoing=0,taxPaid=0;
    for(const m of bank.items){
      if(m.amount===0)continue;
      const expected=remaining.get(m.id);
      if(!expected)return ["Check "+m.label+" on "+date+". It appears twice or has no scheduled entry."];
      if(m.date!==date||expected.date!==date||expected.amount!==m.amount||expected.job!==m.job||
         !Number.isSafeInteger(m.amount))
        return ["Check the date, amount and job for "+m.label+" on "+date+" against the forecast."];
      remaining.delete(m.id);
      if(m.amount>0)incoming+=m.amount;
      else outgoing-=m.amount;
      if(isProvisionPayment(m))taxPaid-=m.amount;
    }
    const low=cash-outgoing;
    cash=low+incoming;
    if(low<lowest){lowest=low;lowDate=date}
    if(!sameItems(bank.items,p.items))return ["Check the map entries on "+date+" against the scheduled payments and receipts."];
    if(![incoming,outgoing,low,cash].every(Number.isSafeInteger))
      return ["Check the amounts on "+date+". The bank totals cannot be verified to the cent."];
    if(bank.incoming!==incoming||bank.outgoing!==outgoing||bank.cash!==cash||
       p.incoming!==incoming||p.outgoing!==outgoing||p.cash!==cash)
      return ["Check receipts and payments on "+date+". Bank cash should close at "+money(cash)+"."];
    if(bank.low!==low||p.low!==low)
      return ["Check the bank low on "+date+". Cash before deposits should be "+money(low)+"."];

    // A linked payment already left the bank. Release only the funded part of
    // its hold. New transfers reduce outside cash without changing bank cash.
    const used=bank.taxUsed??0,release=used-released;
    released=used;
    tax=Math.max(0,tax-release)+p.toTax;
    operating+=p.toOperating;
    const usedPlanTax=Math.min(planTax,release);
    planTax+=p.budgetTax-usedPlanTax;
    planOp+=p.budgetOperating;
    if(![planOp,planTax,p.budgetOperating,p.budgetTax,p.operatingTarget,p.taxTarget].every(Number.isSafeInteger)||
      p.operatingTarget<0||p.taxTarget<0||p.usedPlanTax!==usedPlanTax||
      (bank.operatingGoal!==undefined&&p.operatingTarget!==bank.operatingGoal)||
      planOp!==p.plannedOperating||planTax!==p.plannedTax||
      planOp!==Math.max(operating,p.operatingTarget)||planTax!==Math.max(tax,p.taxTarget)||
      planOp-operating!==p.opGap||planTax-tax!==p.taxGap)
        return ["Check required reserve balances and tax releases on "+date+"."];
    const restricted=restrictedCash(d,date),outside=low-planTax-planOp-restricted;
    if(p.restricted!==restricted)return ["Check unavailable funds on "+date+"."];
    if(![release,p.toTax,p.toOperating,tax,operating,outside].every(Number.isSafeInteger)||
       used!==(p.taxUsed??0)||release<0||release>taxPaid||used>d.tax||
       p.toTax<0||p.toOperating<0||p.tax!==tax||p.operating!==operating||
       p.outside!==outside||p.short!==Math.max(0,policy.minimum-outside))
      return ["Check tax releases and reserve transfers on "+date+". Verify the lowest cash after savings."];
  }
  const missing=remaining.values().next().value;
  if(missing)return ["Check "+missing.label+" on "+missing.date+". The scheduled amount is missing from daily cash."];
  if(f.cash!==cash||f.low!==lowest||f.lowDate!==lowDate)
    return ["Verify the forecast closing balance and low against daily bank cash."];

  return [
    checkRows(days,[view.all],"full forecast",()=>false),
    checkRows(days.slice(0,90),[view.near],"90-day",()=>false),
    checkRows(days,view.months,"monthly",date=>date.endsWith("-01")),
    checkRows(days,view.halves,"1st and 15th",date=>date.endsWith("-01")||date.endsWith("-15")),
    checkRows(days,view.years,"annual",date=>date.endsWith("-01-01"))
  ].filter((issue):issue is string=>!!issue);
}
