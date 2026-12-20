/** Staff workflow only. No pricing, billing or authorization side effects. */
export const services = {
  handyman: ["Handyman", "List each repair, access constraints, parts and completion photos."],
  re10: ["Inspection repairs", "Match report item numbers, exclusions, deadlines and proof of completion."],
  "cabinet-product": ["Cabinet supply", "Confirm field dimensions, door style, finish, appliance specs, approved order and delivery."],
  "cabinet-install": ["Cabinet installation", "Verify wall runs, diagonals, utility locations, fillers, clearances and leveling."],
  kitchen: ["Kitchen", "Measure openings, appliances and work zones. Record utility and ventilation changes."],
  bathroom: ["Bathroom", "Record wet zones, drain locations, waterproofing scope, fixtures and tile selections."],
  remodel: ["Other remodel", "Separate retained and replaced work. Note protection, access and trade dependencies."],
  "whole-home": ["Whole home", "Survey every room and system. Document demolition, phasing and occupancy."],
  addition: ["Addition", "Confirm footprint, tie-ins, structure, utilities and plan revisions."],
  adu: ["ADU", "Document the site, access, utility capacity, unit separation and approval path."],
  "new-construction": ["New construction", "Confirm survey, utilities, plans, engineering, site work and lender conditions."],
  design: ["Paid preconstruction", "Define the phase, spending authority, hourly terms and expected deliverables."],
} as const;
export type Service = keyof typeof services;
export type Options = {service: Service; complex: boolean; design: boolean; permits: boolean};
export type Origin = {kind:"lead"|"job"; id:number};
export type Step = {title:string; owner:string; checks:string[]; tab?:string};
export function validHouzz(id:string) {
  return id==="" || /^[1-9][0-9]{0,14}$/.test(id);
}
export function validService(value:unknown): value is Service {
  return typeof value==="string" && Object.hasOwn(services,value);
}
export function allowed(role:string, kind:string, assigned:boolean, all:boolean) {
  if (kind==="job") return role==="administrator" || role==="manager";
  return kind==="lead" && (assigned || all);
}
export function plan(o:Options): Step[] {
  const s=o.service, pre=s==="design", cabinet=s.startsWith("cabinet-");
  const major=["whole-home","addition","adu","new-construction"].includes(s);
  const full=major || o.complex;
  const design=full || pre || cabinet || o.design || s==="kitchen" || s==="bathroom";
  const checks=(...items:(string|false)[])=>items.filter((i):i is string=>typeof i==="string");
  const stages:Step[]=[
    {title:"Walk the site",owner:"Field lead",tab:"record",checks:[
      "Confirm the client, decision makers, site, brand, target budget and timing.",
      services[s][1],"Save measurements with units, notes and permitted media in the correct scope. Record any unavailable items."]},
    {title:"Review the scope",owner:"Estimator",tab:"scope",checks:[
      "Review recordings and files. Separate included work, exclusions, allowances and alternatives.",
      "Resolve missing information or document who will confirm it and when. Do not price an unresolved item as zero."]},
    {title:"Review pricing",owner:"Estimator and manager",tab:"pricing",checks:checks(
      "Use current P5 pricing. Review quantities, trade codes, labor and written quotes. Count each assembly once.",
      pre?"Check the fee basis, hours, cap, outside-cost approvals and advance applications.":"Verify internal costs and margin against the approved target. Document exceptions before release.",
      full && "Review phasing, allowances, risk and alternate bids with a second reviewer.")},
    {title:"Confirm approval",owner:"Sales lead",tab:"estimate",checks:[
      "Review the correct branded version, recipients and terms. Check for an existing estimate before any send.",
      "Record approval evidence for this scope. Stop follow-ups on reply, refusal or signature."]},
    ...(design?[{title:"Confirm design",owner:"Designer",tab:"details",checks:checks(
      "Confirm signed design authority and required funds before paid design work.",
      "Document approved plans, selections and revisions. Include 2D or 3D views where needed.",
      cabinet && "Confirm final dimensions and client-approved shop drawings before ordering.")}]:[]),
    {title:pre?"Confirm phase limits":"Verify agreement and funds",owner:"Manager and accounting",checks:[
      pre?"Confirm the signed phase agreement, remaining authority and credit terms. Do not release construction.":"Verify signed terms and the approved payment schedule. Check lender and other release conditions.",
      "Match cleared funds to the job or document the approved exception. Check the deposit has only been recorded once."]},
    {title:"Verify project setup",owner:"Project manager",tab:"project",checks:[
      "Match the lead, scope, Houzz job and QuickBooks project. Resolve duplicate IDs before activating.",
      "Check approved internal budget, cost codes, responsibilities and private file access. Verify client visibility separately."]},
    {title:pre?"Track authorized design":"Coordinate work",owner:"Project manager",checks:checks(
      pre?"Track approved owner time, consultants and deliverables within this phase.":"Review schedule, owners, purchase orders, trade documents, progress photos and actual time.",
      !pre && (major||o.permits) && "Verify required approvals and inspection dates before affected work.",
      full && !pre && "Check dependencies, long-lead purchases, inspections and milestone evidence.")},
    {title:full?"Review draws and changes":"Check billing and changes",owner:"Project manager and accounting",checks:[
      "Confirm written approval for each change before affected work. Reconcile cost, client amount and schedule.",
      "Match completed milestones to a single invoice, credits and prior receipts. Hold disputed or unearned amounts."]},
    {title:"Close the scope",owner:"Manager and accounting",checks:[
      pre?"Deliver the phase record and reconcile unused funds. Require separate authority for the build.":"Confirm final inspection, punch items, sign-off, warranty records and review eligibility.",
      "Match final receipts, fees, transfers and open bills. Verify actual job margin and archive the approved documents."]},
  ];
  return stages;
}
export type Progress = {step:number; version:number};
export function nextStep(opts:Options, current:Progress, version:number, advanced:boolean, checks:string[], manager:boolean, evidence:string) {
  const stages=plan(opts), step=stages[current.step];
  if(version!==current.version || !step) throw Error("stale");
  if(current.step>=2 && !manager) throw Error("manager");
  if(!advanced) return current.step;
  if(!evidence.trim() || checks.length!==step.checks.length || step.checks.some((_,i)=>!checks.includes(String(i)))) throw Error("missing");
  return current.step+1;
}
export function sourceKey(origin:Origin, scope:number|null) {
  if (!["lead","job"].includes(origin.kind) || !Number.isSafeInteger(origin.id) || origin.id<=0) throw Error("origin");
  if(scope!==null && (!Number.isSafeInteger(scope)||scope<=0)) throw Error("scope");
  return scope!==null ? "scope:"+scope : origin.kind+":"+origin.id;
}
