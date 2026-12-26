import {day,sum,type Forecast,type Snapshot,type Move} from "./model.ts";
import type {DecisionReport} from "./cfo.ts";
import {costName} from "./cost-rules.ts";

export const titles={
 jobs:"Project costs",owners:"Owner pay",staff:"Employee pay",paytax:"Payroll taxes & benefits",
 ads:"Marketing",vehicles:"Fuel & vehicle costs",loans:"Loan & vehicle payments",
 insurance:"Insurance",accounting:"Bookkeeping & accounting",tools:"Subscriptions",
 office:"Office & licenses",cards:"Credit card payments",taxes:"Tax payments",
 cushion:"Unexpected costs allowance",other:"Other payments",sent:"Already sent, waiting to clear",
 review:"Pay to verify before sending"
};
export type Bucket=keyof typeof titles;
const company:Record<string,Bucket>={
 "Owner pay":"owners",Payroll:"staff","Payroll tax":"paytax",Benefits:"paytax",
 Advertising:"ads",Content:"ads",Vehicle:"vehicles","Debt service":"loans",Insurance:"insurance",
 Accounting:"accounting",Subscription:"tools",Facilities:"office",Licenses:"office",
 "Card payment":"cards",Tax:"taxes",Contingency:"cushion"
};
export function bucket(m:Move):Bucket{
 if(m.source==="Issued payment"||m.issuedOn||m.source==="Owner draw")return "sent";
 if(m.source==="Pay review")return "review";
 if(m.job||m.source==="Scenario job")return "jobs";
 return Object.hasOwn(company,m.kind)?company[m.kind]:"other";
}

// Only use movements actually applied to bank cash. A signed price, a budget,
// a job's share of owner labor and earmarked cash are never extra cash flows.
export function monthlyMoney(d:Snapshot,f:Forecast,r:DecisionReport){
 const jobs=new Map(f.jobs.map(j=>[j.id,j.name]));
 let index=0,opening=d.bank,tax=d.tax,released=0;
 let target=d.reserveBuild?.protected??Math.max(0,f.protectedToday-d.tax);
 return r.expected.monthly.map(m=>{
   const rows:Move[]=[];
   const start=f.days[index]?.date;
   let low=opening,lowDate=start,valid=!!start&&start.slice(0,7)===m.date.slice(0,7);
   let running=opening;
   while(index<f.days.length&&f.days[index].date<=m.date){
     const pt=f.days[index++];
     if(pt.low<low){low=pt.low;lowDate=pt.date}
     valid=valid&&pt.opening===running&&pt.cash===running+sum(pt.items)&&
       pt.incoming===sum(pt.items.filter(e=>e.amount>0))&&pt.outgoing===-sum(pt.items.filter(e=>e.amount<0));
     running=pt.cash;
     for(const item of pt.items)if(item.amount)rows.push(item);
   }
   const receipts=rows.filter(e=>e.amount>0);
   const groups=new Map<Bucket,Move[]>();
   for(const e of rows){
     if(e.amount>=0)continue;
     const key=bucket(e);
     const list=groups.get(key)??[];
     list.push(e);
     groups.set(key,list);
   }
   const payments=(Object.keys(titles) as Bucket[]).flatMap(key=>{
     const items=groups.get(key)??[];
     if(!items.length&&!(["jobs","owners","ads","paytax"] as Bucket[]).includes(key))return [];
     return [{key,name:titles[key],items,total:Math.abs(sum(items))}];
   });
   function split(list:Move[]){
     const parts=new Map<string,{key:string;name:string;items:Move[];amount:number}>();
     for(const e of list){
       const trial=e.source==="Scenario job";
       const key=e.job?"job:"+e.job:trial?"trial:"+e.id.slice(0,e.id.lastIndexOf(":"+e.kind+":")):"kind:"+e.kind;
       const name=e.job?jobs.get(e.job)??"Check job "+e.job:trial?e.label+" · What if":
         e.kind==="Financing"?"Borrowed money":costName(e.kind);
       const group=parts.get(key)??{key,name,items:[],amount:0};
       group.items.push(e);
       group.amount+=Math.abs(e.amount);
       parts.set(key,group);
     }
     return [...parts.values()].sort((a,b)=>b.amount-a.amount);
   }
   const out=payments.reduce((a,g)=>a+g.total,0),incoming=sum(receipts);
   const paid=f.days[index-1]?.taxUsed??0,used=paid-released;
   const taxAdded=m.tax-tax+used,goalChange=m.goal-target;
   const covered=Math.min(m.goal,Math.max(0,m.left));
   const balanced=valid&&incoming===m.inflow&&out===m.outflow&&opening+incoming-out===m.bank&&running===m.bank&&
     m.left===m.bank-m.tax-m.debt-m.jobMoney&&m.bankLow===low&&taxAdded>=0&&used>=0&&f.days[index-1]?.date===m.date;
   const line={...m,key:m.date.slice(0,7),opening,start,partial:!start?.endsWith("-01")||!day(m.date,1).endsWith("-01"),
     receipts,received:split(receipts),payments:payments.map(g=>({...g,parts:split(g.items)})),
     change:incoming-out,lowDate,balanced,taxAdded,used,taxOpening:tax,goalOpening:target,goalChange,
     covered,unfunded:m.goal-covered,missing:Math.max(0,-m.left),extra:Math.max(0,m.left-m.goal)};
   opening=m.bank;tax=m.tax;released=paid;target=m.goal;
   return line;
 });
}
export type MonthlyRow=ReturnType<typeof monthlyMoney>[number];
