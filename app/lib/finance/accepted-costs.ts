import { roundMoney } from "./engines.ts";

// Only the immutable version behind an accepted budget can change how an
// existing job is evaluated. Never infer eligibility from account names.
export type AcceptedCosts = {
  netPct: number; grossPct: number; floorPct: number; rate: number;
  reserve: number; baseCost: number; ownerCost: number; ownerHours: number;
  ownerUnitCost?: number;
};

type Receipt = {
  netPricing?: { costBasis?:string; jobClass?:string; grossTarget:number; netTarget:number;
    otherCostRate:number; otherCostDollars:number; direct:number };
  policy?: { minimumNet:number; jobClass:string; stockSupplyReview?:boolean; directOwnerCosts?:boolean;
    policyApplied?:boolean; pricingRelease?:{digest?:string} };
  totals?: { baseCost:number; profit?:{reserve:number; ownerLabor?:{cost:number; hours:number}} };
  lines?: { basis?:string; optional?:boolean; unitCost?:number }[];
};

export function acceptedCosts(value?:string|null): AcceptedCosts | undefined {
  if (!value) return;
  const receipt: Receipt = JSON.parse(value);
  const {netPricing: net, policy, totals}=receipt;
  if (net?.costBasis!=="direct-owner" || !policy?.directOwnerCosts || !policy.policyApplied ||
      policy.jobClass!==net.jobClass || !policy.pricingRelease?.digest || !totals?.profit) return;
  const {netTarget,grossTarget,otherCostRate:rate}=net;
  const {reserve,ownerLabor}=totals.profit;
  const ownerCost=ownerLabor?.cost??0, ownerHours=ownerLabor?.hours??0;
  if (net.otherCostDollars!==0 || ![netTarget, grossTarget, rate, policy.minimumNet].every(x=>Number.isFinite(x)&&x>0&&x<1)
      || ![totals.baseCost,reserve,ownerCost,ownerHours].every(x=>Number.isFinite(x)&&x>=0)
      || roundMoney(totals.baseCost+reserve)!==roundMoney(net.direct) || ownerCost>totals.baseCost) return;
  const stock=policy.stockSupplyReview===true && net.jobClass==="builder-cabinets";
  const floorPct=stock ? roundMoney(policy.minimumNet*100) : Math.max(15,roundMoney(policy.minimumNet*100));
  const netPct=roundMoney(netTarget*100);
  if (netPct<floorPct || netTarget+rate>=1) return;
  const unit=receipt.lines?.find(l=>!l.optional && l.basis==="project-service")?.unitCost;
  return {netPct,grossPct:roundMoney(grossTarget*100),floorPct,rate,reserve,baseCost:totals.baseCost,
    ownerCost,ownerHours,ownerUnitCost:unit && Number.isFinite(unit) && unit>0 ? unit : undefined};
}

// A reserve is an allowance in the forecast, never an expense in the books.
// Overruns consume that allowance. Closeout releases whatever was not used.
export function remainingReserve(plan:AcceptedCosts,projected:number,closed:boolean) {
  return closed ? 0 : roundMoney(Math.max(0,plan.reserve-Math.max(0,projected-plan.baseCost)));
}

// Match posted time to the same service line already in the approved budget.
// A different catalog ID cannot qualify by its display name.
export function ownerRole(id?:string|null, name?:string|null) {
  if (id) return id==="48" ? "01-31-03" : id==="49" ? "01-31-04" : id==="47" ? "01-31-05" : undefined;
  const role=(name??"").trim().toLowerCase().replace(/^(?:p5 )?(?:project )?/,"");
  return role==="management" ? "01-31-03" : role==="administration" ? "01-31-04" : role==="accounting" ? "01-31-05" : undefined;
}
