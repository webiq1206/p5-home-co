// All money crossing the Finance boundary is in integer cents. Evidence amounts
// describe parts of the budget. Never sum them into the forecast again.
export type SheetLine = {
  row: number;
  // Only original estimate rows carry a source line ID. Empty means the
  // source ID was missing, while changes and unused divisions have no ID.
  lineId?: string;
  division: string;
  scope?: string;
  price: number;
  budget: number;
  profit: number;
  labor: number;
  // Some budgets contain a project-wide allowance, with no line split.
  unallocatedLabor?: boolean;
  basis: string;
  paid: number | null;
  committed: number | null;
  quote: number | null;
  source: string;
  review: string;
  flag: string;
};
export type SheetTotals = {price: number; budget: number; profit: number; labor: number; toP5: number};
export type SheetDraw = {
  row: number; date: string | null; amount: number; received: number; balance: number;
  milestone: string; status: string;
};
export type SheetJob = {
  number: string; tabId: number; lines: SheetLine[]; totals: SheetTotals | null;
  project?: string;
  planKind?: "fixed" | "lender" | "advance" | "approved";
  phaseTotals?: {garage:SheetTotals;house:SheetTotals};
  estimateNumbers?: string[];
  price?: number | null; received?: number | null; remaining?: number | null;
  draws?: SheetDraw[]; drawIssue?: string; pricingIssue?: string;
};
export type ProjectSheet = {url: string; readAt: string; jobs: SheetJob[]};
type Register = import("./job-register.ts").Register;
type JobCosts = Pick<import("./model.ts").Job,"id"|"uniqueCustomer"|"costLines">;

// Use only an unambiguous estimate number on a uniquely linked project.
// An internal transaction ID or a matching name is never a substitute.
export function matchedBudgets(sheet: ProjectSheet, register: Register, jobIds: number[]) {
  const matched = new Map<number,SheetJob[]>();
  for (const tab of sheet.jobs) {
    // Both phases share one job. Never attach their combined
    // price to unrelated jobs, even if one of the two estimates matches.
    const numbers = tab.estimateNumbers ?? [tab.number];
    const matches = numbers.map(number => {
      if (sheet.jobs.filter(other => (other.estimateNumbers ?? [other.number]).includes(number)).length !== 1) return null;
      const docs = register.documents.filter(d => d.kind === "Estimate" && d.number === number);
      const doc = docs[0];
      if (docs.length !== 1 || doc.unreliableNumber || doc.problem || doc.job == null ||
          !["Accepted","Closed","Pending"].includes(doc.status) || jobIds.filter(id => id === doc.job).length !== 1) return null;
      return doc.job;
    });
    const id = matches[0];
    if (id != null && matches.every(match => match === id)) matched.set(id,[...(matched.get(id) ?? []),tab]);
  }
  return matched;
}

// Read the working budget attached to a QuickBooks estimate line. It may
// include local overrides, so never present it as the original QBO cost.
export function compareBudget(tab: SheetJob, job: JobCosts, register: Register | undefined, current: boolean) {
  const rows = tab.lines.filter(l=>l.lineId !== undefined && l.price>0);
  const differences: {line: SheetLine; budget: number}[] = [];
  let compared=0;
  const docs=register?.documents.filter(d=>d.kind==="Estimate" && d.number===tab.number) ?? [];
  const doc=docs[0];
  if (current && job.uniqueCustomer && docs.length===1 && doc.id && doc.job===job.id &&
      !doc.unreliableNumber && !doc.problem && ["Accepted","Closed"].includes(doc.status)) {
    const costs=job.costLines?.filter(c=>c.docId===doc.id) ?? [];
    for (const line of rows) {
      if (!line.lineId || tab.lines.filter(l=>l.lineId===line.lineId).length!==1) continue;
      const candidates=costs.filter(c=>c.lineId===line.lineId);
      const cost=candidates[0];
      const division=/^Div (\d{2})\b/.exec(line.division)?.[1];
      if (candidates.length!==1 || !division || cost.division!==division || cost.price!==line.price ||
          cost.budget===null || !Number.isSafeInteger(cost.budget) || cost.budget<0) continue;
      compared++;
      if (cost.budget!==line.budget) differences.push({line,budget:cost.budget});
    }
  }
  return {compared, count:rows.length, differences};
}

export function lineStatus(line: SheetLine) {
  if (line.price < 0 && line.budget === 0) return "Credit";
  if (line.profit < 0) return "Loss";
  return line.flag && line.flag !== "Credit" && line.flag !== "Loss" ? line.flag : "Review";
}

