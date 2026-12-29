/** Internal estimate economics for new work. Money inputs are dollars, rates are fractions of revenue. */
import {activePricing} from "./pricingContext.ts";
export const LEGACY_NET_POLICY_VERSION = "P5-NET15-2026-11-24";
export const STANDING_NET_POLICY_VERSION = "P5-STANDING-2026-11-25";
export const NET_POLICY_VERSION = "P5-BID-2026-11-25";
export const isNetPricingVersion = (version?: string) =>
  version === NET_POLICY_VERSION || version === STANDING_NET_POLICY_VERSION || version === LEGACY_NET_POLICY_VERSION;
export const MINIMUM_NET_MARGIN = 0.15;

const HISTORICAL_POLICIES = {
  "builder-cabinets": [0.25, 0.22, 0.25],
  "retail-cabinets": [0.30, 0.27, 0.30],
  "installed-cabinets": [0.32, 0.30, 0.30],
  "same-layout-kitchen": [0.30, 0.28, 0.18],
  "standard-remodel": [0.32, 0.30, 0.18],
  "complex-remodel": [0.35, 0.35, 0.20],
  "short-service": [0.40, 0.35, 0.18],
  "simple-addition": [0.32, 0.30, 0.18],
  "verified-conversion": [0.32, 0.30, 0.18],
  "protected": [0, 0, 0.20],
} as const;
/** Released from the cost book Pricing Policy tab. A null concession floor protects the class.
 * Cabinet nets are the approved reset, owner, 4 December 2026. A published release still wins:
 * releasedJobPolicies() reads the release in scope, and these rows apply only when none is active. */
export const JOB_POLICIES = {
  "builder-cabinets": [0.25, 0.25, 0.18],
  "retail-cabinets": [0.3, 0.3, 0.2],
  "installed-cabinets": [0.32, 0.3, 0.2],
  "same-layout-kitchen": [0.3, 0.28, 0.18],
  "standard-remodel": [0.32, 0.3, 0.18],
  "complex-remodel": [0.35, null, 0.2],
  "short-service": [0.4, 0.35, 0.18],
  "simple-addition": [0.32, 0.3, 0.18],
  "verified-conversion": [0.32, 0.3, 0.18],
  "protected": [0, null, 0.2],
} as const;
export type JobClass = keyof typeof JOB_POLICIES;
type PolicyRow = readonly [gross: number, concessionGross: number | null, net: number];
/** The class schedule of the approved release in scope; the compiled schedule otherwise. */
export function releasedJobPolicies(): Readonly<Record<JobClass, PolicyRow>> {
  return activePricing()?.snapshot.rules.jobPolicies ?? JOB_POLICIES;
}
/** Rush floors of the approved release in scope: all rush work, and rush cabinets. */
export function releasedRushFloors(): { rush: number; rushCabinet: number } {
  const rules = activePricing()?.snapshot.rules;
  return { rush: rules?.rushMinNet ?? 0.25, rushCabinet: rules?.rushCabinetMinNet ?? 0.3 };
}

/** Entered by staff on a new version. Amounts must exclude costs already in direct cost.
 * A lower tier additionally needs all five positive checks. A missing check defaults to target. */
export type ReviewedJobTerms = {
  jobClass: JobClass;
  otherCostDollars: number;
  otherCostRate: number;
  costSource: string;
  approvedSameScopePrice?: number;
  rush?: boolean;
  bundledVisit?: boolean;
  /** account: a builder we verified by company name and contractor registration number (owner, 7 December 2026). */
  builder?: { priorBookedProjects: number; steady: boolean; production?: boolean; dealerCostRef?: string;
    account?: { company: string; registrationNumber: string } };
  ownerConcession?: { netTarget: number; approvedBy: string };
  competitive?: {
    costsVerified: boolean; scopeDefined: boolean; capacityOrRepeat: boolean;
    ownerReturnConfirmed: boolean; cashCovered: boolean;
    reason: string;
  };
};

