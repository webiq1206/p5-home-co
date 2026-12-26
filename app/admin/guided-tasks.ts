export type GuideStep = {
  title:string; help:string; action:string; href:string; status?:string; attention?:boolean;
};
export type Guide = {title:string; steps:GuideStep[]};
export const cashPath="/admin/finance/cash-forecast";
export const drawReminder="If a draw hasn’t arrived by the agreed date, pause new work on that job and check the payment terms. Keep unpaid bills on their due dates.";
const step=(title:string,help:string,action:string,href:string):GuideStep=>({title,help,action,href});

// Destinations are the same private pages already available to this staff member.
export function adminGuide(section:string,path:string,finance:boolean,admin:boolean):Guide{
  const lead=step("Who needs a reply?","Start with overdue follow-ups. Open the lead and read the last conversation before calling.","Open leads","/admin/lead-manager");
  const scope=step("Write down the work","Open the right address. Include what the client wants, what’s excluded and any choices still to make.","Open scopes","/scopes");
  const ask=step("Find a P5 answer","Use the task or document name. Check the source and date before you rely on a policy or price.","Search articles","/admin/kb/search");
  const review=step("Can we rely on the numbers?","Start the guided review for bank balances, job budgets and upcoming payments. Each step shows what still needs a check.","Start money review",cashPath+"#guided-review");
  const budget=step("Check each job","Compare the client price and the internal cost for each line. Check missing amounts against the signed estimate.","See budget checks",cashPath+"#job-coverage");
  const bills=step("What needs paying?","Compare due dates and approved bills with the bank. Check for an earlier payment before paying again.","See bills","/admin/finance/bills");
  const timing=step("Will the cash arrive in time?","Check what’s left after bills each day, even when the month ends positive. "+drawReminder,"See monthly cash",cashPath+"#cfo-months");
  const prices=step("Check the current price","Find the matching item and unit in the published price list. Changes to pricing need a separate review.","Open pricing","/admin/pricing");
  if(section==="leads")return {title:"Follow up on a lead",steps:[lead,
    step("Set the next contact","Record the result and who will follow up. Pick a date so the lead comes back when it’s due.","Review leads","/admin/lead-manager"),scope]};
  if(section==="scopes")return {title:"Prepare an estimate",steps:[scope,
    step("Check costs and quantities","Include all trades and P5 time. Confirm allowances and mark unknowns before quoting.","Review the scope","/scopes"),
    ...(admin?[prices]:[ask])]};
  if(section==="kb")return {title:"Find the right instructions",steps:[ask,
    step("Ask a specific question","Include the task and the step you’re on. Check the linked instructions before sending or approving anything.","Ask P5","/admin/kb/ask")]};
  if(section==="pricing"&&admin)return {title:"Review a price",steps:[prices,
    step("Check the unit","Compare the rate, quantity and labor allowance with the job. A price per hour and a flat price give different totals.","Review the scope","/scopes"),
    ...(finance?[budget]:[])]};
  if(finance&&path.startsWith("/admin/growth"))return {title:"Review marketing",steps:[step("Check where leads came from","Compare spend with qualified leads and work sold for the same dates. Count a lead once.","Open growth","/admin/growth"),lead,timing]};
  if(section==="finance"&&finance){
    if(path.startsWith("/admin/finance/health"))return {title:"Check connections",steps:[
      step("Check QuickBooks","Look for the last successful update. If a change is waiting for confirmation, open the original before retrying.","Check activity","/admin/finance/health?tab=activity"),
      step("Check document access","Drive supplies project files. Its connection is separate from QuickBooks. Only an administrator can authorize access.","Check Google Drive","/admin/finance/health#drive"),review]};
    if(/\/finance\/(projects|margins|funding|draws|reports|contracts)/.test(path))return {title:"Review a job",steps:[budget,
      step("Check the next draw","Match the milestone to the work completed. Verify who pays it and when. Count each payment once.","Review payers",cashPath+"#draw-payers"),timing]};
    if(/\/finance\/(vendors|bills|money-run|subcontracts)/.test(path))return {title:"Before paying a bill",steps:[bills,
      step("Check the vendor","Confirm the job, invoice and payment terms. Verify a change of bank details by calling a known contact.","Open vendors","/admin/finance/vendors"),timing]};
    if(path.startsWith("/admin/finance/portal"))return {title:"Check portal access",steps:[
      step("Confirm the recipient","Check the client or vendor, job address and exact email before granting access.","Open portal access","/admin/finance/portal"),
      step("Check the files","Only include files meant for this recipient. Keep internal costs and margin sheets private.","Check Drive","/admin/finance/health#drive")]};
    return {title:"Check P5 finances",steps:[review,
      step("Answer a job question","Choose the job, Shared for the whole business, or Unsure. This records a P5 answer. An administrator reviews any QuickBooks change.","Open quick questions",cashPath+"#book-review"),
      step("Test a decision","Change a date or amount in a what-if. Compare the tightest day and ending cash before changing the plan.","Try a what-if",cashPath+"#what-if")]};
  }
  return {title:"Start your day",steps:[...(finance?[review]:[]),lead,scope,...(finance?[bills]:[]),ask]};
}
