import { DIRECT_VERSION,STOCK_VERSION,type DirectPolicy,FIXED_CHARGE_CODES,PricingReleaseValidationError,validatePricingSnapshot,type PricingSnapshot,type ReleasedJobPolicy } from "./pricingRelease.ts";
import { projectServiceCode } from "./projectServices.ts";
import type { PriceBookRow } from "./priceBookData.ts";
import type { JobClass } from "./netPricingPolicy.ts";

export const CANONICAL_P5_WORKBOOK="1DLwv_kKsbkKUkf-uevZQhKLtghys4rF9DUVQ1SDotc0";
const classLabels:Record<string,JobClass>={
  "Repeat builder stock cabinets":"builder-cabinets","Retail cabinet supply":"retail-cabinets","Standard installed cabinets":"installed-cabinets",
  "Same-layout kitchen":"same-layout-kitchen","Standard bath or light multiroom":"standard-remodel","Structural kitchen or complex whole home":"complex-remodel",
  "Handyman or short work":"short-service","Simple one-story addition":"simple-addition","Verified ADU conversion":"verified-conversion",
  "New home or detached new-build ADU":"protected","High-risk addition or uncertain conversion":"protected","Other or change order":"protected",
};
const head=["ID","Division","Section","Item","Unit","Cost type","Essential book cost","Signature book cost","Premium book cost","Luxury book cost","Essential reference sell","Signature reference sell","Premium reference sell","Luxury reference sell","Remodel premium"];
const flat=(v:unknown)=>typeof v==="string"?v.replace(/\s+/g," ").trim():"";
const present=(v:unknown)=>v!==null&&v!==undefined&&v!=="";
const number=(v:unknown):v is number=>typeof v==="number"&&Number.isFinite(v);
type Values=readonly (readonly unknown[])[];
/**
 * Compile an UNFORMATTED_VALUE read of the two exact source ranges. The importer
 * changes no worksheet and does not publish. Use a server-resolved baseline
 * from the approved catalog to preserve flags, labor splits, and rate semantics
 * absent from the editable workbook. Metadata changes need an explicit adapter.
 */
