import {reconciliations,workingBack} from "./controls.ts";
import {needsOwner} from "./review-groups.ts";
import {money,type Snapshot,type Book} from "./model.ts";
import type {ReviewData} from "../../../lib/finance/qbo/review.ts";
import type {DecisionReport} from "./cfo.ts";
import type {Guide} from "../../guided-tasks.ts";
const date=(day:string)=>new Date(day+"T12:00:00Z").toLocaleDateString("en-US",{month:"short",day:"numeric",year:"numeric",timeZone:"UTC"});
const stamp=(at:string)=>new Date(at).toLocaleString("en-US",{month:"short",day:"numeric",hour:"numeric",minute:"2-digit",timeZone:"America/Boise"})+" MT";

export function correctionProof(data:ReviewData|null){
 const c=data?.corrections;
 if(!c)return "Can’t check the QuickBooks change history.";
 if(c.mode!=="production")return "Test company only. No live correction confirmed.";
 if(c.awaiting)return c.awaiting+" awaiting confirmation. Check the original before retrying.";
 if(!c.confirmed||!c.lastConfirmed)return "No live correction verified by this check yet.";
 return c.confirmed+" verified in QuickBooks. Last checked "+stamp(c.lastConfirmed)+".";
}

export function reviewGuide(d:Snapshot,book:Book,reviews:ReviewData|null,r:DecisionReport,preview:boolean):Guide{
 const bank=d.bankCheck,feed=bank?.feed;
 const stale=!d.fresh||!d.connected||!d.sync||!d.evidence?.lastComplete||d.sync!==d.evidence.lastComplete||!!d.evidence.problems?.length;
 const today=feed&&new Date(feed.at).toLocaleDateString("sv-SE",{timeZone:"America/Boise"})===d.today;
 const balances=reconciliations(d,book),open=balances.filter(b=>b.reason).length;
 const reports=bank?.checks.filter(c=>c.report&&!c.stale).length;
 const questions=reviews?.rows.filter(needsOwner).length??0;
 const finance=(reviews?.rows.filter(x=>x.flag).length??0)-questions;
 const coverage=d.budgetCoverage,proof=reviews?.corrections;
 const risk=r.late.firstBank;
 const timing=d.selectedDelay||30;
 const hasDelay=r.delay.changed.length>0;
 const current=coverage?.current&&!stale;
 return {title:"Money review",steps:[
  {title:"Are the books up to date?",attention:stale||preview,
    status:!d.connected?"QuickBooks is disconnected.":stale?(d.evidence?.problems?.[0]||"Refresh the books first."):preview?"Preview or draft. Check the saved plan before editing.":"Last complete update "+stamp(d.evidence!.lastComplete!),
    help:"A sync brings in posted entries. Bank items waiting for review and project files need their own checks.",
    href:!d.connected?"/admin/finance/health":"#cash-checks",action:!d.connected?"Check connections":"See the source checks"},
  {title:"Anything waiting at the bank?",attention:!today||!!feed?.count,
    status:!bank?"Bank check unavailable.":!today?"No count for today.":feed!.count+" pending at "+stamp(feed!.at)+".",
    help:"Open bank transactions in QuickBooks. Check all accounts for a match before adding anything. Record the remaining count in P5.",
    action:"Check pending items",href:"#bank-feed"},
  {title:"Do the balances match?",attention:!balances.length||open>0||preview,
    status:!balances.length?"No account list available.":open+" of "+balances.length+" accounts need a check."+(preview?" Preview only.":""),
    help:"Compare today’s posted balance for each account. Explain anything still clearing. Save the plan to keep a draft check.",
    action:"Compare balances",href:"#cash-proof"},
  {title:"Check a statement",attention:true,
    status:!bank?"Statement history unavailable.":bank.checks.length+" comparisons on file. "+reports+" with a current report.",
    help:"Choose one account and one period. Compare the statement to the books, resolve differences in QuickBooks, then record the final report.",
    action:"Open statement guide",href:"#bank-statement"},
  {title:"Which job was it for?",attention:!reviews||!d.connected||!!questions||!!finance,
    status:!reviews||!d.connected?"Inbox unavailable.":questions+" quick questions · "+finance+" for Finance",
    help:"Choose the job, Shared for the whole company or Unsure. An answer only saves a note in P5. QuickBooks changes need separate approval.",
    href:"#book-review",action:"Open the inbox"},
  {title:"Did QuickBooks get the change?",attention:!proof||proof.mode!=="production"||!proof.confirmed||!!proof.awaiting,
    status:correctionProof(reviews),
    help:proof?.awaiting?"Open the activity log. Review the original before trying again.":reviews?.canPost?"Preview only a real correction with a receipt. After approval, P5 reads it back from QuickBooks. Never edit a good entry as a test.":"An administrator can approve eligible corrections. Bank matching stays in QuickBooks.",
    href:proof?.awaiting?"/admin/finance/health?tab=activity":"#finance-review",action:proof?.awaiting?"Check activity":"Review corrections"},
  {title:"Does every job have a budget?",attention:!current||!coverage?.total||!!coverage?.review,
    status:!coverage?"Budget check unavailable.":!current?d.evidence?.pending?"QuickBooks still has an open change. See step 1.":"Refresh before relying on budgets.":!coverage.total?"No jobs checked.":coverage.matched+" matched · "+coverage.caps+" cost plus · "+coverage.review+" to check",
    help:"Check the signed price, original cost and cost code on each line. A cost-plus limit is the most we can bill, not a promised deposit.",
    href:"#job-coverage",action:"Check jobs one by one"},
  {title:"What if ICCU pays late?",attention:true,
    status:!hasDelay?"No payments moved in this test. Check the payer.":stale?"Refresh before relying on this test.":risk?timing+" days late · "+money(-risk.bankLow)+" short before deposits on "+date(risk.date)+".":"No negative bank day in the next year in this test.",
    help:!hasDelay?"Check which draws ICCU pays. The test needs a dated lender payment.":risk&&!stale?"Aim to have funds cleared by "+date(workingBack(risk.date,1))+". Confirm the work qualifies before requesting a draw. Savings and job money need separate protection.":"Compare the monthly plan and the delay test. Check the reserve and job funds even when the bank stays positive.",
    href:hasDelay?"#cfo-compare":"#draw-payers",action:hasDelay?"Compare cash by month":"Check who pays each draw"},
  {title:"What can we spend?",attention:preview||stale||r.issues.length>0||r.safe<=0,
    status:preview||stale?"Check the saved, current plan first.":r.issues.length?"Extra spending is on hold.":money(r.safe)+" estimated room after both tests.",
    help:r.issues[0]||"Review job funds, taxes, bills and the reserve before committing. A forecast is an estimate.",
    href:"#cfo-method",action:"See how P5 calculated it"}
 ]};
}
