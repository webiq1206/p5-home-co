"use server";

/**
 * What a person adds to a project that QuickBooks cannot say: the payment
 * schedule, change orders, a line's forecast, vendor, dates and status, and
 * which budget line an unmatched cost belongs to. Every change re-checks the
 * role and writes a finance_audit row. Nothing here writes to QuickBooks.
 */

import { revalidatePath } from "next/cache";

import { getSessionUser, type SessionUser } from "../../../lib/auth.ts";
import { parseTradePlan, type TradePlan } from "../../../lib/finance/trade-plan.ts";
import { preserveAllowance, validOffice, officeAllocation, type OfficePlan } from "../../../lib/finance/office-budget.ts";
import { validSplit, type Split } from "../../../lib/finance/p5-labor.ts";
import { query, queryOne, transaction } from "../../../lib/db.ts";

async function user(): Promise<SessionUser> {
  const u = await getSessionUser();
  if (!u || (u.role !== "administrator" && u.role !== "manager")) {
    throw new Error("Finance access requires an administrator or manager session.");
  }
  return u;
}

async function audit(actor: number, action: string, kind: string, id: string, next: unknown): Promise<void> {
  await query(
    `INSERT INTO finance_audit (actor_id, action, object_kind, object_id, previous, next, reason)
     VALUES ($1,$2,$3,$4,NULL,$5::jsonb,NULL)`,
    [actor, action, kind, id, JSON.stringify(next)],
  );
}

const text = (f: FormData, k: string): string | null => {
  const v = String(f.get(k) ?? "").trim();
  return v ? v : null;
};
/** A money or number field. Blank is null (not set), which is different from zero. */
const num = (f: FormData, k: string): number | null => {
  const raw = String(f.get(k) ?? "").replace(/[$,\s]/g, "");
  if (!raw) return null;
  const v = Number(raw);
  if (!Number.isFinite(v)) throw new Error(`"${k}" is not a number.`);
  return Math.round(v * 100) / 100;
};
const date = (f: FormData, k: string): string | null => {
  const v = text(f, k);
  return v && /^\d{4}-\d{2}-\d{2}$/.test(v) ? v : null;
};
const projectId = (f: FormData): number => {
  const id = Number(f.get("projectId"));
  if (!Number.isInteger(id) || id <= 0) throw new Error("No project.");
  return id;
};
const done = (id: number): void => {
  revalidatePath(`/admin/finance/projects/${id}`);
  revalidatePath("/admin/finance/projects");
  revalidatePath("/admin/finance/position");
  revalidatePath("/admin/finance/cash-forecast");
  revalidatePath("/admin/finance/margins");
};

// ---------------------------------------------------------------------------
// Payment schedule
// ---------------------------------------------------------------------------

export async function saveMilestone(f: FormData): Promise<void> {
  const u = await user();
  const pid = projectId(f);
  const id = Number(f.get("id") ?? 0);
  const name = text(f, "name");
  if (!name) throw new Error("A payment needs a name.");
  const values = [name, text(f, "requirements"), num(f, "amount") ?? 0, date(f, "invoiceOn"), date(f, "expectedOn"),
    num(f, "expensesToReach"), num(f, "internalLabor")];
  if (id) {
    // Once QuickBooks has the invoice, its amount is the invoice's; the plan around it stays editable.
    await query(
      `UPDATE project_milestone SET name=$3, requirements=$4,
              amount = CASE WHEN qbo_invoice_id IS NULL THEN $5 ELSE amount END,
              invoice_on=$6, expected_on=$7, expenses_to_reach=$8, internal_labor=$9, updated_at=now()
        WHERE id=$1 AND project_id=$2`,
      [id, pid, ...values],
    );
  } else {
    await query(
      `INSERT INTO project_milestone (project_id, seq, name, requirements, amount, invoice_on, expected_on, expenses_to_reach, internal_labor)
       VALUES ($1, COALESCE((SELECT max(seq) FROM project_milestone WHERE project_id=$1),0)+10, $2,$3,$4,$5,$6,$7,$8)`,
      [pid, ...values],
    );
  }
  await audit(u.id, id ? "milestone_update" : "milestone_add", "p5_project", String(pid), { id, name, amount: values[2] });
  done(pid);
}

