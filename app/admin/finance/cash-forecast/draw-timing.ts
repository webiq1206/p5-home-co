import {between,plan,type Move,type Book,type Forecast,type Scenario,type Snapshot,type Mode} from "./model.ts";
import {lenderReceipt} from "./receipt-delay.ts";
import {workingBack} from "./controls.ts";
import {mapFor,period} from "./map-reserves.ts";
import {decisions,type DecisionReport} from "./cfo.ts";
import {drawScenario,type DrawTarget} from "./advisor.ts";
import {isHoldback} from "./draw-ledger.ts";

export function eligibleDraws(f:Forecast,book:Book){
  return f.events.filter(m=>m.date>=f.start&&m.date<=f.end&&!m.needsDate&&!m.issuedOn&&!m.simulation&&
    !m.splitOf&&!m.optionalScope&&lenderReceipt(m,f,book.funds));
}

// A planning deadline is not evidence that a milestone has been met. A
// hypothetical move takes the same amount off its original date. Re-run
// all reserve limits so a later gap or a frozen balance is still visible.
type Deadline={draw:Move;need:number;clear:string;approve:string;inspect:string;submit:string;first:string;worst:number};
type Timing={reason:string}&(
   {draw?:undefined;preview?:undefined}|
   Deadline&({preview?:undefined}|{preview:Scenario;remaining:number;firstAfter?:string})
);
export function drawTiming(d:Snapshot,b:Book,s:Scenario|undefined,mode:Mode,report:DecisionReport,
   target:DrawTarget,inspection:number,approval:number,clearing:number,through:string):Timing{
  const f=plan(d,b,mode,s);
  const targets=eligibleDraws(f,b).filter(m=>m.id===target.id&&m.job===target.job&&m.date===target.date&&
    m.label===target.label&&m.amount===target.amount);
  if(targets.length!==1)return {reason:"This draw changed. Select a scheduled draw again."};
  if([inspection,approval,clearing].some(n=>!Number.isInteger(n)||n<0||n>90))
    return {reason:"Enter a whole number from 0 to 90 for each lead time."};
  const draw=targets[0];
  const count=between(d.today,through)+1;
  const points=mapFor(d,f,b,s,report).days.slice(0,count);
  if(!points.length)return {reason:"Choose a future forecast window."};
  const span=period(points);
  if(!span.first)return {reason:"No gap below the configured cash minimum in this window. Keep the original date."};
  if(span.first>draw.date)return {reason:"The first gap comes after this receipt is already counted. Check another funding source or the earlier bills."};
  const clear=workingBack(span.first,1);
  const approve=workingBack(clear,clearing);
  const inspect=workingBack(approve,approval);
  const submit=workingBack(inspect,inspection);
  const need=Math.max(...points.filter(x=>x.date<=draw.date).map(x=>x.short));
  const constraint=submit<d.today?"The submission deadline has passed. Verify the current stage with the lender.":
    draw.invoiceOn&&draw.invoiceOn>submit?"The invoice falls after the required submission date.":
    isHoldback(draw.label)?"Confirm the release of retained funds before using this receipt.":"";
  const detail={draw,need,clear,approve,inspect,submit,first:span.first,worst:span.low.short};
  if(constraint)return {...detail,reason:constraint};
  const preview=drawScenario(b,s,draw,between(draw.date,clear));
  const trial=plan(d,b,mode,preview);
  const moved=trial.events.find(m=>m.id===draw.id);
  if(!moved||moved.amount!==draw.amount||moved.date!==clear||trial.errors.length)
    return {...detail,reason:"Review the payment schedule before testing an earlier receipt."};
  const after=mapFor(d,trial,b,preview,decisions(d,trial,b,mode,preview,true));
  return {...detail,preview,remaining:period(after.days.slice(0,count)).low.short,firstAfter:after.all.first,
    reason:"Confirm eligibility, inspection and approval with the lender before relying on this date."};
}
