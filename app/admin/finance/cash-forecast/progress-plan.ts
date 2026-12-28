import {createDecipheriv,createHash,hkdfSync} from "node:crypto";
import {gunzipSync} from "node:zlib";
import {z} from "zod";
import {constructionSchedule,type ConstructionInput} from "./construction-budget.ts";
import {currentInstallments} from "./progress-costs.ts";
import {sealed} from "./progress-sealed.ts";
import {isHoldback,linkStages,type ClosedStageInvoice} from "./draw-ledger.ts";
import {day,money,type Job,type Snapshot} from "./model.ts";

const cents=z.number().int().nonnegative().safe();
const date=z.iso.date();
const phase=z.enum(["base","lender","invoice","garage","house","change","planning"]);
const row=z.strictObject({
  issued:z.tuple([date,z.string().min(1),cents.positive()]).optional(),
  lines:z.array(z.tuple([z.string(),cents,cents,cents,z.array(cents).min(1),z.string(),z.string()])).optional(),
  guide:z.strictObject({
    terms:z.string(),notes:z.array(z.string()),agreement:z.string().regex(/^[a-zA-Z0-9_-]*$/),
    labor:z.array(z.tuple([phase,cents])),
    statements:z.array(z.tuple([date,cents,cents,cents]))
  }).optional(),
  key:z.string().min(1),mode:z.enum(["fixed","bank","advance","invoice"]),invoice:z.string(),
  contract:cents.positive(),received:cents,budget:cents,spent:cents,held:cents,
  draws:z.array(z.tuple([date,z.string(),cents.positive(),cents.positive(),phase,z.string(),z.string()])).min(1),
  costs:z.array(z.tuple([date,z.string(),cents.positive(),phase,z.string()])),
  holds:z.array(z.tuple([date,z.number().int(),z.string()]))
});
const schedule=z.strictObject({asOf:date,jobs:z.array(row).min(1)});
export type ProgressPlan=z.infer<typeof schedule>;
type ScheduleRow=z.infer<typeof row>;

// The deployment bundle has no plaintext business data. Use the private
// starting file's random material only on the server, never in a client prop.
export function openSchedule(material:string,bytes=sealed):ProgressPlan{
  const encrypted=Buffer.from(bytes,"base64");
  const key=hkdfSync("sha256",Buffer.from(material,"hex"),encrypted.subarray(0,32),"P5 project cash schedule v1",32);
  const decode=createDecipheriv("aes-256-gcm",Buffer.from(key),encrypted.subarray(32,44));
  decode.setAuthTag(encrypted.subarray(-16));
  const body=Buffer.concat([decode.update(encrypted.subarray(44,-16)),decode.final()]);
  const data=schedule.parse(JSON.parse(gunzipSync(body,{maxOutputLength:500000}).toString("utf8")));
  if(new Set(data.jobs.map(j=>j.key)).size!==data.jobs.length)throw Error("Repeated project");
  for(const j of data.jobs){
    const indices=(j.lines??[]).flatMap(l=>l[4]);
    if(indices.some(i=>i>=j.costs.length)||indices.length!==new Set(indices).size)
      throw Error("Check cost lines against the payment plan");
    const gross=j.draws.reduce((n,d)=>n+(d[4]==="change"?0:d[3]),0);
    const costs=j.costs.reduce((n,c)=>n+c[2],0);
    const credit=j.draws.reduce((n,d)=>n+d[3]-d[2],0);
    if(j.mode==="advance"&&j.guide){
      const statements=j.guide.statements;
      const expenses=statements.reduce((n,t)=>n+t[1],0);
      const applied=statements.reduce((n,t)=>n+t[1]+t[2]+t[3],0);
      if(expenses!==j.costs.filter(t=>t[3]==="planning").reduce((n,t)=>n+t[2],0)||
        applied+credit!==j.held||j.held>j.received||
        j.spent+costs+j.guide.labor.reduce((n,t)=>n+t[1],0)!==j.budget)
        throw Error("Check advance, construction credit and job costs");
    }
    if(j.draws.some(d=>d[2]>d[3])||new Set(j.draws.map(d=>d[5])).size!==j.draws.length||
        (j.mode!=="advance"&&gross!==j.contract-j.received)||
        (j.mode==="bank"&&j.spent+costs+credit+j.holds.reduce((n,h)=>n+h[1],0)!==j.budget))
        throw Error("Check project draw totals");
  }
  return data;
}

const projected=(phase:string)=>phase==="invoice"?"Expected invoice date":phase==="change"?"Pending approval":
  phase==="lender"?"Estimated timing":phase==="garage"||phase==="house"?"Estimated construction":"Expected";