export function defaultJobClass(service: string, scope: string, risks: readonly string[] = []): JobClass {
  const protectedWork = /second[- ]stor|underpinn|uncertain foundation|major structural|unknown utilit/i.test(scope) ||
    risks.some(risk => ["unknown-utilities","soil-slope","incomplete-plans"].includes(risk));
  if (["new-construction","construction","rush","change-order","addition","adu"].includes(service)) return "protected";
  if (/cabinet/.test(service)) return /install/.test(service) ? "installed-cabinets" : "retail-cabinets";
  if (service === "handyman" || service === "re10") return "short-service";
  if (service === "kitchen") return /same[- ]layout|existing layout|existing footprint|keep.{0,12}layout/i.test(scope) && !protectedWork ? "same-layout-kitchen" : "complex-remodel";
  if (service === "whole-home" || protectedWork || /structural|moving walls|layout chang/i.test(scope)) return "complex-remodel";
  return "standard-remodel";
}

export function validateReviewedTerms(value: ReviewedJobTerms): ReviewedJobTerms {
  if (!value || !Object.hasOwn(JOB_POLICIES, value.jobClass) || !value.costSource?.trim() ||
      !Number.isFinite(value.otherCostDollars) || value.otherCostDollars < 0 ||
      !Number.isFinite(value.otherCostRate) || value.otherCostRate < 0 || value.otherCostRate >= 0.85 ||
      (value.approvedSameScopePrice !== undefined && (!Number.isFinite(value.approvedSameScopePrice) || value.approvedSameScopePrice <= 0))) {
    throw new Error("Document the job class, cost basis and valid nonduplicating expense allocations.");
  }
  if (value.builder) {
    const builder = value.builder;
    const ref = builder.dealerCostRef;
    if (!Number.isSafeInteger(builder.priorBookedProjects) || builder.priorBookedProjects < 0 ||
        typeof builder.steady !== "boolean" ||
        (builder.production !== undefined && typeof builder.production !== "boolean") ||
        (ref !== undefined && (typeof ref !== "string" || ref.length > 160))) {
      throw new Error("Enter the number of distinct prior booked cabinet projects.");
    }
    const account = builder.account;
    if (account !== undefined && (typeof account?.company !== "string" || typeof account.registrationNumber !== "string" ||
        !account.company.trim() || !account.registrationNumber.trim() || account.company.length > 160 || account.registrationNumber.length > 60)) {
      throw new Error("A builder account needs the company name and the contractor registration number.");
    }
  }
  return value;
}

export type QuoteEconomics = {
  jobClass: JobClass; direct: number; otherCostDollars: number; otherCostRate: number;
  fixedSell?: number; protectedPrice?: number; competitive?: ReviewedJobTerms["competitive"];
  bundledVisit?: boolean;
  builder?: ReviewedJobTerms["builder"];
  ownerConcession?: ReviewedJobTerms["ownerConcession"];
  policyVersion?: string;
  minimumNetTarget?: number; minimumGrossTarget?: number;
};

/** One calculation for the numeric estimator and the native Google Sheets formula writer. */
export function bidLimits<T>(direct:T, otherDollars:T, otherRate:T, net:T, gross:T, math:{
  one:T; add:(a:T,b:T)=>T; subtract:(a:T,b:T)=>T; divide:(a:T,b:T)=>T;
}) {
  const {one,add,subtract,divide}=math;
  return {
    net:divide(add(direct,otherDollars),subtract(subtract(one,otherRate),net)),
    gross:divide(direct,subtract(one,gross)),
  };
}
const numericMath = {one:1, add:(a:number,b:number)=>a+b, subtract:(a:number,b:number)=>a-b, divide:(a:number,b:number)=>a/b};

/** Only the release in scope enables direct owner costs. Do not reinterpret old receipts. */
export function directPolicy(version?:string) {
  return version===NET_POLICY_VERSION ? activePricing()?.snapshot.rules.directPolicy : undefined;
}

