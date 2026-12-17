import { OWNER_PAY_ACCOUNT, PAYROLL_ACCOUNT } from "../../../lib/finance/position.ts";

export type Allowance = {kind:string; amount:number};
export const costName = (kind:string) => ({
  Advertising:"Marketing & advertising", Subscription:"Subscriptions", Payroll:"Payroll",
  "Payroll tax":"Payroll taxes", Benefits:"Employee benefits", Overhead:"Other overhead",
  "Project cost":"Remaining job costs", "Purchase order":"Open purchase orders"
} as Record<string,string>)[kind] ?? kind;

export function expenseKind(name:string) {
  if (/payroll.*tax|employment tax|fica|futa|suta|unemployment tax/i.test(name)) return "Payroll tax";
  if (/employee benefit|health insurance|workers.?comp|401.?k|retirement|dental insurance/i.test(name)) return "Benefits";
  if (OWNER_PAY_ACCOUNT.test(name)) return "Owner pay";
  if (/payroll (processing|service|fee)/i.test(name)) return "Overhead";
  if (PAYROLL_ACCOUNT.test(name)) return "Payroll";
  if (/market|advertis|lead gen|\bads?\b|promot|sponsor|seo\b|ppc\b/i.test(name)) return "Advertising";
  if (/subscri|software|saas|hosting|licenses? .*software|cloud service|membership/i.test(name)) return "Subscription";
  if (/insurance/i.test(name)) return "Insurance";
  if (/rent|lease|utilit|phone|internet/i.test(name)) return "Facilities";
  if (/fuel|gasoline|vehicle|mileage|auto expense/i.test(name)) return "Vehicle";
  if (/bank charge|merchant fee|processing fee|bank fee/i.test(name)) return "Fees";
  return "Overhead";
}

// Reconcile to the company total in cents. A credit can reduce a category, but
// cannot create a new cash receipt. COGS and job margins never enter this pool.
export function splitExpenses(accounts:{group:string;name:string;monthly:number}[],burn:number,ownerOutside:number) {
  const groups=new Map<string,number>();
  for(const a of accounts){
    if(a.group!=="Expenses")continue;
    const kind=expenseKind(a.name);
    groups.set(kind,(groups.get(kind)??0)+Math.round(a.monthly*100));
  }
  const owner=Math.max(0,Math.min(burn,ownerOutside));
  const available=Math.max(0,burn-owner);
  let total=0,allocated=0;
  for(const amount of groups.values())total+=Math.max(0,amount);
  const result:Allowance[]=[];
  let running=0;
  for(const [kind,value] of groups){
    running+=Math.max(0,value);
    const next=total>available?Math.round(running/total*available):running;
    const amount=next-allocated;
    if(amount)result.push({kind,amount});
    allocated=next;
  }
  for(const [kind,amount] of [["Overhead",available-allocated],["Owner pay",owner]] as const){
    if(!amount)continue;
    const existing=result.find(v=>v.kind===kind);
    if(existing)existing.amount+=amount;
    else result.push({kind,amount});
  }
  return result;
}