export async function removeMilestone(f: FormData): Promise<void> {
  const u = await user();
  const pid = projectId(f);
  const id = Number(f.get("id"));
  // A payment QuickBooks has invoiced is a fact, not a plan, and stays.
  const gone = await query(
    `DELETE FROM project_milestone WHERE id=$1 AND project_id=$2 AND qbo_invoice_id IS NULL RETURNING name`,
    [id, pid],
  );
  if (gone.length) await audit(u.id, "milestone_remove", "p5_project", String(pid), { id, ...gone[0] });
  done(pid);
}

// ---------------------------------------------------------------------------
// Change orders
// ---------------------------------------------------------------------------

export async function saveChangeOrder(f: FormData): Promise<void> {
  const u = await user();
  const pid = projectId(f);
  const id = Number(f.get("id") ?? 0);
  const title = text(f, "title");
  if (!title) throw new Error("A change order needs a title.");
  const status = ["pending", "approved", "rejected"].includes(String(f.get("status"))) ? String(f.get("status")) : "pending";
  const price = num(f, "price") ?? 0;
  const cost = num(f, "cost") ?? 0;
  let coId = id;
  if (id) {
    await query(
      `UPDATE project_change_order SET title=$3, price=$4, cost=$5, status=$6, note=$7,
              decided_on = CASE WHEN $6 = 'pending' THEN NULL ELSE COALESCE(decided_on, CURRENT_DATE) END, updated_at=now()
        WHERE id=$1 AND project_id=$2`,
      [id, pid, title, price, cost, status, text(f, "note")],
    );
  } else {
    const number = text(f, "number") ??
      `CO-${String(Number((await queryOne<{ n: string }>(`SELECT count(*) AS n FROM project_change_order WHERE project_id=$1`, [pid]))?.n ?? 0) + 1).padStart(2, "0")}`;
    const row = await queryOne<{ id: string }>(
      `INSERT INTO project_change_order (project_id, number, title, price, cost, status, decided_on, note, created_by)
       VALUES ($1,$2,$3,$4,$5,$6, CASE WHEN $6 = 'pending' THEN NULL ELSE CURRENT_DATE END, $7, $8)
       ON CONFLICT (project_id, number) DO NOTHING RETURNING id`,
      [pid, number, title, price, cost, status, text(f, "note"), u.id],
    );
    if (!row) throw new Error(`Change order ${number} already exists on this project.`);
    coId = Number(row.id);
  }
  // An approved change order is work to be done: it gets a budget line of its
  // own (once), so its cost is tracked like every other line. A project with no
  // budget lines carries the cost in its total budget instead.
  if (status === "approved") {
    const hasLines = await queryOne(`SELECT 1 FROM project_budget_line WHERE project_id=$1 LIMIT 1`, [pid]);
    if (hasLines) {
      await query(
        `INSERT INTO project_budget_line (project_id, sort, origin, change_order_id, division, title, price, original_cost)
         SELECT $1, COALESCE((SELECT max(sort) FROM project_budget_line WHERE project_id=$1),0)+10, 'change_order', $2, $3, $4, $5, $6
          WHERE NOT EXISTS (SELECT 1 FROM project_budget_line WHERE change_order_id=$2)`,
        [pid, coId, /^\d{2}$/.test(String(f.get("division") ?? "")) ? String(f.get("division")) : "01", `Change order: ${title}`, price, cost],
      );
    }
  }
  await query(
    `UPDATE p5_project SET approved_change_orders =
            COALESCE((SELECT sum(price) FROM project_change_order WHERE project_id=$1 AND status=$2),0), updated_at=now()
      WHERE id=$1`,
    [pid, "approved"],
  );
  await audit(u.id, id ? "change_order_update" : "change_order_add", "p5_project", String(pid), { id: coId, title, price, cost, status });
  done(pid);
}

