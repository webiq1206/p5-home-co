import {money,type Job} from "./model.ts";
import {officeRoles} from "../../../lib/finance/office-budget.ts";

const stages:Record<string,string>={base:"Original work",planning:"Planning",garage:"Garage and studio",house:"House",invoice:"Office and fixed costs"};
export function OfficeDetail({job}:{job:Job}){
 const plan=job.officePlan;
 const schedule=job.guide?.labor??[];
 const total=schedule.reduce((n,t)=>n+t[1],0);
 const same=plan&&total===plan.total&&schedule.length===1;
 return <div className="sv-office">
  {plan?<><p><b>{plan.draft?"Draft hours":"Budgeted hours"} · {money(plan.rate)} per hour</b></p>
   <dl className="pp-split">
   {officeRoles.map(([role,name,code],i)=>{
      // Round the cumulative value so fractional hours always tie to the total.
      const prior=officeRoles.slice(0,i).reduce((n,[key])=>n+Math.round(plan[key]*100),0);
      const after=prior+Math.round(plan[role]*100);
      const cost=i===officeRoles.length-1?plan.total-Math.round(prior*plan.rate/100):
        Math.round(after*plan.rate/100)-Math.round(prior*plan.rate/100);
      return <div key={code}><dt>{code} · {name} · {plan[role]} hr</dt><dd>{money(cost)}</dd></div>;
   })}
   <div><dt>{plan.draft?"Draft total":"Office budget"}</dt><dd>{money(plan.total)}</dd></div>
   </dl>
   <p>{plan.basis}</p>
   <p>{plan.draft?"These hours still need review. They do not increase cash or reduce what we expect to pay vendors.":money(plan.included)+" of this is already in the job cost lines."}</p>
  </>:<p>We need the hours and rate before we can verify this job’s office costs.</p>}
  {!!total&&!same&&<>
   <b>Allowance in the payment plan</b>
   <dl className="pp-split">
    {schedule.map(([key,value],i)=><div key={i}><dt>{stages[key]??key}</dt><dd>{money(value)}</dd></div>)}
    <div><dt>Plan total</dt><dd>{money(total)}</dd></div>
   </dl>
   {plan&&<p>These amounts describe the same work at different planning stages. Do not add the two totals.</p>}
  </>}
  <a href={"/admin/finance/projects/"+job.id+"?tab=costs#office"}>Check hours and rates</a>
 </div>;
}