/** New, non-rush dealer stock supply only. No client-side switch can set the minimum directly. */
export function stockSchedule(version?:string) {
  return directPolicy(version)?.version==="P5-BID-2026-12-29";
}
export type StockLine = { code?: string | null; text:string; cost:number; written:boolean };
export function qualifiedStock(service:string, terms:ReviewedJobTerms | undefined, lines:readonly StockLine[],
  summary:string, version?:string):boolean {
  if (!stockSchedule(version) || service!=="cabinet-product" || terms?.jobClass!=="builder-cabinets" || terms.rush) return false;
  const relationship=terms.builder, proof=terms.competitive;
  if (!relationship?.dealerCostRef?.trim() || !(relationship.steady===true || relationship.production===true ||
      (Number.isSafeInteger(relationship.priorBookedProjects)&&relationship.priorBookedProjects>=2)) ||
      !terms.costSource?.trim() || !proof?.reason?.trim() || proof.costsVerified!==true || proof.scopeDefined!==true ||
      proof.capacityOrRepeat!==true || proof.ownerReturnConfirmed!==true || proof.cashCovered!==true) return false;
  const incompatible = (value:string) => /\b(?:install(?:s|ation|ing|ed)?|custom|remodel(?:ing)?|rush|expedite(?:d)?|demolition|refacing|countertops?|renovat(?:e|ing|ions?)|plumbing|electrical|drywall|framing|flooring|hvac)\b/i.test(
    value.replace(/\b(?:no|without|excludes?) (?:cabinet )?install(?:ation)?\b/gi,""));
  if (incompatible(summary)) return false;
  // A matching prefix alone does not establish that a product exists in this release.
  const catalog=activePricing()?.snapshot.lines;
  let cabinet=false;
  for (const line of lines) {
    const code=line.code?.replace(/^PB-/,"").replace(/-M$/,"")??"";
    if (!catalog?.some(row=>row[0]===code) || !line.written || !Number.isFinite(line.cost) || line.cost<=0 || incompatible(line.text)) return false;
    if (/^(?:12-32-(?!09|10|11)\d\d|12-33-\d\d|12-43-01)$/.test(code)) cabinet=true;
    else if (!/^(?:12-3[458]-\d\d|12-39-0[89])$/.test(code)) return false;
  }
  return cabinet;
}

export function netQuotePrice(input: QuoteEconomics) {
  return priceFromClass(input);
}

function priceFromClass(input: QuoteEconomics, variant?: PolicyRow, verifiedStock=false) {
  const {direct,otherCostDollars,fixedSell=0,protectedPrice=0} = input;
  const model = directPolicy(input.policyVersion??NET_POLICY_VERSION);
  if (model && (input.otherCostRate<0 || otherCostDollars!==0)) throw new Error("Remove duplicate overhead before quoting.");
  const otherCostRate = model ? Math.max(input.otherCostRate,model.remainingOverhead) : input.otherCostRate;
  const amounts = [direct,otherCostDollars,otherCostRate,fixedSell,protectedPrice];
  if (!Object.hasOwn(JOB_POLICIES, input.jobClass) || amounts.some(x=>!Number.isFinite(x)||x<0))
    throw new Error("A valid project class and nonnegative job costs are required.");
  const version = input.policyVersion ?? NET_POLICY_VERSION;
  const legacy = version === LEGACY_NET_POLICY_VERSION;
  const approval=input.competitive;
  const verified = approval?.costsVerified===true && approval.scopeDefined===true &&
    approval.capacityOrRepeat===true && approval.ownerReturnConfirmed===true && approval.cashCovered===true && Boolean(approval.reason?.trim());
  // Builder stock pricing is only available after staff document the order terms.
  // Owner, 4 December 2026: a production builder qualifies from the first bid when a dealer cost is attached.
  const current = version === NET_POLICY_VERSION;
  if (!isNetPricingVersion(version)) throw new Error("Unknown bid pricing version.");
  const relationship = input.builder;
  const firstBid = relationship?.production === true && Boolean(relationship.dealerCostRef?.trim());
  // Owner, 7 December 2026: a builder with a verified account (company name and contractor registration number) qualifies.
  const account = Boolean(relationship?.account?.company?.trim() && relationship.account.registrationNumber?.trim());
  const qualifiedBuilder = verified && (!stockSchedule(version) || verifiedStock) && (!current || relationship?.steady === true || firstBid || account ||
    (Number.isInteger(relationship?.priorBookedProjects) && (relationship?.priorBookedProjects ?? 0) >= 2));
  const jobClass = !legacy && input.jobClass === "builder-cabinets" && !qualifiedBuilder
    ? "retail-cabinets" : input.jobClass;
  const rule: PolicyRow = current ? (variant ?? releasedJobPolicies()[jobClass]) : HISTORICAL_POLICIES[jobClass];
  const normalNet = legacy && jobClass.endsWith("-cabinets") ? 0.18 : rule[2];
  const decision = current ? input.ownerConcession : undefined;
  if (decision && (!verified || !decision.approvedBy?.trim() || rule[1] === null ||
      (jobClass === "short-service" && input.bundledVisit !== true) ||
      !Number.isFinite(decision.netTarget) || decision.netTarget < MINIMUM_NET_MARGIN || decision.netTarget >= (model ? Math.max(normalNet,rule[0]-otherCostRate)-1e-9 : normalNet) ||
      (model && decision.netTarget+otherCostRate+1e-9 < rule[1])))
    throw new Error("This private concession needs an eligible scope, verified terms, a named owner and an allowed net target.");
  const lowerTier = legacy ? jobClass !== "protected" && verified : Boolean(decision);
  const netTarget = Math.max(decision?.netTarget ?? (lowerTier ? MINIMUM_NET_MARGIN : normalNet), input.minimumNetTarget ?? 0);
  const grossTarget = Math.max(lowerTier ? rule[1] ?? rule[0] : rule[0], input.minimumGrossTarget ?? 0);
  if (!Number.isFinite(netTarget)||!Number.isFinite(grossTarget)||otherCostRate+netTarget>=1||grossTarget>=1)
    throw new Error("The selected margins and company cost rate leave no room to cover direct costs.");
  const limits=bidLimits(direct,otherCostDollars,otherCostRate,netTarget,grossTarget,numericMath);
  const price=Math.ceil(Math.max(limits.net,limits.gross,fixedSell,protectedPrice)-1e-8);
  const netProfit=price*(1-otherCostRate)-direct-otherCostDollars;
  return {version,jobClass,lowerTier,netTarget,grossTarget,direct,otherCostDollars,otherCostRate,
    ...(model?{costBasis:"direct-owner" as const}:{}),
    price,netProfit,netMargin:price>0?netProfit/price:0};
}
/** Fractions of sales for costs outside budgeted overhead. A confirmed zero is valid. */
export type NetFinance = { interestRate?:number|null; companyTaxRate?:number|null; netCostSource?:string };
export function residualRate(finance:NetFinance, overhead:number) {
  const rates=[finance.interestRate,finance.companyTaxRate];
  if(rates.some(value=>value!=null && (!Number.isFinite(value)||value<0||value>=1))) throw new Error("Interest and company tax allocations must be between zero and one.");
  return {rate:overhead+(rates[0]??0)+(rates[1]??0), confirmed:rates.every(value=>value!=null)&&Boolean(finance.netCostSource?.trim())};
}
export type NetQuote = ReturnType<typeof netQuotePrice>;