const drawId=(job:number,ref:string)=>"stage:"+job+":"+ref.split("!").at(-1)!;
const workId=(job:number,ref:string,index:number)=>"work:"+job+":"+ref.replace("!",":")+":"+index;
const title=(s?:string)=>s?.trim().toLowerCase().replace(/\s+/g," ")||"";

// A price increase alone is not another deposit. Only adopt a replacement
// schedule when the accepted fixed price and all remaining milestones agree.
// Preserve stage IDs so individual date edits still follow the same work.
function revisedDraws(d:Snapshot,j:Job,p:ScheduleRow,asOf:string){
  if(!d.fresh||!d.connected||!j.accepted||!j.uniqueCustomer||j.capped||p.mode!=="fixed"||
    j.approved||j.open||j.collected!==p.received||j.unbilled!==j.contract-j.collected||
    j.contract===p.contract||p.draws.some(r=>r[4]!=="base"||r[2]!==r[3]||!title(r[1])))return;
  const accepted=j.estimates?.filter(e=>e.status==="Accepted"||e.status==="Closed");
  if(accepted?.length!==1||accepted[0].amount!==j.contract)return;
  const rows=d.moves.filter(m=>m.job===j.id);
  if(rows.some(m=>m.source==="QuickBooks"&&m.kind==="Invoice"&&m.amount>0))return;
  const milestones=rows.filter(m=>m.source==="Milestone"&&m.kind==="Client payment");
  if(milestones.length!==p.draws.length||new Set(milestones.map(m=>m.id)).size!==p.draws.length||
     milestones.reduce((n,m)=>n+m.amount,0)!==j.unbilled)return;
  const revised=structuredClone(p),used=new Set<string>();
  for(const draw of revised.draws){
    const matches=milestones.filter(m=>title(m.label)===title(draw[1]));
    const m=matches[0];
    if(matches.length!==1||used.has(m.id)||m.amount<=0||!Number.isSafeInteger(m.amount)||
      !m.date||m.date<=asOf||m.date<d.today||m.needsDate)return;
    used.add(m.id);
    draw[0]=m.date;
    draw[2]=draw[3]=m.amount;
  }
  revised.contract=j.contract;
  return revised;
}

// An advance is a payment, not evidence of work performed. The statements
// price preconstruction. A later credit only reduces the cash still due.
// Keep these budgets independent of payment-date edits and posted invoices.
function phaseBudgets(p:ScheduleRow,j:Job):NonNullable<Job["phasePlans"]>{
  const result:NonNullable<Job["phasePlans"]>=[];
  if(p.mode==="advance"&&p.guide){
    for(const [date,direct,fee,office] of p.guide.statements){
      const revenue=direct+fee+office;
      if(revenue)result.push({phase:"planning",start:date,finish:date,revenue,direct,office,draft:true});
    }
  }
  for(const phase of ["garage","house","change"] as const){
    if(phase==="change"?!!j.approved:p.mode!=="advance")continue;
    const installments=p.draws.filter(r=>r[4]===phase);
    const trades=p.costs.filter(r=>r[3]===phase);
    const labor=p.guide?.labor.filter(r=>r[0]===phase)??[];
    if(!installments.length||!trades.length)continue;
    const dates=[...installments,...trades].map(r=>r[0]).sort();
    result.push({phase,start:dates[0],finish:dates[dates.length-1],
      revenue:installments.reduce((n,r)=>n+r[3],0),
      direct:trades.reduce((n,r)=>n+r[2],0),
      office:labor.reduce((n,r)=>n+r[1],0),draft:true});
  }
  return result;
}