// ---------------------------------------------------------------------------
// Budget lines
// ---------------------------------------------------------------------------

export async function saveBudgetLine(f: FormData): Promise<void> {
  const u = await user();
  const pid = projectId(f);
  const id = Number(f.get("id"));
  const progress = ["upcoming", "in_progress", "complete"].includes(String(f.get("progress"))) ? String(f.get("progress")) : "upcoming";
  const vendorId = text(f, "vendorId");
  const vendor = vendorId
    ? await queryOne<{ display_name: string }>(`SELECT display_name FROM qbo_vendor WHERE qbo_id=$1`, [vendorId])
    : null;
  const next = {
    revisedCost: num(f, "revisedCost"), projectedCost: num(f, "projectedCost"),
    vendorId: vendor ? vendorId : null, vendorName: vendor?.display_name ?? null,
    startsOn: date(f, "startsOn"), endsOn: date(f, "endsOn"), progress,
  };
  // The original budget is never rewritten here: a change goes in the revised figure.
  await query(
    `UPDATE project_budget_line SET revised_cost=$3, projected_cost=$4, vendor_qbo_id=$5, vendor_name=$6,
            starts_on=$7, ends_on=$8, progress=$9, updated_at=now()
      WHERE id=$1 AND project_id=$2`,
    [id, pid, next.revisedCost, next.projectedCost, next.vendorId, next.vendorName, next.startsOn, next.endsOn, progress],
  );
  await audit(u.id, "budget_line_update", "project_budget_line", String(id), next);
  done(pid);
}

export async function addBudgetLine(f: FormData): Promise<void> {
  const u = await user();
  const pid = projectId(f);
  const title = text(f, "title");
  if (!title) throw new Error("A line needs a name.");
  const division = /^\d{2}$/.test(String(f.get("division") ?? "")) ? String(f.get("division")) : "01";
  const code = text(f, "costCode");
  const row = await queryOne<{ id: string }>(
    `INSERT INTO project_budget_line (project_id, sort, origin, division, cost_code, title, quantity, unit, price, original_cost, internal)
     VALUES ($1, COALESCE((SELECT max(sort) FROM project_budget_line WHERE project_id=$1),0)+10, 'manual', $2,$3,$4,$5,$6,$7,$8,$9)
     RETURNING id`,
    [pid, division, code && /^\d{2}-\d{2}-\d{2}$/.test(code) ? code : null, title, num(f, "quantity"), text(f, "unit"),
      num(f, "price") ?? 0, num(f, "originalCost"), f.get("internal") === "on"],
  );
  await audit(u.id, "budget_line_add", "project_budget_line", String(row?.id ?? ""), { title, division });
  done(pid);
}

// ---------------------------------------------------------------------------
// A cost QuickBooks holds that no line claimed
// ---------------------------------------------------------------------------

export async function assignCost(f: FormData): Promise<void> {
  const u = await user();
  const pid = projectId(f);
  const [txnType, qboId, lineNo] = String(f.get("key") ?? "").split(":");
  const lineId = Number(f.get("budgetLineId") ?? 0);
  if (!txnType || !qboId || !Number.isInteger(Number(lineNo))) throw new Error("No cost line.");
  if (!lineId) {
    await query(`DELETE FROM project_cost_assignment WHERE txn_type=$1 AND qbo_id=$2 AND line_no=$3`, [txnType, qboId, Number(lineNo)]);
  } else {
    const owned = await queryOne(`SELECT 1 FROM project_budget_line WHERE id=$1 AND project_id=$2`, [lineId, pid]);
    if (!owned) throw new Error("That budget line is not on this project.");
    await query(
      `INSERT INTO project_cost_assignment (txn_type, qbo_id, line_no, budget_line_id, assigned_by)
       VALUES ($1,$2,$3,$4,$5)
       ON CONFLICT (txn_type, qbo_id, line_no) DO UPDATE SET budget_line_id=EXCLUDED.budget_line_id, assigned_by=EXCLUDED.assigned_by, assigned_at=now()`,
      [txnType, qboId, Number(lineNo), lineId, u.id],
    );
  }
  await audit(u.id, "cost_assign", "qbo_txn_line", `${txnType}:${qboId}:${lineNo}`, { budgetLineId: lineId || null });
  done(pid);
}