/** Fixed unit prices may produce fractional dollars. Compare the actual cents to both unrounded requirements. */
export function checkFixedQuote(quote:NetQuote,price:number) {
  const netProfit=price*(1-quote.otherCostRate)-quote.direct-quote.otherCostDollars;
  const netMargin=price>0?netProfit/price:0;
  const grossMargin=price>0?(price-quote.direct)/price:0;
  return {meets:price>0 && netMargin+1e-10>=quote.netTarget && grossMargin+1e-10>=quote.grossTarget,
    quote:{...quote,price,netProfit,netMargin}};
}

/** Preserve exact totals by allocating integer cents cumulatively across flexible lines. */
export function allocatePrice(total: number, weights: readonly number[], scale=100): number[] {
  if (!Number.isFinite(total) || total < 0 || weights.some(x=>!Number.isFinite(x)||x<0)) throw new Error("Invalid price allocation.");
  const sum=weights.reduce((a,b)=>a+b,0);
  if (!sum) return weights.map(()=>0);
  let cumulative=0, previous=0;
  return weights.map(weight=>{
    cumulative+=weight;
    const through=Math.round(Math.round(total*scale)*cumulative/sum);
    const part=(through-previous)/scale;
    previous=through;
    return part;
  });
}

export function quoteForScope(service:string,scope:string,risks:readonly string[],direct:number,rate:number,
  fixedSell:number,oldPrice:number,terms?:ReviewedJobTerms,requestedNet?:number,policyVersion=NET_POLICY_VERSION,stockLines:readonly StockLine[]=[]) {
  const reviewed=terms?validateReviewedTerms(terms):undefined;
  const model = directPolicy(policyVersion);
  let jobClass=reviewed?.jobClass??defaultJobClass(service,scope,risks);
  // A review can confirm a simple tie-in or verified conversion, but can never
  // reclassify a new home, second story or detached new build as discounted work.
  const validClasses: Record<string, readonly JobClass[]> = {
    "cabinet-product":["builder-cabinets","retail-cabinets"], "cabinet-install":["installed-cabinets"],
    kitchen:["same-layout-kitchen","complex-remodel"], bathroom:["standard-remodel","complex-remodel"],
    remodel:["standard-remodel","complex-remodel"], "whole-home":model?["complex-remodel","standard-remodel"]:["complex-remodel"],
    handyman:["short-service"], re10:["short-service"], addition:["simple-addition","protected"], adu:["verified-conversion","protected"]
  };
  if (reviewed && !(validClasses[service]??["protected"]).includes(jobClass)) throw new Error("The reviewed job class does not match the service.");
  if (["new-construction","construction","rush","change-order"].includes(service) ||
      (["addition","adu"].includes(service) && (/second[- ]stor|detached|underpinn|uncertain foundation|unknown utilit|major structural|complex tie[- ]in/i.test(scope) || risks.some(r=>["unknown-utilities","soil-slope","incomplete-plans"].includes(r))))) jobClass="protected";
  // Only ignore explicit, complete exclusions in the new schedule. They do not
  // authorize a lower class, and the rest of the scope still controls.
  const currentKitchen = service==="kitchen" && stockSchedule(policyVersion);
  const workScope = currentKitchen
    ? scope.replace(/(^|[,;:.!\n]|\bwith\b)\s*no\s+(?:layout changes?|structural changes?|moving walls)\b(?=\s*(?:[,;:.!\n]|$))/gi, "$1")
    : scope;
  const structuralKitchen = service==="kitchen" && /structural|moving walls|load[- ]bearing|relocat(?:e|ing) (?:the )?(?:plumbing|utilities)/i.test(workScope);
  if (structuralKitchen) jobClass="complex-remodel";
  if (model) {
    if (reviewed && (reviewed.otherCostDollars!==0 || Math.abs(reviewed.otherCostRate-rate)>1e-9)) {
      throw new Error("Use the released residual rate once. Remove historical overhead and document any other direct costs in the estimate.");
    }
    const complex=(currentKitchen && structuralKitchen) ||
      /second[- ]stor|underpinn|major structural|moving walls|load[- ]bearing|layout chang|complex tie[- ]in|unknown utilit|new layout|relocate fixtures/i.test(workScope) ||
      risks.some(r=>["unknown-utilities","soil-slope","incomplete-plans"].includes(r));
    const stockCandidate=stockSchedule(policyVersion) && jobClass==="builder-cabinets";
    const rushText=(text:string)=>/\b(?:rush|expedite(?:d)?)\b/i.test(text);
    const rushed=service==="rush"||reviewed?.rush===true||(stockCandidate && (rushText(scope) || stockLines.some(line=>rushText(line.text))));
    if (stockCandidate && !rushed && /\binstall(?:ation|ed|ing|s)?\b/i.test(scope.replace(/\b(?:no|without|excludes?) (?:cabinet )?install(?:ation)?\b/gi,"")))
      throw new Error("Use the installed cabinet class for installation work.");
    const cabinet=service.startsWith("cabinet")||(service==="rush" && /cabinet|built[- ]in/i.test(scope));
    if (rushed && reviewed?.ownerConcession) throw new Error("No owner concession on rush work.");
    if (complex && ["whole-home","remodel","bathroom","kitchen"].includes(service)) jobClass="complex-remodel";
    if (!reviewed && service==="kitchen" && !complex && /(?:kitchen refresh|kitchen remodel.{0,160}\brefresh\b)/i.test(scope)) jobClass="same-layout-kitchen";
    const light=service==="whole-home" && jobClass==="standard-remodel";
    const newBuild=["new-construction","construction"].includes(service) ||
      (service==="adu" && /detached|new[- ]build/i.test(scope) && !/conversion|convert|existing/i.test(scope));
    if (newBuild) jobClass="protected";
    const variants=model.variants;
    const variant=light?variants.lightHome:newBuild?variants.newBuild:
      jobClass==="protected" && service==="addition"?variants.tieIn:
      jobClass==="protected" && service==="adu"?variants.unverifiedConversion:undefined;
    const protectedJob=rushed||jobClass==="protected";
    if (protectedJob && reviewed?.ownerConcession && !reviewed.approvedSameScopePrice)
      throw new Error("Verify the protected same-scope price before requesting a concession.");
    return priceFromClass({policyVersion,jobClass:protectedJob?"protected":jobClass,direct,
      otherCostDollars:0,otherCostRate:rate,fixedSell,
      protectedPrice:Math.max(reviewed?.approvedSameScopePrice??0,protectedJob?oldPrice:0),
      builder:reviewed?.builder,bundledVisit:reviewed?.bundledVisit,
      ownerConcession:reviewed?.ownerConcession,competitive:reviewed?.competitive,
      minimumGrossTarget:rushed?Math.max(variants.rush[0],releasedJobPolicies()[jobClass][0]):0,
      minimumNetTarget:Math.max(requestedNet??0,rushed?(cabinet?releasedRushFloors().rushCabinet:releasedRushFloors().rush):0)
    },rushed?variants.rush:variant,!rushed && qualifiedStock(service,reviewed,stockLines,scope,policyVersion));
  }
  const rush = policyVersion === NET_POLICY_VERSION && reviewed?.rush === true;
  const rushCabinet = rush && (service.startsWith("cabinet") || (service === "rush" && /cabinet|built[- ]in/i.test(scope)));
  if (rush) jobClass="protected";
  return netQuotePrice({policyVersion,jobClass,direct,otherCostDollars:reviewed?.otherCostDollars??0,
    otherCostRate:reviewed?.otherCostRate??rate,fixedSell,
    protectedPrice:Math.max(reviewed?.approvedSameScopePrice??0,jobClass==="protected"?oldPrice:0),
    builder:reviewed?.builder,bundledVisit:reviewed?.bundledVisit,ownerConcession:reviewed?.ownerConcession,
    competitive:reviewed?.competitive,minimumNetTarget:Math.max(requestedNet??0,rushCabinet?releasedRushFloors().rushCabinet:(service==="rush" || rush)?releasedRushFloors().rush:0)});
}

