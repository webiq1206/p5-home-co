import {createHash} from "node:crypto";
import {allocate} from "../../../lib/finance/project-books.ts";
import type {ProjectView} from "../../../lib/finance/dashboard.ts";
import {cents,type Job} from "./model.ts";
import type {ProgressPlan} from "./progress-plan.ts";

type Books=Pick<NonNullable<ProjectView["books"]>,"project"|"connected"|"stale"|"currentLink"|"quotes"|"estimates"|"budgetId"|"native">;
type Schedule=ProgressPlan["jobs"][number];
type Evidence={
 linked:boolean;
 estimates?:readonly {id:string;number:string|null;amount:string;status:string}[]|null;
 changes:readonly Pick<ProjectView["changeOrders"][number],"qboEstimateId"|"status"|"price"|"cost">[];
};
type Budget=NonNullable<Job["constructionPlan"]>;
export type ConstructionInput=Omit<Budget,"scheduled"|"credit">;
const digest=(...values:unknown[])=>createHash("sha256").update(JSON.stringify(values)).digest("hex");

// P5 internal budget guide, section 7. Only the linked one-line proposal
// has a documented fallback. Never apply a blanket margin to other work.
// Match the original price and item as well as the two project identities.
const reference={
 job:"f341caa95305cdb6ea5d819eed6ad2d78d0ce2bd983789f04eeb5d4f320d6671",
 document:"9c1ec3636982c45e33678320a7c36ac1458edfe5cd6256791a997347204ddc24",
 original:"40ad9a7bc1c7fe5a32340c772ee940dc1756fc4f39f1e4f6045e460b936ccb7b"
};

// Undefined means an unrelated project. Null means review is required.
// A project-wide budget could cover preconstruction too. Never attribute
// the whole thing to a single proposal without a confirmed scope.
export function constructionInput(key:string,books:Books|undefined,evidence:Evidence,match=reference):ConstructionInput|null|undefined{
 if(digest(key)!==match.job)return;
 if(!books?.currentLink||books.stale)return null;
 return matchedInput(key,books,evidence,match);
}

// A running or failed refresh does not replace the last published documents.
// Only the owner's original price-only proposal can keep its planned draws
// during a sync gap. This never certifies the source or changes the register.
export function forecastConstructionInput(key:string,books:Books|undefined,evidence:Evidence,
 saved:{active:boolean;lastComplete:string|null;contract:number},match=reference):ConstructionInput|null|undefined{
 const current=constructionInput(key,books,evidence,match);
 if(current!==null||!books||books.currentLink&&!books.stale)return current;
 if(!saved.active||!saved.lastComplete||!Number.isFinite(Date.parse(saved.lastComplete)))return null;
 // The separate accepted cap must still agree with the registry. The
 // private schedule independently checks this contract before using draws.
 if(!Number.isSafeInteger(saved.contract)||saved.contract<=0)return null;
 const basis=matchedInput(key,books,evidence,match,saved.contract);
 return basis?.source==="guide"?{...basis,provisionalAsOf:saved.lastComplete}:null;
}

function matchedInput(key:string,books:Books,evidence:Evidence,match:typeof reference,savedContract?:number):ConstructionInput|null{
 if(!evidence.linked||!books.connected||!books.project||books.budgetId||books.native||
    books.estimates.length!==1||books.estimates[0].project!==books.project||books.quotes.length!==1)return null;
 const q=books.quotes[0],line=q.lines[0];
 const identity=[key,books.project,q.id,q.doc];
 const pending=evidence.estimates?.filter(e=>e.status==="Pending");
 const accepted=evidence.estimates?.filter(e=>["Accepted","Closed"].includes(e.status));
 if(pending?.length!==1||pending[0].id!==q.id||pending[0].number!==q.doc||cents(pending[0].amount)!==q.total||
   accepted?.length!==1||accepted[0].id!==books.estimates[0].id||
   (savedContract!==undefined&&cents(accepted[0].amount)!==savedContract))return null;
 // The registry imports a pending estimate as a pending change order. Match
 // that record once. An approved, duplicate or conflicting row needs review.
 const changes=evidence.changes.filter(c=>c.qboEstimateId===q.id);
 if(changes.length>1||changes.some(c=>c.status!=="pending"||cents(c.price)!==q.total||
   (c.cost!==0&&cents(c.cost)!==q.budget)))return null;
 if(q.budgetConflict||q.project!==books.project||
   q.lines.length!==1||!line.lineId||!line.item||line.price!==q.total||line.quantity!==1||
   digest(...identity,line.lineId,line.item)!==match.document||!Number.isSafeInteger(q.total)||q.total<=0)return null;
 const original=digest(...identity,q.total,line.lineId,line.item)===match.original;
 if(!original&&q.budget===null)return null;
 // The guide assigns 10% of the client price to P5 labor INSIDE
 // the total. An explicit QuickBooks cost replaces the entire allowance.
 const labor=Math.round(q.total/10),cost=q.budget??Math.round(q.total*0.8);
 if(!Number.isSafeInteger(cost)||cost<=labor||labor<=0)return null;
 return {number:q.doc,price:q.total,cost,labor,linkedPending:changes.length?q.total:0,source:q.budget===null?"guide":"qbo"};
}