// ---------------------------------------------------------------------------
// The project itself
// ---------------------------------------------------------------------------

const DIVISIONS = ["P5 Corporate / Shared", "Boise Construction Co", "Boise Remodeling Co", "Boise ADU Co", "Boise Handyman Co", "Boise Cabinet Co"];
const STATUSES = ["Draft", "Proposal", "Contract Pending", "Deposit Pending", "Ready to Start", "Active", "On Hold",
  "Substantial Completion", "Closeout", "Warranty", "Closed", "Cancelled"];

export async function saveProjectBasics(f: FormData): Promise<void> {
  const u = await user();
  const pid = projectId(f);
  const status = STATUSES.includes(String(f.get("status"))) ? String(f.get("status")) : null;
  const division = DIVISIONS.includes(String(f.get("division"))) ? String(f.get("division")) : null;
  const pctField = (k: string): number | null => {
    const v = num(f, k);
    if (v === null) return null;
    if (v < 0 || v >= 100) throw new Error(`"${k}" must be a percentage under 100.`);
    return v;
  };
  const overhead = pctField("otherCostPct");
  const ownerLabor = f.has("ownerLabor") ? num(f, "ownerLabor") ?? 0 : null;
  if (ownerLabor !== null && ownerLabor < 0) throw new Error("Budgeted owner labor must be nonnegative.");
  const etc = num(f, "etc");
  const next = {
    contract: num(f, "contract"), status, division, projectType: text(f, "projectType"),
    plannedStart: date(f, "plannedStart"), plannedCompletion: date(f, "plannedCompletion"),
    targetGrossPct: pctField("targetGrossPct"), targetNetPct: pctField("targetNetPct"),
    otherCostRate: overhead === null ? null : overhead / 100, ownerLabor,
    originalBudget: num(f, "originalBudget"), etc,
  };
  await query(
    `WITH saved AS (UPDATE p5_project SET
        contract_amount = COALESCE($2, contract_amount),
        status = COALESCE($3, status),
        division = COALESCE($4, division),
        project_type = COALESCE($5, project_type),
        planned_start = $6, planned_completion = $7,
        target_gp_pct = COALESCE($8, target_gp_pct),
        target_net_pct = $9,
        other_cost_rate = $10,
        original_budget = CASE WHEN original_budget = 0 THEN COALESCE($11, 0) ELSE original_budget END,
        current_budget  = COALESCE($11, current_budget),
        etc_amount = COALESCE($12, 0),
        etc_updated_at = CASE WHEN $12::numeric IS NULL THEN NULL ELSE now() END,
        closed_at = CASE WHEN COALESCE($3, status) = 'Closed' THEN COALESCE(closed_at, now()) ELSE closed_at END,
        updated_at = now()
      WHERE id = $1 RETURNING id)
      INSERT INTO setting (key, value, updated_by)
        SELECT 'finance.ownerLabor.' || id::text, jsonb_build_object('amount', $13::numeric), $14
        FROM saved WHERE $13::numeric IS NOT NULL
      ON CONFLICT (key) DO UPDATE SET value=EXCLUDED.value, updated_by=EXCLUDED.updated_by, updated_at=now()`,
    [pid, next.contract, status, division, next.projectType, next.plannedStart, next.plannedCompletion,
      next.targetGrossPct, next.targetNetPct, next.otherCostRate, next.originalBudget, etc, ownerLabor, u.id],
  );
  await audit(u.id, "project_update", "p5_project", String(pid), next);
  done(pid);
}