/** The book retains historic back-solved costs. Never present those as actual wages. */
export function fixedBookCharge(rawCode:string): {price:number;hours?:number;zeroDirect?:boolean;visitMinimum?:boolean}|undefined {
  const code=rawCode.replace(/^PB-/,"");
  const shape=FIXED_CHARGES[code];
  if(!shape) return undefined;
  // The amount comes from the approved release; what kind of charge it is stays a rule of the engine.
  const released=activePricing()?.snapshot.rules.fixedCharges?.[code];
  return {...shape,price:released??shape.price};
}
/** Compiled fixed selling prices, as released from the cost book on 25 November 2026. */
export const FIXED_CHARGES:Readonly<Record<string,{price:number;hours?:number;zeroDirect?:boolean;visitMinimum?:boolean}>>={
  "01-01-01":{price:95,hours:1},"01-01-02":{price:95,hours:1},"01-01-03":{price:95,hours:1},
  "01-01-04":{price:380,hours:4},"01-01-05":{price:760,hours:8},
  "01-01-07":{price:135,zeroDirect:true,visitMinimum:true},"01-01-08":{price:50,zeroDirect:true},
  // Owner, 29 November 2026: an hourly superintendent is the same fixed $125 an hour as the project services.
  "01-31-02":{price:125,hours:1},
};
/** The one-visit minimum and the all-in handyman hour of the release in scope. */
export const releasedVisitMinimum=():number=>fixedBookCharge("01-01-07")!.price;
export const releasedHandymanHour=():number=>fixedBookCharge("01-01-01")!.price;
/** The final hourly price of project management, administration and accounting in the release in scope. */
export const releasedProjectServiceRate=():number=>activePricing()?.snapshot.rules.projectServices[0]?.rate??125;

/** Credit other fixed charges against the dispatch minimum before flexible scope is priced. */
export function creditVisitMinimum(amounts: (number | undefined)[], minimumIndexes: number[]) {
  if (!minimumIndexes.length) return;
  const charges = minimumIndexes.map(index => amounts[index] ?? 0);
  const totalMinimum = charges.reduce((sum, amount) => sum + amount, 0);
  const allFixed = amounts.reduce<number>((sum, amount) => sum + (amount ?? 0), 0);
  const balance = Math.max(0, totalMinimum - (allFixed - totalMinimum));
  const shares = allocatePrice(balance, charges);
  minimumIndexes.forEach((index, position) => { amounts[index] = shares[position]; });
}