const phases=["garage","house"] as const;
const build=(phase:string)=>phase==="garage"||phase==="house";

// Reuse the relative timing and weights of the private allowances. Never
// spread an increase in the client price into the receipt calendar.
export function constructionSchedule(p:Schedule,basis:ConstructionInput,includeAdvance=basis.source==="guide"){
 if(p.mode!=="advance"||!p.guide)return;
 // Keep the original line identifiers, budget and installment indices intact.
 // They match posted costs and commitments to the reweighted payments below.
 // Do not spread a budget that may already include spent construction costs.
 for(const [,,,spent,indices] of p.lines??[]){
   const scopes=new Set(indices.map(i=>p.costs[i][3]));
   if([...scopes].some(build)&&(spent>0||scopes.size>1))return;
 }
 const gross=phases.map(k=>p.draws.reduce((n,d)=>d[4]===k?n+d[3]:n,0));
 const direct=phases.map(k=>p.costs.reduce((n,d)=>d[3]===k?n+d[2]:n,0));
 const scheduled=gross[0]+gross[1];
 const credit=p.draws.reduce((n,d)=>build(d[4])?n+d[3]-d[2]:n,0);
 if(!gross.every(v=>v>0)||!direct.every(v=>v>0)||basis.price<scheduled&&!includeAdvance)return;
 const planned=structuredClone(p);
 let capped:{price:number;garage:number;house:number}|undefined;
 // A newly priced cost column does not change the client's payment terms.
 // The advance is already in cash. Its unused credit is also included
 // in the gross build draws, so add it back before allocating gross.
 if(includeAdvance){
   if(basis.source==="guide"&&basis.price<scheduled)return;
   const labor=p.guide.labor.reduce((n,[k,v])=>build(k)?n+v:n,0);
   const cost=direct[0]+direct[1]+labor;
   if(!labor||cost>p.budget||credit<0||credit>p.held||p.held>p.received)return;
   const price=Math.min(scheduled,basis.price-p.received+credit);
   if(!Number.isSafeInteger(price)||price<=credit)return;
   const draws=planned.draws.filter(d=>build(d[4]));
   const amounts=allocate(draws.map(d=>d[3]),scheduled,price);
   const prices={garage:0,house:0};
   for(const [i,draw] of draws.entries()){
     const priorCredit=draw[3]-draw[2];
     const amount=amounts[i];
     // Do not shift an advance credit to a different draw or manufacture
     // a negative receipt when the payment schedule needs manual review.
     if(priorCredit<0||amount<=priorCredit||amount>draw[3])return;
     draw[3]=amount;
     draw[2]=amount-priorCredit;
     if(draw[4]==="garage")prices.garage+=amount;
     else prices.house+=amount;
   }
   if(basis.source==="guide")return {planned,prices,summary:{...basis,quotePrice:basis.price,received:p.received,
     price,cost,labor,scheduled:price,credit}};
   capped={...prices,price};
 }
 const prices=capped?[capped.garage,capped.house]:allocate(gross,scheduled,basis.price);
 const costs=allocate(direct,direct[0]+direct[1],basis.cost-basis.labor);
 const labor=allocate([1,3],4,basis.labor);
 const guide=planned.guide!;
 guide.labor=guide.labor.filter(([k])=>!build(k));
 for(const [i,k] of phases.entries()){
   const rows=planned.costs.filter(d=>d[3]===k);
   const amounts=allocate(rows.map(d=>d[2]),direct[i],costs[i]);
   if(amounts.some(v=>v<=0)||!prices[i])return;
   rows.forEach((d,n)=>{d[2]=amounts[n]});
   guide.labor.push([k,labor[i]]);
 }
 const priorLabor=p.guide.labor.reduce((n,[k,v])=>build(k)?n+v:n,0);
 const preconstruction=p.budget-direct[0]-direct[1]-priorLabor;
 if(preconstruction<0)return;
 planned.budget=preconstruction+basis.cost;
 const summary=capped?{...basis,quotePrice:basis.price,received:p.received,price:capped.price,scheduled:capped.price,credit}:
   {...basis,scheduled,credit};
 return {planned,prices:{garage:prices[0],house:prices[1]},summary};
}