export function compilePricingWorkbook(input:{workbookId:string;costBook:Values;policy:Values},baseline:PricingSnapshot) {
  const issues:string[]=[];
  if(input.workbookId!==CANONICAL_P5_WORKBOOK) throw new PricingReleaseValidationError(["Select the canonical P5 Cost Book."]);
  if(!head.every((name,i)=>flat(input.costBook[0]?.[i])===name))throw new PricingReleaseValidationError(["Cost Book headers changed. Compare the approved schema before importing."]);
  if(flat(input.policy[2]?.[0])!=="Project class"||flat(input.policy[2]?.[3])!=="Normal net target")throw new PricingReleaseValidationError(["Pricing Policy headers changed."]);
  const schedule = input.policy[26]?.[1];
  const direct = schedule===DIRECT_VERSION || schedule===STOCK_VERSION;
  if (baseline.rules.directPolicy?.version===STOCK_VERSION && schedule!==STOCK_VERSION)
    throw new PricingReleaseValidationError(["Use the saved release for a rollback."]);
  if (!direct && baseline.rules.directPolicy) throw new PricingReleaseValidationError(["Use a stored release for rollback."]);
  const baseByCode=new Map(baseline.lines.map(line=>[line[0],line]));
  const found=new Map<string,PriceBookRow>();
  const fixedCharges:Record<string,number>={};
  for(const [i,row] of input.costBook.slice(1).entries()){
    if(!row.some(present))continue;
    const code=flat(row[0]), base=baseByCode.get(code);
    if(!base){issues.push(`Row ${i+2}: new or unknown cost code must have approved scope flags and cost metadata.`);continue;}
    if(found.has(code)){issues.push(`${code}: duplicate cost code.`);continue;}
    // Unit and cost type decide how a line is priced, so a change there needs the affected
    // pricing paths reviewed first. Division, section and item wording may be edited freely.
    if(flat(base[4])!==flat(row[4])||flat(base[5])!==flat(row[5])){
      issues.push(`${code}: unit or cost type changed. Review the pricing paths that use it first.`);continue;
    }
    const line=base.slice() as PriceBookRow;
    for(const j of [1,2,3]){const text=flat(row[j]);if(!text){issues.push(`${code}: division, section and item are required.`);continue;}line[j]=text;}
    // The three project services are final $125 client rates set by policy. Their book-cost
    // cells are historical conversions and are never read as a price or a cost.
    if(projectServiceCode(code)){
      if (direct && ![10,11,12,13].every(i=>row[i]===125)) issues.push(`${code}: preserve the fixed $125 hourly sell.`);
      found.set(code,line);continue;
    }
    // A fixed selling price line is sold at its K:N amount. Its book-cost cells are historical
    // conversions (the workbook says so on each row), so they are never read as a cost.
    if(baseline.rules.fixedCharges&&(FIXED_CHARGE_CODES as readonly string[]).includes(code)){
      const sells=row.slice(10,14);
      if(flat(row[20])!=="Fixed selling price"||!sells.every(number)||sells.some(v=>v!==sells[0])||!(sells[0] as number>0))
        issues.push(`${code}: a fixed selling price needs one amount across K:N and "Fixed selling price" in the pricing basis column.`);
      else fixedCharges[code]=sells[0] as number;
      found.set(code,line);continue;
    }
    const tiers=row.slice(6,10);
    if(tiers.length!==4||!tiers.every(number)||!number(row[14])){
      issues.push(`${code}: use numeric book-cost and remodel-premium cells, not formatted text.`);continue;
    }
    // K:N are reference selling amounts, never direct cost inputs.
    line[10]=tiers[0];line[11]=tiers[1];line[12]=tiers[2];line[13]=tiers[3];line[14]=row[14];
    found.set(code,line);
  }
  if(found.size!==baseByCode.size)issues.push(`Expected ${baseByCode.size} validated cost codes; found ${found.size}.`);
  const policies={...baseline.rules.jobPolicies};
  const matched=new Set<JobClass>(), labels=new Set<string>();
  const variants:Partial<DirectPolicy["variants"]>={};
  const extra:Record<string,keyof DirectPolicy["variants"]>={
    "New home or detached new-build ADU":"newBuild",
    "High-risk addition or uncertain conversion":"tieIn",
    "Light whole-home remodel":"lightHome",
    "Uncertain ADU conversion":"unverifiedConversion",
    "Rush work":"rush",
  };
  const rows=direct?[...input.policy.slice(3,16),...input.policy.slice(60,62)]:input.policy.slice(3,16);
  for(const row of rows){
    const label=flat(row[0]), name=classLabels[label];
    if (direct) {
      const special=Object.hasOwn(extra,label) ? extra[label] : undefined;
      const protectedScope=name==="protected" || special==="unverifiedConversion" || special==="rush";
      if (row[4] !== (protectedScope?"Yes":"No")) issues.push(`${label}: verify the protected scope flag.`);
      if (special) {
        if (variants[special] || !number(row[1]) || !number(row[3]) || (present(row[6]) && !number(row[6]))) {
          issues.push(`${label}: check the additional project rules.`); continue;
        }
        variants[special]=[row[1],number(row[6])?row[6]:null,row[3]];
        if (name==="protected") labels.add(label);
        continue;
      }
    }
    if(label==="Rush work"){
      if(!number(row[3])||row[3]<.25)issues.push("Rush work must target at least 25% net.");
      continue;
    }
    if(!Object.hasOwn(classLabels,label)||!name||labels.has(label)){issues.push("Missing, unrecognized, or duplicate pricing class.");continue;}
    labels.add(label);
    const gross=row[1],net=row[3], concession=row[6];
    if(!number(net)||(!number(gross)&&name!=="protected")||(present(concession)&&!number(concession))){
      issues.push(`${label}: margin fields must be valid numeric percentages.`);continue;
    }
    const next:ReleasedJobPolicy=[number(gross)?gross:0,number(concession)?concession:null,net];
    if(matched.has(name)&&JSON.stringify(policies[name])!==JSON.stringify(next))issues.push("Protected job rows disagree about their shared rule.");
    policies[name]=next;
    matched.add(name);
  }
  if(matched.size!==Object.keys(baseline.rules.jobPolicies).length||labels.size!==Object.keys(classLabels).length)issues.push("The workbook job class matrix is incomplete.");
  const controls=new Map(input.policy.slice(16).map(row=>[flat(row[0]),row[1]]));
  if(controls.get("Hard net minimum")!==.15||controls.get("P5 project services per person-hour")!==125)issues.push("Keep the approved 15% floor and $125/hr project service rate.");
  for(const [label,codes] of [["Boise Handyman labor per hour",["01-01-01","01-01-02","01-01-03"]],["Handyman half day",["01-01-04"]],["Handyman full day",["01-01-05"]],["Handyman minimum visit",["01-01-07"]],["Approved materials pickup",["01-01-08"]],["P5 project services per person-hour",["01-31-02"]]] as const){
    const control=controls.get(label);
    if(control!==undefined&&codes.some(code=>fixedCharges[code]!==undefined&&fixedCharges[code]!==control))
      issues.push(`${label}: the Pricing Policy value and the Cost Book fixed selling price disagree. Make them the same before publishing.`);
  }
  const rush=input.policy.slice(3,16).find(row=>flat(row[0])==="Rush work")?.[3];
  const owner=input.policy[47]?.[1], overhead=input.policy[48]?.[1], rushCabinet=input.policy[50]?.[1];
  if (direct && (input.policy[47]?.[0]!=="Loaded owner cost per hour" || input.policy[48]?.[0]!=="Overhead share of sales" ||
      input.policy[50]?.[0]!=="Rush cabinet net minimum" || input.policy[54]?.[0]!=="Company operating net target"))
    issues.push("The allocation control labels have moved.");
  if (direct && (!number(owner)||!number(overhead)||!number(rushCabinet)||input.policy[54]?.[1]!==policies["retail-cabinets"][2] ||
      !baseline.rules.fixedCharges || input.policy[15]?.[0]!=="Rush work")) issues.push("Check owner cost, overhead, target and rush controls.");
  if(issues.length)throw new PricingReleaseValidationError(issues.slice(0,70));
  return validatePricingSnapshot({...baseline,lines:baseline.lines.map(line=>found.get(line[0])!),rules:{...baseline.rules,
    jobPolicies:policies,...(baseline.rules.fixedCharges?{fixedCharges}:{}),rushMinNet:number(rush)?rush:baseline.rules.rushMinNet,
    ...(direct?{directPolicy:{version:schedule,ownerUnitCost:owner,remainingOverhead:overhead,variants}}:{}),
    rushCabinetMinNet:direct?rushCabinet:Math.max(number(rush)?rush:baseline.rules.rushMinNet,baseline.rules.rushCabinetMinNet)}});
}