export function progressSnapshot(input:Snapshot,plan:ProgressPlan,closed:ClosedStageInvoice[]=[],
  construction:ReadonlyMap<number,ConstructionInput|null>=new Map()):Snapshot{
  const d={...input,jobs:input.jobs.map(j=>({...j,notes:[...j.notes]})),moves:input.moves.map(m=>({...m})),warnings:[...input.warnings],progressDate:plan.asOf,progressFailed:false};
  const flag=(s:string)=>{d.progressFailed=true;d.warnings.push(s)};
  for(const p of plan.jobs){
    const rows=d.jobs.filter(j=>j.registryKey===p.key);
    if(rows.length!==1){flag(p.key+" · Match this payment schedule to one project.");continue}
    const j:Job=rows[0];
    // Keep the original amounts even when invoices, purchases or completion
    // remove an installment. Saved splits must be checked against both the
    // original installment and what is still outstanding.
    j.progressOriginals=[
      ...p.draws.map(r=>({id:drawId(j.id,r[5]),amount:r[2]})),
      ...p.costs.map((r,i)=>({id:workId(j.id,r[4],i),amount:-r[2]}))
    ];
    const issued=outstandingPayment(d,j,p,flag);
    if(issued)j.unpostedCost=issued;
    const baseline=p.spent-issued;
    if(["Closed","Warranty","Cancelled"].includes(j.status))continue;
    if(!["Active","Ready to Start","Deposit Pending","Substantial Completion","Closeout"].includes(j.status)||j.contract<=0||j.uniqueCustomer===false){
      if(construction.has(j.id))j.constructionReview=true;
      const reason="Check the project status, price and customer link before using the draw plan.";
      j.notes.push(reason);
      flag(j.name+" · "+reason);continue
    }
    const revised=revisedDraws(d,j,p,plan.asOf);
    if(revised)j.notes.push("Remaining payments use the current accepted price and matched milestone dates.");
    if(j.contract!==p.contract&&!revised){
      const reason="Price changed from "+money(p.contract)+" to "+money(j.contract)+". Check the difference of "+
        money(j.contract-p.contract)+" against the signed terms. Review each draw and its costs.";
      j.notes.push(reason);
      flag(j.name+" · "+reason);
    }
    const job=j.id;
    const invoices=d.moves.filter(m=>m.job===job&&m.source==="QuickBooks"&&m.kind==="Invoice"&&m.amount>0);
    const invoiceTotal=invoices.reduce((s,m)=>s+m.amount,0);
    if(p.mode==="invoice"){
      const exact=invoices.filter(m=>m.document===p.invoice);
      if(exact.length===1){
        const m=exact[0], draw=p.draws[0];
        if(m.amount>draw[2])flag(j.name+" · Invoice amount changed. Check the collection date.");
        if(!m.date||m.date<=plan.asOf)m.date=draw[0];
        m.projection=projected("invoice");
        m.progress={gross:m.amount,direct:0,credit:0,condition:draw[6],phase:"invoice",ref:draw[5]};
      }else if(j.collected<j.contract+j.approved)flag(j.name+" · Check the open invoice and customer link.");
      // Invoiced jobs never get a second placeholder receipt.
      if(!exact.length&&j.collected>=j.contract+j.approved&&!p.costs.length){
        if(j.budget&&j.budget!==p.budget)flag(j.name+" · Invoice settled. Check the revised budget and remaining payments.");
        continue;
      }
    }
    const basis=construction.get(job);
    // The linked combined proposal includes the original advance. Adding
    // internal costs to that document cannot make the same cash due again.
    const build=basis&&j.contract===p.contract&&!j.approved&&constructionSchedule(p,basis,true);
    if(build){
      j.constructionPlan=build.summary;
      if(build.summary.provisionalAsOf){
        const message="The garage and house use the saved estimate while QuickBooks needs an update.";
        j.notes.push(message);
        d.warnings.push(j.name+" · "+message);
        d.integrityChecks=[...(d.integrityChecks??[]),j.name+" · "+message];
      }
      // Saved payment splits must refer to the current quote and draw credit.
      j.progressOriginals=[
        ...build.planned.draws.map(r=>({id:drawId(j.id,r[5]),amount:r[2]})),
        ...build.planned.costs.map((r,i)=>({id:workId(j.id,r[4],i),amount:-r[2]}))
      ];
      if(build.summary.price!==build.summary.scheduled){
        const message=money(build.summary.price-build.summary.scheduled)+" of the combined construction estimate has no deposit date. It stays out of cash.";
        j.notes.push(message);
        flag(j.name+" · "+message);
      }
    }else if(basis!==undefined){
      j.constructionReview=true;
      flag(j.name+" · Review the construction estimate, project link, costs and payment schedule. Construction profit is excluded.");
    }
    applyProject(d,j,build?build.planned:revised??p,plan.asOf,invoiceTotal,baseline,flag,closed.filter(c=>c.job===job),
      build?build.prices:basis!==undefined?null:undefined);
    applyExpectedChange(d,j,p);
  }
  return d;
}

