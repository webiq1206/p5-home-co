"use client";
import { useState, type FormEvent } from "react";
import { JOB_POLICIES, defaultJobClass, type JobClass, type ReviewedJobTerms } from "../../../lib/p5/netPricingPolicy.ts";
import { api, type Workspace } from "./client.ts";

const LABELS: Record<JobClass,string> = {
  "builder-cabinets":"Builder stock","retail-cabinets":"Retail cabinets","installed-cabinets":"Installed cabinets",
  "same-layout-kitchen":"Same-layout kitchen","standard-remodel":"Bathroom or light remodel","complex-remodel":"Structural kitchen or whole-home remodel",
  "short-service":"Handyman or short work","simple-addition":"Verified one-story addition","verified-conversion":"Verified ADU conversion","protected":"Protected scope",
};
const CHECKS = [
  ["costsVerified","Current supplier and trade costs verified"],["scopeDefined","Scope and selections defined"],
  ["capacityOrRepeat","Available capacity or documented repeat efficiency. For repairs, confirm an efficient bundled visit"],["ownerReturnConfirmed","Profit dollars per owner hour accepted"],
  ["cashCovered","Cash available through the next collection"],
] as const;

export default function JobPricingTerms({ws,onSave}:{ws:Workspace;onSave:(value:Workspace)=>void}) {
  const saved=ws.doc.reviewedJobTerms;
  const [error,setError]=useState("");
  const [saving,setSaving]=useState(false);
  const current=saved?.jobClass??ws.pricing.netPricing?.jobClass??defaultJobClass(ws.project.service,ws.doc.summary);
  const [jobClass,setJobClass]=useState<JobClass>(current);
  const automatic=ws.pricing.policy.directOwnerCosts===true || ws.pricing.policy.stockSupplyReview===true;
  const stockReview=ws.pricing.policy.stockSupplyReview===true && jobClass==="builder-cabinets";
  const concessionMax=automatic ? undefined : (JOB_POLICIES[jobClass][2]*100-0.01).toFixed(2);
  async function submit(event:FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data=new FormData(event.currentTarget);
    const reason=String(data.get("reason")??"").trim();
    const terms:ReviewedJobTerms={
      jobClass:String(data.get("jobClass")) as JobClass, otherCostDollars:automatic ? 0 : Number(data.get("dollars")),
      otherCostRate:automatic ? ws.pricing.policy.overheadRate : Number(data.get("rate"))/100,
      costSource:String(data.get("source")??"").trim(),
      ...(data.get("protectedPrice")?{approvedSameScopePrice:Number(data.get("protectedPrice"))}:{}),
      rush:data.has("rush"), bundledVisit:data.has("bundledVisit"),
      builder:{
        priorBookedProjects:Number(data.get("priorJobs") || 0),steady:data.has("steady"),production:data.has("production"),
        ...(String(data.get("dealerCostRef")??"").trim()?{dealerCostRef:String(data.get("dealerCostRef")??"").trim()}:{}),
        ...(String(data.get("builderCompany")??"").trim()&&String(data.get("builderRegistration")??"").trim()?{account:{company:String(data.get("builderCompany")).trim(),registrationNumber:String(data.get("builderRegistration")).trim()}}:{}),
      },
      ...(data.get("privateTarget") ? {ownerConcession:{netTarget:Number(data.get("privateTarget")) / 100,approvedBy:""}} : {}),
      competitive:{costsVerified:data.has("costsVerified"),scopeDefined:data.has("scopeDefined"),capacityOrRepeat:data.has("capacityOrRepeat"),
        ownerReturnConfirmed:data.has("ownerReturnConfirmed"),cashCovered:data.has("cashCovered"),reason}
    };
    setSaving(true);setError("");
    try {
      const result=await api<{workspace:Workspace}>(["/api/scopes",ws.project.id,"scope"].join("/"),{method:"POST",json:{action:"edit",ops:[{op:"pricing-terms",terms}]}});
      onSave(result.workspace);
    } catch (e) {setError(e instanceof Error?e.message:"Pricing could not be saved.");}
    finally {setSaving(false);}
  }
  return <details className="sc-card"><summary>Review job pricing and order eligibility</summary>
    <form onSubmit={submit}><fieldset disabled={saving}>
      <label>Job class <select name="jobClass" value={jobClass} onChange={event=>setJobClass(event.target.value as JobClass)}>{Object.keys(JOB_POLICIES).map(id=><option key={id} value={id}>{LABELS[id as JobClass]}</option>)}</select></label>
      {automatic ? <p>Owner hours are included in direct costs. The system applies {(ws.pricing.policy.overheadRate*100).toFixed(2)}% of sales once for remaining overhead and any configured interest and company taxes. Enter each additional job cost on its own line.</p> : <>
      <p>Include both owners’ compensation, overhead, company interest and taxes once. Enter expenses already included in direct costs as zero here.</p>
      <label>Other costs allocated in dollars <input required type="number" min="0" step="0.01" name="dollars" defaultValue={saved?.otherCostDollars??0}/></label>
      <label>Additional expenses as a percent of sales <input required type="number" min="0" max="84.99" step="0.01" name="rate" defaultValue={((saved?.otherCostRate??ws.pricing.policy.overheadRate)*100).toFixed(2)}/></label>
      </>}
      <label>Cost source and calculation <input name="source" required defaultValue={saved?.costSource}/></label>
      <label>Previously approved price for this scope <input type="number" name="protectedPrice" min="0.01" step="0.01" defaultValue={saved?.approvedSameScopePrice}/></label>
      <label><input name="rush" type="checkbox" defaultChecked={saved?.rush}/> Rush schedule</label>
      <label><input name="bundledVisit" type="checkbox" defaultChecked={saved?.bundledVisit}/> Repair tasks bundled into one efficient visit</label>
      <label>Previously booked cabinet projects <input name="priorJobs" type="number" min="0" step="1" defaultValue={saved?.builder?.priorBookedProjects ?? 0}/></label>
      <label><input name="steady" type="checkbox" defaultChecked={saved?.builder?.steady}/> Established steady builder</label>
      <label><input name="production" type="checkbox" defaultChecked={saved?.builder?.production}/> {automatic ? "Established production or spec builder" : "Production builder"}</label>
      <label>Dealer cost reference <input name="dealerCostRef" maxLength={160} defaultValue={saved?.builder?.dealerCostRef??""}/></label>
      <label>Builder company name <input name="builderCompany" maxLength={160} defaultValue={saved?.builder?.account?.company??""}/></label>
      <label>Builder contractor registration number <input name="builderRegistration" maxLength={60} defaultValue={saved?.builder?.account?.registrationNumber??""}/></label>
      {stockReview ? <p>Only qualifying repeat builders buying stock cabinets without installation receive this rate. Include the dealer reference, written landed cost, owner hours, deposit, layout and any risk allowance once. Verify two previous booked orders or an established steady, production or spec builder. A registration number alone is insufficient. The approved rate applies automatically after verification. Keep installation and rush work separate.</p> : <>
      {!automatic && <>
      <p>A builder with a verified account (company name and contractor registration number, both checked by us) gets builder pricing.</p>
      <p>Stock supply qualifies on project three or for a steady builder, or from the first bid for a production builder with a dealer-portal cost attached. Verify the layout, costs, owner hours and payment covering the order.</p>
      </>}
      <label>Private owner-approved net target (%) <input name="privateTarget" type="number" min="15" max={concessionMax} step="0.01" defaultValue={saved?.ownerConcession ? Number((saved.ownerConcession.netTarget * 100).toFixed(2)) : ""}/></label>
      <p>Leave the target blank for standard pricing. An owner can approve a concession on defined routine work or cabinet supply and installation after confirming all five items.</p>
      </>}
      {CHECKS.map(([key,label])=>{
        const confirmStock=stockReview && (key==="cashCovered" || key==="scopeDefined");
        const prompt=confirmStock
          ? key==="cashCovered" ? "Deposit verified to cover the order" : "Stock-only layout, selections and owner hours verified"
          : label;
        // A general review cannot attest to stock-specific evidence.
        return <label key={confirmStock ? "stock-"+key : key}>
          <input type="checkbox" name={key} required={confirmStock} defaultChecked={confirmStock ? false : saved?.competitive?.[key]}/>
          {prompt}
        </label>;
      })}
      <label>Pricing decision and supporting evidence <input name="reason" defaultValue={saved?.competitive?.reason}/></label>
      {error&&<p role="alert">{error}</p>}<button type="submit">{saving?"Saving":"Save pricing review"}</button>
    </fieldset></form></details>;
}