// Planning only. Do not create a bill, move cash, change the client price or write to QuickBooks.
export async function saveLabor(f: FormData): Promise<void> {
  const u=await user(), pid=projectId(f);
  const key="finance.laborLines."+pid;
  await transaction(async client=>{
    const locked=await client.query("SELECT id FROM p5_project WHERE id=$1 FOR UPDATE",[pid]);
    if (!locked.rowCount) throw new Error("Unknown job.");
    const lines=await client.query("SELECT id, COALESCE(revised_cost,original_cost) AS budget FROM project_budget_line WHERE project_id=$1 FOR UPDATE",[pid]);
    const prev=await client.query("SELECT value FROM setting WHERE key=$1 FOR UPDATE",[key]);
    const previous: Record<string,Split> = prev.rows[0]?.value??{};
    const next={...previous};
    for(const row of lines.rows) {
      const id=String(row.id);
      if(!f.has("labor"+id) || !f.has("salary"+id)) continue;
      const old=previous[id];
      if(f.get("prior"+id)!==[row.budget===null?"":Number(row.budget),old?.amount??"",old?.covered??""].join("|"))
        throw new Error("This budget has changed. Refresh before entering labor.");
      const amount=num(f,"labor"+id), covered=num(f,"salary"+id);
      if(amount===null && covered===null){delete next[id];continue;}
      const split={amount:amount??-1,covered:covered??0};
      if(!validSplit(split,Math.max(0,Number(row.budget))))throw new Error("Use a P5 amount within budget and payroll no greater than that amount.");
      next[id]=split;
    }
    await client.query(`INSERT INTO setting (key,value,updated_by) VALUES ($1,$2::jsonb,$3)
      ON CONFLICT (key) DO UPDATE SET value=excluded.value,updated_by=excluded.updated_by,updated_at=now()`,[key,JSON.stringify(next),u.id]);
    await client.query(`INSERT INTO finance_audit (actor_id,action,object_kind,object_id,previous,next,reason)
      VALUES ($1,'update','project',$2,$3::jsonb,$4::jsonb,'P5 internal labor by budget line')`,
      [u.id,String(pid),JSON.stringify({labor:previous}),JSON.stringify({labor:next})]);
  });
  done(pid);
}

// Private planning assumptions only. Serialize competing edits on the project row.
export async function saveOfficePlan(f: FormData):Promise<void> {
  const u=await user(),pid=projectId(f),key="finance.officeHours."+pid;
  const mode=text(f,"officeMode");
  if(mode!=="draft" && mode!=="forecast")throw new Error("Choose draft or forecast.");
  await transaction(async client=>{
    const locked=await client.query("SELECT id FROM p5_project WHERE id=$1 FOR UPDATE",[pid]);
    if(!locked.rowCount)throw new Error("Unknown job.");
    const prev=await client.query("SELECT value FROM setting WHERE key=$1 FOR UPDATE",[key]);
    const previous:OfficePlan|null=prev.rows[0]?.value??null;
    const version=previous?.version??0;
    if(text(f,"officeVersion")!==String(version))throw new Error("Hours changed. Refresh and review the current plan.");
    const next:OfficePlan={management:num(f,"management")??-1,admin:num(f,"admin")??-1,
      accounting:num(f,"accounting")??-1,included:num(f,"included")??-1,basis:text(f,"basis")??"",
      draft:mode==="draft",version:version+1};
    if(previous?.locked)next.locked=previous.locked;
    else if(f.get("preserveOffice")==="on"){
      if(!previous || next.included!==previous.included)throw new Error("Check the saved allowance first.");
      next.locked=preserveAllowance(previous);
    }
    const month=new Intl.DateTimeFormat("en-CA",{timeZone:"America/Boise",year:"numeric",month:"2-digit",day:"2-digit"}).format(new Date()).slice(0,7);
    if(f.has("officeMonth")){
      if(text(f,"officeMonth")!==month)throw new Error("Refresh before changing the new month.");
      const hours=num(f,"monthlyHours");
      if(hours!==null)next.monthPlan={month,hours,source:(text(f,"monthlySource")??"").slice(0,350)};
    }else if(previous?.monthPlan)next.monthPlan=previous.monthPlan;
    if(!validOffice(next) || (!next.draft && !officeAllocation(next,next.included)))
      throw new Error("Check hours, the included allowance and the estimate notes.");
    await client.query(`INSERT INTO setting (key,value,updated_by) VALUES ($1,$2::jsonb,$3)
      ON CONFLICT (key) DO UPDATE SET value=excluded.value,updated_by=excluded.updated_by,updated_at=now()`,[key,JSON.stringify(next),u.id]);
    await client.query(`INSERT INTO finance_audit (actor_id,action,object_kind,object_id,previous,next,reason)
      VALUES ($1,'update','project',$2,$3::jsonb,$4::jsonb,'Internal project management, admin and accounting budget')`,
      [u.id,String(pid),JSON.stringify({office:previous}),JSON.stringify({office:next})]);
  });
  done(pid);
  revalidatePath("/admin/finance");
}