// Owner's forecast choice for one existing pair in the private schedule.
// Bind it to the original job, base price and both dated amounts. It grants
// no QuickBooks approval and never creates a second receipt or payment.
const ownerChoice="99bc2d74c7fe74f2b81cae3fabae3330b8ef0ddb50e02802883f188e43a10bd3";
export function applyExpectedChange(d:Snapshot,j:Job,p:ScheduleRow,choice=ownerChoice){
  if(j.approved||j.registryKey!==p.key||p.mode!=="fixed")return;
  const draws=p.draws.filter(a=>a[4]==="change"),costs=p.costs.filter(a=>a[3]==="change");
  if(draws.length!==1||costs.length!==1)return;
  const [date,,cash,gross]=draws[0], [payDate,,amount]=costs[0];
  if(cash!==gross||createHash("sha256").update(JSON.stringify([p.key,p.contract,date,cash,payDate,amount])).digest("hex")!==choice)return;
  const income=d.moves.filter(m=>m.job===j.id&&m.source==="Progress plan"&&m.optionalScope&&m.progress?.phase==="change");
  const expense=d.moves.filter(m=>m.job===j.id&&m.source==="Progress plan"&&m.planPhase==="change");
  if(j.contract!==p.contract||income.length!==1||income[0].amount!==cash||expense.length!==1||expense[0].amount!==-amount){
    d.progressFailed=true;
    d.warnings.push(j.name+" · Review the expected change against updated prices, invoices and costs.");
    return;
  }
  income[0].ownerExpected=true;
  income[0].projection=expense[0].projection="Expected change · forecast only";
}

// One declined vendor quote in the original private lender plan. Require
// the full contract value, vendor token, quote number and exact amount.
// This never waives a real purchase, commitment, bill or replacement cost.
const declinedQuote="46d1d512c5bb73ec84c77b55d382426bd7a5953a16e8abbf2c8c1076179070aa";
export function declinedAllowance(p:ScheduleRow,choice=declinedQuote){
 if(p.mode!=="bank")return -1;
 const matches=p.costs.flatMap(([,label,value,phase],i)=>{
   if(phase!=="lender")return [];
   const tokens=label.toLowerCase().match(/[a-z]+|[0-9]+/g)??[];
   for(const token of tokens.filter(t=>/^[a-z]+$/.test(t))){
     for(const number of tokens.filter(t=>/^[0-9]+$/.test(t))){
       if(createHash("sha256").update(JSON.stringify([p.contract,token,number,value])).digest("hex")===choice)return [i];
     }
   }
   return [];
 });
 return matches.length===1?matches[0]:-1;
}

// A payment reported by the owner is already in the job cost baseline.
// Until the books catch up, protect the cash without creating another bill.
function outstandingPayment(d:Snapshot,j:Job,p:ScheduleRow,flag:(s:string)=>void){
  if(!p.issued)return 0;
  const [when,vendor,amount]=p.issued;
  if(when>d.today){flag(j.name+" · Check the issue date for "+vendor+".");return 0}
  const vendorName=vendor.toLowerCase().trim();
  const candidates=[...d.actuals,...d.moves].filter(m=>{
    const name=(m.party||m.label).toLowerCase().trim();
    const on=m.kind==="Bill"?m.invoiceOn??m.date:m.date;
    return m.source==="QuickBooks"&&m.amount===-amount&&
      ["BillPayment","Bill","Purchase","Split purchase","Payment to review"].includes(m.kind)&&
      on>=(m.kind==="Bill"?day(when,-45):when)&&on<=day(when,45)&&
      (name===vendorName||name.startsWith(vendorName+" "));
  });
  const matches=candidates.filter(m=>m.job===j.id&&["BillPayment","Bill","Purchase"].includes(m.kind)&&
    (m.kind==="Bill"||m.date<=d.today));
  if(candidates.length!==matches.length||matches.length>1)
    flag(j.name+" · Check the "+vendor+" payment. The amount matches but the job, split or number of records needs review.");
  if(matches.length===1){
    const payment=matches[0];
    if(payment.kind==="Bill"){
      // This is still included in QBO accounts payable. Only the cash date
      // moves to today, and a scenario cannot move or skip that payment.
      payment.issuedOn=when;payment.original=payment.date;payment.date=d.today;
      flag(j.name+" · "+vendor+" was reported paid. The open bill already holds this cash. Match the payment before paying anything.");
    }
    // The schedule included this payment in total spend, outside the line
    // subtotals. Coding it later must not absorb a different trade's increase.
    const key=payment.paymentCostKey??payment.id;
    const lines=j.costLines?.filter(l=>l.documentKeys?.includes(key))??[];
    if(lines.length===1&&p.lines&&p.spent-p.lines.reduce((s,l)=>s+l[3],0)>=amount)
      j.costLines=j.costLines?.map(l=>l===lines[0]?{...l,priorIssued:amount}:l);
    return 0;
  }
  if(matches.length>1)return 0;
  if(when<day(d.today,-365)){
    flag(j.name+" · Check the old payment to "+vendor+" outside the bank history before using this plan.");
    return 0;
  }
  const id="issued:"+j.id+":"+when;
  if(!d.moves.some(m=>m.id===id))d.moves.push({id,job:j.id,date:d.today,original:when,amount:-amount,
    label:vendor+" · paid "+when+" · awaiting QuickBooks",kind:"Issued payment",source:"Issued payment",committed:true,estimated:false});
  d.warnings.push(j.name+" · Check the "+vendor+" payment from "+when+" against the bank. Do not pay it again.");
  return amount;
}