export function divisionReview(lines: SheetLine[]) {
  const groups = new Map<string,SheetLine[]>();
  for (const line of lines) {
    const group = groups.get(line.division) ?? [];
    group.push(line);
    groups.set(line.division,group);
  }
  const severity = (line: SheetLine) => {
    const flag = lineStatus(line);
    return flag === "Loss" ? 0 : flag === "Checked" || flag === "Credit" ? 3 : flag === "Review" ? 2 : 1;
  };
  const byRisk = (a: SheetLine, b: SheetLine) =>
    severity(a)-severity(b) || (severity(a)===0 ? a.profit-b.profit : a.row-b.row);
  const divisions = [...groups].map(([name,rows]) => ({
    name, rows:rows.sort(byRisk), profit:rows.reduce((sum,line)=>sum+line.profit,0),
  })).sort((a,b)=>byRisk(a.rows[0],b.rows[0]));
  const losses = lines.filter(l=>severity(l)===0).length;
  const review = lines.filter(l=>severity(l)<3).length;
  return {divisions, losses, review};
}
export type ProjectTab = {title: string; sheetId: number; index: number; hidden?: boolean};
type Grid = unknown[][];

function check(ok: unknown): asserts ok {
  if (!ok) throw Error("Check the project budget sheet.");
}
const blank = (value: unknown) => value == null || value === "";
function text(value: unknown): string {
  if (blank(value)) return "";
  check(typeof value === "string" && value.length <= 1500 && !/^#(REF!|N\/A|VALUE!|DIV\/0!|NAME\?|NUM!|ERROR!|NULL!)/.test(value.trim()));
  return value.trim();
}
function cents(value: unknown): number {
  check(typeof value === "number" && Number.isFinite(value));
  const result = Math.round(value * 100);
  check(Math.abs(result) <= 100_000_000_000 && Math.abs(value * 100 - result) < 0.0001);
  return result;
}
function cost(value: unknown) {
  if (blank(value)) return null;
  const amount = cents(value);
  check(amount >= 0);
  return amount;
}

export function projectRanges(tabs: ProjectTab[]) {
  check((tabs.length === 3 || tabs.length === 4) && new Set(tabs.map(tab => tab.sheetId)).size === tabs.length);
  const labels = tabs.map(tab => {
    check(Number.isSafeInteger(tab.sheetId) && tab.sheetId >= 0 && tab.title.length > 0 && !tab.hidden);
    return "'" + tab.title.replaceAll("'", "''") + "'!";
  });
  const original = [labels[0]+"A3:Z41", labels[1]+"A3:Z41", labels[2]+"B42", labels[2]+"D1590:I1606"];
  if (tabs.length === 3) return original;
  return [...original, labels[0]+"B45:G51", labels[1]+"B43:G58", labels[2]+"B1564:G1581",
    labels[3]+"B3:I60", labels[2]+"B6:N32", labels[2]+"B48:N1559"];
}

const header = [
  "Division or item", "Internal budget", "Client price", "Est. profit", "Profit margin",
  "Office in budget", "Other P5 labor in budget", "All P5 labor", "Labor %", "Total to P5",
  "Total to P5 %", "Scope of work",
];
const evidence = ["Cost basis", "Paid", "Committed", "Quote", "Source", "Review notes", "Check", "QBO budget", "Review"];
const flags = new Set(["", "Review", "Checked", "Loss", "Over budget", "Missing amount", "Check labor",
  "Add source", "Credit", "Check paid", "Check quote", "Check commitment"]);
const keys = ["price", "budget", "profit", "labor", "toP5"] as const;
function totals(r: unknown[]): SheetTotals {
  const budget = cents(r[3]), price = cents(r[4]), profit = cents(r[5]);
  const labor = cents(r[9]), toP5 = cents(r[11]);
  const embedded = (cost(r[7]) ?? 0) + (cost(r[8]) ?? 0);
  check(embedded <= budget && embedded <= labor && toP5 === profit + labor && toP5 === price - budget + embedded);
  return {budget, price, profit, labor, toP5};
}

function regularJob(grid: Grid, tabId: number): SheetJob {
  const row = (n: number) => grid[n-3] ?? [];
  const number = /^QuickBooks estimate #([0-9]+)$/.exec(text(row(3)[2]))?.[1];
  check(number);
  check(header.every((s,i) => text(row(6)[i+2]).replace(/\s+/g," ") === s));
  check(evidence.every((s,i) => text(row(6)[i+17]) === s));
  const change = text(row(41)[2]) === "Working total";
  const end = change ? 41 : 39;
  const additions=text(row(change ? 38 : 30)[2]).replace(/\s+/g," ");
  check(text(row(end)[2]) === "Working total" && ["Unused QuickBooks divisions","+ Add optional work"].includes(additions));
  const lines: SheetLine[] = [];
  for (let n = 7; n < end; n++) {
    // Exclude the subtotal, repeated headers and blank separators.
    if (change ? (n === 33 || n >= 35 && n <= 38) : n >= 28 && n <= 30) continue;
    const r = row(n);
    if (n > (change ? 34 : 27) && [3,4,5,7,8,9,11,18,19,20].every(k => blank(r[k]))) continue;
    const division = text(r[2]);
    const {budget, price, profit, labor} = totals(r);
    const basis = text(r[17]), flag = text(r[23]);
    check(division && flags.has(flag) && ["", "Actual", "Committed", "Quoted", "Estimated"].includes(basis));
    check(["", "Open", "Checked"].includes(text(r[25])));
    if (!blank(r[24])) cents(r[24]);
    const lineId = n <= (change ? 32 : 27) && /^\d+$/.test(String(r[1])) ? String(r[1]) : "";
    lines.push({row:n, ...(n <= (change ? 32 : 27) ? {lineId} : {}), division, scope:text(r[13]), budget, price, profit, labor, basis,
      paid:cost(r[18]), committed:cost(r[19]), quote:cost(r[20]), source:text(r[21]), review:text(r[22]), flag});
  }
  const sum = totals(row(end));
  for (const k of keys) {
    check(lines.reduce((acc,line) => acc + (k === "toP5" ? line.profit + line.labor : line[k]), 0) === sum[k]);
  }
  return {number, tabId, lines, totals:sum};
}

// Two separate estimating methods. Only show the combined result when one
// method covers both phases and each phase reconciles. A blank plan isn't zero.
function phaseTotals(grid: Grid) {
  const methods = [0,3].filter(start => grid.some(row => row.slice(start,start+3).some(v => !blank(v))));
  if (methods.length !== 1) return null;
  const cols = [0,1,2].map(i => methods[0] + i);
  if (!cols.every(c => grid[16]?.[c] === "Balanced")) return null;
  const values = cols.map(c => {
    const at = (r: number) => cents(grid[r-1590][c]);
    const price = at(1590), budget = at(1591), labor = at(1599), profit = at(1601), toP5 = at(1603);
    const embedded=at(1592)+at(1593);
    check(price >= 0 && budget >= 0 && labor >= 0 && profit + labor === toP5);
    check(at(1592)>=0 && at(1593)>=0 && embedded<=labor && embedded<=budget);
    check(price - at(1600) === profit && price - budget + embedded === toP5);
    return {price, budget, profit, labor, toP5};
  });
  check(keys.every(key => values[0][key] + values[1][key] === values[2][key]));
  return {garage:values[0],house:values[1],combined:values[2],byDivision:methods[0]===0};
}

function phaseIssue(grid: Grid, label: unknown) {
  if (label==="Preliminary plan") return "Preliminary price. Garage and house budgets are pending.";
  if (label==="Choose one estimate") return "Choose division or itemized pricing for both phases.";
  const ready=(i:number)=>grid[16]?.[i]==="Balanced" || grid[16]?.[i+3]==="Balanced";
  if (ready(0) && !ready(1)) return "Complete the house budget and price. The garage is balanced.";
  if (!ready(0) && ready(1)) return "Complete the garage budget and price. The house is balanced.";
  return "Complete both phases using one pricing method.";
}

// Sheets dates are local calendar days, not UTC timestamps. Convert a whole
// serial day without applying the web server's or the visitor's time zone.
function calendarDay(cell: unknown) {
  if (blank(cell)) return null;
  check(typeof cell==="number" && Number.isInteger(cell) && cell>=36526 && cell<=73415);
  return new Date(Date.UTC(1899,11,30)+cell*86400000).toISOString().slice(0,10);
}

function readDraws(job: SheetJob, table: Grid, start: number, count: number) {
  const header = ["Status","Milestone","Draw date","Draw amount","Received","Draw balance"];
  const draws: SheetDraw[] = [];
  job.received = null;
  job.remaining = null;
  job.draws = draws;
  try {
    check(header.every((label,c)=>table[0]?.[c]===label));
    const total = table[count+1];
    check(total?.[1] === (job.planKind==="approved" ? "Full project" : "Scheduled draws"));
    for (let i=1;i<=count;i++) {
      const r = table[i];
      const amount=cost(r[3]), received=cost(r[4]) ?? 0, balance=cost(r[5]);
      const milestone=text(r[1]), date=calendarDay(r[2]);
      check(milestone && amount!==null && balance!==null && amount-received===balance);
      // Derive status from the amounts. A date entered on a paid row
      // describes existing receipts and must never generate another draw.
      const status = !amount ? "No draw" : !balance ? "Paid" : received ? "Partial" : date ? "Planned" : "Undated";
      draws.push({row:start+i,date,amount,received,balance,milestone,status});
    }
    const sum = (key:"amount"|"received"|"balance")=>draws.reduce((n,r)=>n+r[key],0);
    const received=sum("received"), amount=sum("amount"), remaining=sum("balance");
    check(amount===cents(total[3]) && received===cents(total[4]) && remaining===cents(total[5]));
    job.received=received;
    job.remaining=job.price==null ? null : job.price-received;
    if (job.price==null || job.price!==amount || (job.planKind!=="approved" && amount!==cost(table[count+2]?.[3]))) {
      job.drawIssue = "Check the draw total against the client price.";
    }
  } catch {
    // Do not expose a partial schedule as a valid one, even for one refresh.
    job.draws=[];
    job.drawIssue="Check the draw amounts, dates and receipts in the sheet.";
  }
}

function phasePricing(job: SheetJob, data: Grid) {
  const row=(n:number)=>data[n-3] ?? [];
  check(["Phase","Scope","Internal budget","Client price","Est. profit","Margin","Pricing review"].every((s,c)=>row(6)[c]===s));
  const lines: SheetLine[]=[];
  const paid=cost(row(47)[4]);
  for (let n=7;n<=25;n++) {
    if (n===13 || n===20) continue;
    const r=row(n), division=text(r[0]), scope=text(r[1]), flag=text(r[6]);
    const budget=cost(r[2]), price=cents(r[3]), profit=cents(r[4]);
    check(division===(n<13?"Phase 1":n<20?"Phase 2":"Fixtures") && scope && budget!==null && profit===price-budget);
    check(["","Review","Checked"].includes(flag));
    lines.push({row:n,division,scope,budget,price,profit,labor:0,unallocatedLabor:true,basis:"Estimated",
      paid:n===8?paid:null,committed:null,quote:null,source:"Working proposal",review:text(r[7]),flag:flag||"Review"});
  }
  const budget=cents(row(27)[2]),price=cents(row(27)[3]),profit=cents(row(27)[4]);
  const labor=cents(row(46)[4]),toP5=cents(row(49)[4]);
  check((["budget","price","profit"] as const).every((key,i)=>lines.reduce((sum,r)=>sum+r[key],0)===cents(row(27)[i+2])));
  check(labor>=0 && labor<=budget && toP5===profit+labor && price===job.price);
  job.totals={price,budget,profit,labor,toP5};
  job.lines=lines;
}

function constructionLines(summary: Grid, itemized: Grid, split: NonNullable<ReturnType<typeof phaseTotals>>) {
  // Use detail rows from the selected method only. The Div xx rows in the
  // cost-code section are subtotals; the top-level division rows are inputs.
  const {byDivision,combined:totals}=split;
  const rows=byDivision ? summary.slice(1) : itemized;
  const lines: SheetLine[]=[];
  const sums=[{budget:0,price:0,embedded:0},{budget:0,price:0,embedded:0}];
  let group="";
  for (const [i,r] of rows.entries()) {
    const code=text(r[0]), name=text(r[1]);
    if (!byDivision && /^Div \d{2}$/.test(code)) { group=code+" "+name; continue; }
    if (r.slice(2,6).every(blank)) continue;
    let budget=0,price=0,embedded=0;
    for(const [p,sum] of sums.entries()){
      const b=r[2+2*p],v=r[3+2*p];
      check(blank(b)===blank(v));
      const planned=cost(b)??0,sold=blank(v)?0:cents(v);
      const inside=(cost(r[8+p])??0)+(cost(r[10+p])??0);
      check(inside<=planned);
      sum.budget+=planned;
      sum.price+=sold;
      sum.embedded+=inside;
      budget+=planned;
      price+=sold;
      embedded+=inside;
    }
    const labor=cents(r[12]),profit=cents(r[6]);
    check(code && name && embedded<=budget && embedded<=labor && profit+labor===price-budget+embedded);
    lines.push({row:i+(byDivision?7:48),division:byDivision?code+" "+name:group,scope:byDivision?name:code+" "+name,
      budget,price,profit,labor,basis:"Estimated",paid:null,committed:null,quote:null,
      source:byDivision?"By division":"Cost codes",review:"",flag:"Review"});
  }
  // A matching combined balance can hide a cost shifted to the other phase.
  for(const [p,phase] of [split.garage,split.house].entries()){
    const sum=sums[p];
    check(sum.price===phase.price && sum.budget===phase.budget && sum.price-sum.budget+sum.embedded===phase.toP5);
  }
  check(lines.length && keys.every(k=>lines.reduce((n,r)=>n+(k==="toP5"?r.profit+r.labor:r[k]),0)===totals[k]));
  return lines;
}

function liveProjects(tabs: ProjectTab[], ranges: Grid[]): SheetJob[] {
  const [base,build,identity,phases,baseDraws,buildDraws,phaseDraws,proposal,divisions,items]=ranges;
  const linked = /^QuickBooks #(\d+) and #(\d+)\b/.exec(text(proposal[57]?.[3]));
  check(linked && linked[1]!==linked[2]);
  const numbers=[...[base,build].map(g=>/^QuickBooks estimate #(\d+)$/.exec(text(g[0]?.[2]))?.[1]),
    /^(\d+) \/ 1$/.exec(text(identity[0]?.[0]))?.[1],linked[1]];
  check(new Set([...numbers,linked[2]]).size===5);
  const jobs: SheetJob[]=tabs.map((tab,i)=>{
    const number=numbers[i];
    check(number);
    const planKind=(["fixed","lender","advance","approved"] as const)[i];
    return {number,tabId:tab.sheetId,project:text(tab.title),planKind,lines:[],totals:null,price:null};
  });
  // Validate pricing and draws independently per job. A trade whose budget
  // is still blank must not suppress the other projects or turn into zero.
  for (const [i,data] of [base,build].entries()) {
    const job=jobs[i];
    try {
      job.price=cost(data[0][4]);
      const regular=regularJob(data,job.tabId);
      check(regular.totals?.price===job.price);
      job.totals=regular.totals;
      job.lines=regular.lines;
    } catch { job.pricingIssue="Check incomplete budget lines and the working total."; }
  }
  const construction=jobs[2];
  try {
    construction.price=cost(phaseDraws[17]?.[3]);
    const split=phaseTotals(phases);
    if (split) {
      check(split.combined.price===construction.price);
      construction.lines=constructionLines(divisions,items,split);
      construction.totals=split.combined;
      construction.phaseTotals={garage:split.garage,house:split.house};
    } else {
      construction.pricingIssue=phaseIssue(phases,phaseDraws[17]?.[1]);
    }
  } catch { construction.pricingIssue="Check garage and house pricing."; }
  const remodel=jobs[3];
  remodel.estimateNumbers=[linked[1],linked[2]];
  try {
    remodel.price=cost(proposal[0]?.[3]);
    phasePricing(remodel,proposal);
  } catch { remodel.pricingIssue="Check the phase budgets, prices and included labor."; }
  readDraws(jobs[0],baseDraws,45,4);
  readDraws(jobs[1],buildDraws,43,13);
  readDraws(construction,phaseDraws,1564,15);
  readDraws(remodel,proposal.slice(27,35),30,6);
  return jobs;
}

export function parseProjectSheet(tabs: ProjectTab[], ranges: Grid[], url: string, readAt: string): ProjectSheet {
  check(ranges.length === projectRanges(tabs).length && ranges.every(g => Array.isArray(g) && g.every(Array.isArray)));
  if (tabs.length===4) return {url,readAt,jobs:liveProjects(tabs,ranges)};
  const number = /^([0-9]+) \/ 1$/.exec(text(ranges[2][0]?.[0]))?.[1];
  check(number);
  const jobs = [
    regularJob(ranges[0],tabs[0].sheetId),
    regularJob(ranges[1],tabs[1].sheetId),
    {number, tabId:tabs[2].sheetId, lines:[], totals:phaseTotals(ranges[3])?.combined??null},
  ];
  check(new Set(jobs.map(job => job.number)).size === jobs.length);
  return {url, readAt, jobs};
}