export async function saveTradeDraft(f:FormData):Promise<void> {
  const u=await user(),pid=projectId(f),key="finance.tradeDraft."+pid;
  await transaction(async client=>{
    const job=await client.query("SELECT id FROM p5_project WHERE id=$1 FOR UPDATE",[pid]);
    if(!job.rowCount)throw new Error("Unknown job.");
    const prev=await client.query("SELECT value FROM setting WHERE key=$1 FOR UPDATE",[key]);
    const prior:TradePlan|null=prev.rows[0]?.value??null;
    const version=prior?.version??0;
    if(text(f,"tradeVersion")!==String(version))throw new Error("A newer worksheet is available. Refresh this job.");
    const plan=parseTradePlan(text(f,"draftLines")??"",text(f,"purpose")??"",version+1);
    await client.query(`INSERT INTO setting (key,value,updated_by) VALUES ($1,$2::jsonb,$3)
      ON CONFLICT (key) DO UPDATE SET value=excluded.value,updated_by=excluded.updated_by,updated_at=now()`,[key,JSON.stringify(plan),u.id]);
    await client.query(`INSERT INTO finance_audit (actor_id,action,object_kind,object_id,previous,next,reason)
      VALUES ($1,'update','project',$2,$3::jsonb,$4::jsonb,'Private trade worksheet only')`,
      [u.id,String(pid),JSON.stringify({worksheet:prior}),JSON.stringify({worksheet:plan})]);
  });
  done(pid);
}

// A title correction must retain the same local and external project keys.
export async function correctJobTitle(f:FormData):Promise<void> {
  const u=await user(),pid=projectId(f),name=text(f,"newName");
  if(u.role!=="administrator"||!name||name.length>200||/[\r\n]/.test(name))throw new Error("Check job title and administrator access.");
  await transaction(async client=>{
    const current=await client.query("SELECT name FROM p5_project WHERE id=$1 FOR UPDATE",[pid]);
    const old=current.rows[0]?.name;
    if(!old||old!==f.get("originalName"))throw new Error("Job title has changed. Refresh this page.");
    if(old===name)return;
    await client.query("UPDATE p5_project SET name=$2,updated_at=now() WHERE id=$1",[pid,name]);
    await client.query(`INSERT INTO finance_audit (actor_id,action,object_kind,object_id,previous,next,reason)
      VALUES ($1,'update','project',$2,$3::jsonb,$4::jsonb,'Correct project title, retain linked IDs')`,
      [u.id,String(pid),JSON.stringify({name:old}),JSON.stringify({name})]);
  });
  done(pid);
  revalidatePath("/admin/finance/portal");
}