function applyProject(d:Snapshot,j:Job,p:ScheduleRow,asOf:string,open:number,baseline:number,flag:(s:string)=>void,closed:ClosedStageInvoice[],
  prices?:{garage:number;house:number}|null){
  const job=j.id;
  const additions=p.draws.filter(a=>a[4]==="change").reduce((n,a)=>n+a[3],0);
  const changed=!!j.approved && j.approved!==additions;
  if(changed)flag(j.name+" · Approved changes differ from the plan. Check the new amounts.");
  // Fixed-price schedules carry optional work separately. Lender and advance
  // budgets already include the full funding and credit schedule.
  const changeCost=p.mode==="fixed"&&j.approved&&!changed?
    p.costs.reduce((n,a)=>n+(a[3]==="change"?a[2]:0),0):0;
  // Compare the accepted scope only with its own scheduled costs.
  const scheduledBudget=p.budget+changeCost-(j.constructionPlan?.cost??0);
  const difference=j.budget>0?j.budget-scheduledBudget:0;
  const budgetMissing=!j.budget&&scheduledBudget>0&&j.estimates?.some(e=>e.status==="Accepted"||e.status==="Closed");
  const budgetChecks:string[]=[];
  if(difference||budgetMissing){
    const reason=budgetMissing?(prices?"Check the preconstruction budget separately from the construction estimate.":
      "Check the missing cost budget before using the saved payment dates."):
      "The current budget is "+money(j.budget)+". The saved payment plan had "+money(scheduledBudget)+
      ". Review the "+money(Math.abs(difference))+" difference and payment dates.";
    j.notes.push(reason);
    budgetChecks.push(reason);
  }
  // An invoice-only plan without installments cannot replace new budget rows.
  const keepBudget=p.mode==="invoice"&&!p.costs.length&&!!difference&&j.remaining>0;
  const old=d.moves.filter(m=>m.job===job&&(m.kind==="Lender draw"||["Milestone","Invoice note"].includes(m.source)||
    m.source==="Job budget"&&!keepBudget));
  // Replace a provisional schedule, never a posted invoice, bill or payment.
  d.moves=d.moves.filter(m=>!old.includes(m)||m.committed||m.source==="QuickBooks");
  j.capped=0;
  j.notes=j.notes.filter(t=>t!=="Undated costs spread over 13 weeks.");
  const start=p.mode==="advance"?p.draws[0][0]:p.mode==="bank"?p.draws[0][0]:asOf;
  const finish=[...p.draws,...p.costs].map(a=>a[0]).sort().at(-1)!;
  j.start=j.start||start;j.finish=j.finish||finish;
  j.stage=j.start>d.today?"Upcoming":"Active";
  j.signed=true;
  j.progressBasis=keepBudget?undefined:p.mode;
  j.guide=p.guide;
  const reviewAdvance=p.mode==="advance"&&!!(difference||budgetMissing||p.contract!==j.contract);
  j.phasePlans=phaseBudgets(p,j).flatMap(part=>{
    if(part.phase==="garage"||part.phase==="house"){
      if(prices)return [{...part,revenue:prices[part.phase]}];
      if(prices===null)return [];
    }
    return reviewAdvance?[]:[part];
  });
  if((p.mode==="bank"||p.mode==="advance")&&j.estimates&&
      !j.estimates.some(e=>e.status!=="Pending"&&e.amount===p.contract))
    flag(j.name+" · Check the accepted QuickBooks amount against this schedule.");
  // Progress billing consumes the gross draw. Cash is the smaller amount
  // due to P5 after prior credits or the lender's direct payments to trades.
  const billed=Math.max(0,j.contract+j.approved-j.unbilled,j.collected+Math.max(0,j.open,open));
  if(billed<p.received)flag(j.name+" · Check the payments already received against QuickBooks.");
  const advance=p.mode==="advance";
  const bank=p.mode==="bank";
  const published=new Set<string>();
  const openInvoices=d.moves.filter(m=>m.job===job&&m.source==="QuickBooks"&&m.kind==="Invoice"&&m.amount>0);
  const {ledger,billed:linked}=linkStages(p,asOf,Math.max(0,billed-p.received),
    p.mode==="invoice"?[]:openInvoices,p.mode==="invoice"?[]:closed,msg=>flag(j.name+" · "+msg));
  if(j.approved&&!changed)for(const stage of ledger.stages)if(stage.phase==="change")stage.phase="approved";
  if(p.mode!=="invoice")j.drawLedger=ledger;
  if(p.mode!=="invoice"&&ledger.unlinked)
    flag(j.name+" · "+money(ledger.unlinked)+" of billing has no verified stage. Link the invoices before using the dates.");
  if(bank||advance){
    const known=new Set(ledger.stages.flatMap(s=>s.invoices.map(i=>i.id)));
    const split=ledger.stages.some(s=>s.cash!==s.gross);
    for(const invoice of openInvoices)if(!known.has(invoice.id)&&split){
      // Without the stage we cannot know how much the lender pays directly
      // or how much of the opening credit applies. Preserve the full invoice
      // for review while excluding it from dated cash.
      invoice.original=invoice.date;
      invoice.date="";
      invoice.needsDate=true;
      invoice.projection="Verify the portion paid to P5";
      flag(j.name+" · Link invoice "+(invoice.document||invoice.id)+" before counting it as cash. Check the supplier or advance share.");
    }
  }
  if(!j.approved&&ledger.stages.some(s=>s.phase==="change"&&s.invoices.length))
    flag(j.name+" · Check the invoiced change against the contract.");

  // A lower contract price is not a payment. Preserve every old stage and
  // record the revision, but do not collect more than the revised room.
  const haircut=advance?0:Math.max(0,p.contract-j.contract);
  const uncertain=ledger.unlinked+haircut;
  let minimum=0,availableCash=0;
  const unassignedDates:string[]=[];
  let requiresReview=false;
  if(p.mode!=="invoice")for(const [date,label,cash,gross,phase,ref,condition] of p.draws){
    const proposal=phase==="change"&&(!j.approved||changed);
    const separate=advance||proposal;
    if(proposal&&changed)continue;
    const progressAmount=advance?cash:gross;
    const consumed=linked.get(ref)??0;
    if(consumed===progressAmount)continue;
    const capacity=Math.max(0,cash-consumed);
    const candidates=old.filter(m=>m.amount===gross&&m.source==="Milestone"&&m.date>asOf&&
      !!title(label)&&title(m.label)===title(label));
    const override=candidates.length===1&&p.draws.filter(a=>a[3]===gross&&title(a[1])===title(label)).length===1?candidates[0]:undefined;
    if(override)published.add(override.id);
    const when=override?.date||date;
    // Each named draw can carry only the portion that survives every possible
    // allocation. Pool the rest once at job level, never mark any stage paid.
    const unknown=proposal?ledger.unlinked:uncertain;
    const reduction=Math.min(unknown,capacity);
    const amount=capacity-reduction;
    if(!proposal){
      availableCash+=capacity;
      minimum+=amount;
      if(capacity)unassignedDates.push(when);
      if(isHoldback(label)||gross!==cash||advance)requiresReview=true;
    }
    if(consumed&&cash!==gross&&consumed!==progressAmount)
      flag(j.name+" · Check the split of the partially billed draw.");
    if(!amount)continue;
    const grossLeft=gross-consumed-reduction;
    const direct=bank?grossLeft-amount:0,credit=advance?grossLeft-amount:0;
    const mode=phase==="change"&&!proposal?"base":phase;
    const held=isHoldback(label);
    d.moves.push({id:drawId(job,ref),label,amount,job,kind:"Client payment",source:"Progress plan",
      estimated:true,date:held&&!override?"":when,needsDate:held&&!override,projection:reduction?"Minimum pending review":projected(mode),optionalScope:separate,
      ...(prices&&(mode==="garage"||mode==="house")?{ownerExpected:true}:{}),
      progress:{phase:mode,ref,condition:(held?"Verify who releases the holdback and when. ":"")+
        (reduction?"Minimum only. Match billing or revised terms to confirm this draw. ":"")+condition,gross:grossLeft,direct,credit}});
  }
  const unassigned=Math.max(0,availableCash-uncertain-minimum);
  if(unassigned){
    const date=requiresReview?"":unassignedDates.sort().at(-1)!;
    d.moves.push({id:"unallocated:"+job,job,label:"Unassigned balance · check stages",amount:unassigned,
      kind:"Client payment",source:"Progress plan",estimated:true,date,needsDate:true,optionalScope:advance,
      projection:"Verify the draw schedule",progress:{phase:bank?"lender":"base",ref:"",gross:unassigned,direct:0,credit:0,
      condition:date?"Only the total is known. Shown on the last planned date until invoices are linked.":"Verify stages, payer and credits before choosing a date."}});
  }
  if(old.some(m=>m.source==="Milestone"&&m.date>asOf&&m.amount>0&&!published.has(m.id)&&
    !p.draws.some(a=>title(a[1])===title(m.label)&&(a[3]===m.amount||a[2]===m.amount))))
    flag(j.name+" · A saved milestone differs from the draw plan. Review the calendar before relying on it.");
  if(bank){
    // The loan comes through in stages. A payment to a subcontractor never
    // enters the builder's checking account and never leaves it again.
    j.notes.push(p.draws.some(a=>a[2]!==a[3])?
      "The bank pays some trades directly. Verify the split.":
      "Full draws and costs are included. Confirm who receives each lender check before spending.");
    const refreshed=j.liveCost&&j.budget>0&&j.remaining>=j.committed&&j.actual>=0;
    const projected=refreshed?j.actual+j.remaining:p.budget;
    if(!j.incomePlan&&!budgetMissing&&j.contract===p.contract&&!j.approved&&projected>0&&j.actual<=projected&&
        ((!j.actual&&!j.earned)||(j.actual>0&&j.earned>0&&j.earned<=j.contract))&&
        (refreshed||!j.liveCost&&(!j.budget||j.budget===p.budget))){
      // Keep lender earnings provisional. A revised projection includes
      // posted charges. Add only office costs outside that same projection.
      // Draft hours alone never establish that payroll is already included.
      const office=j.officePlan?.total??p.guide?.labor.reduce((n,[phase,v])=>phase==="lender"?n+v:n,0)??0;
      const covered=refreshed&&j.officePlan&&!j.officePlan.draft?
        Math.min(j.salaryAssigned??0,j.officePlan.included,office,projected):0;
      j.incomePlan={revenue:p.contract,cost:projected-covered+office,office};
      j.incomeIssue=office?"Estimated from the lender budget. Verify the P5 labor split and remaining trade costs.":
        "Estimated from the lender budget. P5 labor has not been split out of profit.";
    }
  }
  if(advance){
    if(j.advanceBalance!==p.held)flag(j.name+" · QuickBooks and the plan show different unused advances. Check the first construction credit.");
    j.incomePlan=null;j.incomeIssue="Preconstruction is billed at cost plus a fee. Future construction prices still need approval.";
    j.notes.push("The advance was received earlier. Its remaining credit reduces the opening construction payment once.");
  }
  // Gross budget and open bank disbursements are different. Funds retained
  // for a job are tracked separately from draws and vendor payments.
  j.plannedReserve={start:p.held,entries:p.holds.map(([date,amount])=>({date,amount}))};
  const other=d.moves.filter(m=>m.job===job&&m.included&&m.amount<0&&m.kind!=="Bill"&&m.source!=="Job budget"&&!m.issuedOn&&m.source!=="Issued payment");
  const committed=Math.max(j.committed,-other.reduce((n,m)=>n+m.amount,0));
  let absorbed=Math.max(0,j.actual-baseline)+committed;
  // A newly recorded vendor bill replaces the same future expense, even
  // when it belongs to a later stage. Never consume its bank payment twice.
  const matched=new Set<number>();
  const residual=new Map<number,number>();
  const cleared=new Set<number>();
  // One budget line can cover several installments. Require a unique match
  // in both directions, within this job, before releasing a completed line.
  // A posted invoice, a date passing or reaching budget never closes a line.
  const allocations=(p.lines??[]).map(([division,price,budget,spent,indices,docId,lineId])=>{
    const direct=(j.costLines??[]).filter(l=>docId&&lineId&&l.docId===docId&&l.lineId===lineId);
    const local=(j.costLines??[]).filter(l=>!l.docId&&l.division===division&&l.budget===budget&&l.price===price);
    const source=direct.length===1?direct[0]:undefined;
    if(docId&&lineId&&j.costLines&&(!source||p.lines!.filter(l=>l[5]===docId&&l[6]===lineId).length!==1)){
      flag(j.name+" · Match the missing or repeated QuickBooks line to one payment schedule.");
      return {indices,spent,line:!direct.length&&local.length===1?local[0]:undefined};
    }
    if(source&&source.price!==price)
      flag(j.name+" · A QuickBooks estimate price changed. Check the remaining payments.");
    if(source&&source.budget!==budget)
      budgetChecks.push("A QuickBooks estimate line changed. Check its remaining cost.");
    // The local budget controls completion. If the approved row has an
    // explicit link to costs, use it only once, never add it to the local row.
    const line=local.length===1?local[0]:source;
    // Only an exact, single remaining installment can absorb a revised
    // allowance without guessing a split, payment date or payroll share.
    const index=indices[0];
    const revision=p.mode==="fixed"&&difference&&source&&line===source&&!local.length&&
      source.budget!==null&&source.budget>spent&&source.budget!==budget&&
      indices.length===1&&p.costs[index][3]==="base"&&p.costs[index][2]===budget-spent?
      source.budget-budget:0;
    return {indices,spent,line,revision,source,savedBudget:budget};
  });
  // Apply the revised allowances only as a reconciled set. Keep the original
  // IDs so manual dates still apply and old splits can be checked separately.
  const reconcile=!!difference&&allocations.reduce((n,a)=>n+(a.revision??0),0)===difference;
  for(const {indices,spent,line,revision} of allocations){
    if(!line||allocations.filter(a=>a.line===line).length!==1)continue;
    const increase=Math.max(0,line.actual+line.committed-spent-(line.priorIssued??0));
    // A real overrun belongs to this line. Never use it to shrink a
    // different trade's estimate. Outstanding bills remain in d.moves.
    let reduction=Math.min(absorbed,increase);
    absorbed-=reduction;
    for(const i of [...indices].sort((a,b)=>p.costs[a][0].localeCompare(p.costs[b][0]))){
      if(line.complete)cleared.add(i);
      const planned=p.costs[i][2]+(reconcile&&revision?revision:0);
      const debit=Math.min(planned,reduction);
      reduction-=debit;
      if(line.complete||planned===debit)matched.add(i);
      else if(debit||planned!==p.costs[i][2])residual.set(i,planned-debit);
    }
  }
  if(j.costLines?.some(line=>line.complete&&!line.docId&&!allocations.some(a=>a.line===line)))
    flag(j.name+" · Check completed lines without a matching payment schedule.");

  if(cleared.size)j.notes.push("Completed work no longer uses a budget allowance. Unpaid bills and commitments remain.");
  // A posted bill and its settlement refer to the same cost. Only the
  // reconciled line balance above can reduce a planned installment. A new
  // vendor charge, even for the exact amount, may be unrelated work.
  if(absorbed>0)flag(j.name+" · Match "+(absorbed/100).toLocaleString("en-US",{style:"currency",currency:"USD"})+
    " of recorded costs to budget lines. Unmatched allowances stay in the forecast and could overlap.");
  const declined=declinedAllowance(p);
  const openCosts=new Map(p.costs.map((r,i)=>[i,matched.has(i)?0:residual.get(i)??r[2]]));
  const omitted=declined>=0&&openCosts.get(declined)===p.costs[declined][2]&&j.contract===p.contract?declined:-1;
  const current=currentInstallments(j,p,allocations,openCosts,committed,omitted,!!j.approved&&!changed);
  if(current){
    j.plannedPayroll=current.payroll;
    j.notes.push("Open payments follow the current QuickBooks cost forecast. Dates are estimates.");
    if(current.estimated)flag(j.name+" · Some costs have no matching installment. Check the estimated payment dates.");
    if(current.undated)d.moves.push({id:"unallocated-cost:"+job,job,label:j.name+" · remaining cost without a date",
      source:"Progress plan",kind:"Project cost",date:d.today,amount:-current.undated,needsDate:true,
      projection:"QuickBooks budget · confirm timing",estimated:true,included:true,planPhase:p.mode==="bank"?"lender":"base"});
  }else{
    for(const reason of new Set(budgetChecks))flag(j.name+" · "+reason);
    if(j.liveCost&&p.mode!=="advance"&&p.costs.length)
      flag(j.name+" · The updated cost forecast does not reconcile with the payment schedule. Review the remaining costs.");
  }
  for(const [index,[date,label,amount,phase,ref]] of [...p.costs.entries()].sort((a,b)=>a[1][0].localeCompare(b[1][0]))){
    const estimate=current?.updated.get(index)??openCosts.get(index)!;
    if(!estimate)continue;
    if(index===omitted){
      j.notes.push("Declined quote removed from dated payments · "+money(amount)+". The QuickBooks budget remains unchanged.");
      continue;
    }
    const effective=phase==="change"&&j.approved&&!changed?"approved":phase;
    const combined=prices&&(phase==="garage"||phase==="house");
    const review=!combined&&(budgetMissing||difference&&!reconcile);
    const updated=current?.updated.has(index);
    d.moves.push({id:workId(job,ref,index),job,label,date,amount:-estimate,projection:updated?"QuickBooks budget · estimated timing":combined?"Combined budget · estimated split":review?"Check the updated cost and date":projected(effective),
      kind:"Project cost",source:"Progress plan",estimated:true,included:true,planPhase:effective});
  }
}
