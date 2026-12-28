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
  basis: string;
  paid: number | null;
  committed: number | null;
  quote: number | null;
  source: string;
  review: string;
  flag: string;
};
type SheetTotals = {price: number; budget: number; profit: number; labor: number; toP5: number};
export type SheetJob = {number: string; tabId: number; lines: SheetLine[]; totals: SheetTotals | null};
export type ProjectSheet = {url: string; readAt: string; jobs: SheetJob[]};
type Register = import("./job-register.ts").Register;
type JobCosts = Pick<import("./model.ts").Job,"id"|"uniqueCustomer"|"costLines">;

// Use only an unambiguous estimate number on a uniquely linked project.
// An internal transaction ID or a matching name is never a substitute.
export function matchedBudgets(sheet: ProjectSheet, register: Register, jobIds: number[]) {
  const matched = new Map<number,SheetJob[]>();
  for (const tab of sheet.jobs) {
    if (sheet.jobs.filter(other => other.number === tab.number).length !== 1) continue;
    const docs = register.documents.filter(d => d.kind === "Estimate" && d.number === tab.number);
    const doc = docs[0];
    if (docs.length !== 1 || doc.unreliableNumber || doc.problem || doc.job == null ||
        !["Accepted","Closed","Pending"].includes(doc.status) || jobIds.filter(id => id === doc.job).length !== 1) continue;
    matched.set(doc.job,[...(matched.get(doc.job) ?? []),tab]);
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
  check(tabs.length === 3 && new Set(tabs.map(tab => tab.sheetId)).size === 3);
  const labels = tabs.map(tab => {
    check(Number.isSafeInteger(tab.sheetId) && tab.sheetId >= 0 && tab.title.length > 0 && !tab.hidden);
    return "'" + tab.title.replaceAll("'", "''") + "'!";
  });
  return [labels[0]+"A3:Z41", labels[1]+"A3:Z41", labels[2]+"B42", labels[2]+"D1590:I1606"];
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
  check(text(row(end)[2]) === "Working total" && text(row(change ? 38 : 30)[2]) === "Unused QuickBooks divisions");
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
function phaseTotals(grid: Grid): SheetTotals | null {
  const methods = [0,3].filter(start => grid.some(row => row.slice(start,start+3).some(v => !blank(v))));
  if (methods.length !== 1) return null;
  const cols = [0,1,2].map(i => methods[0] + i);
  if (!cols.every(c => grid[16]?.[c] === "Balanced")) return null;
  const values = cols.map(c => {
    const at = (r: number) => cents(grid[r-1590][c]);
    const price = at(1590), budget = at(1591), labor = at(1599), profit = at(1601), toP5 = at(1603);
    check(price >= 0 && budget >= 0 && labor >= 0 && profit + labor === toP5);
    check(price - at(1600) === profit && price - budget + at(1592) + at(1593) === toP5);
    return {price, budget, profit, labor, toP5};
  });
  check(keys.every(key => values[0][key] + values[1][key] === values[2][key]));
  return values[2];
}

export function parseProjectSheet(tabs: ProjectTab[], ranges: Grid[], url: string, readAt: string): ProjectSheet {
  check(ranges.length === projectRanges(tabs).length && ranges.every(g => Array.isArray(g) && g.every(Array.isArray)));
  const number = /^([0-9]+) \/ 1$/.exec(text(ranges[2][0]?.[0]))?.[1];
  check(number);
  const jobs = [
    regularJob(ranges[0],tabs[0].sheetId),
    regularJob(ranges[1],tabs[1].sheetId),
    {number, tabId:tabs[2].sheetId, lines:[], totals:phaseTotals(ranges[3])},
  ];
  check(new Set(jobs.map(job => job.number)).size === jobs.length);
  return {url, readAt, jobs};
}
