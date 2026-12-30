import {ledgerSql} from "../../../lib/finance/qbo/txn-store.ts";
import {advanceEvidence} from "./advance-evidence.ts";
import {readJobRegister} from "./job-register-server.ts";
import {startingValues,drawPosition,ownerIdentity} from "./starting-plan.ts";
import {collectionHistory} from "./collection-history.ts";
import {cache} from "react";
import {officeTotal,rateFor} from "../../../lib/finance/office-budget.ts";
import {estimateRow} from "../margins/model.ts";
import {closedStageInvoices,registryLedger,isHoldback} from "./draw-ledger.ts";
import {forecastConstructionInput,type ConstructionInput} from "./construction-budget.ts";
import {openSchedule,progressSnapshot} from "./progress-plan.ts";
import {sourceInfo,priceCheck} from "../margins/evidence.ts";
import {applyRecord,bankRecord} from "./bank-record.ts";
import {statementMatches} from "./bank-opening.ts";
import {cardSchedule} from "./card-schedule.ts";
import { currentFinanceAccounts } from "../../../lib/finance/qbo/balance.ts";
import { storedProfitAndLoss } from "../../../lib/finance/qbo/reports.ts";
import { query } from "../../../lib/db.ts";
import { loadCompany, qboLink } from "../../../lib/finance/dashboard.ts";
import { verifyReserveBalances } from "../../../lib/finance/reporting.ts";
import { loadFinanceSettings } from "../../../lib/finance/settings.ts";
import type { RecurringReport } from "../../../lib/finance/qbo/recurring.ts";
import { actualMonths, expenseKind, splitExpenses } from "./cost-rules.ts";
import { classify, confirmed, installmentHints } from "./projects.ts";
import { day, cents, cadences, type Snapshot, type Move, type Job, type Cadence } from "./model.ts";
import {subcontractBalance} from "./matching.ts";
import {reportChecks} from "./sync-coverage.ts";
import {budgetCoverage} from "./budget-coverage.ts";
type Row = {
    id: string;
    kind: string;
    label: string;
    amount: string | null;
    on_date: string | null;
    cadence: string | null;
    stop: string | null;
    job: string | null;
    reference: string | null;
    contract_ref: string | null;
};
const labelCadence = (value: string | null): Cadence => cadences.find(c => c.toLowerCase() === value?.toLowerCase()) ?? "Once";
const scheduleSql = `
SELECT 'sub:'||id AS id, 'Subscription' AS kind, vendor_name||' · '||product AS label, amount,
 next_renewal::text AS on_date, CASE WHEN auto_renew THEN cadence ELSE 'Once' END AS cadence,
 null::text AS stop, null::bigint AS job,null::text AS reference,null::text AS contract_ref FROM subscription_registry WHERE active
UNION ALL SELECT 'policy:'||id,'Insurance',carrier||' · '||policy_type,premium,null::text,cadence,null,null,null,null FROM insurance_policy WHERE active
UNION ALL SELECT 'debt:'||id,CASE WHEN kind='card' THEN 'Card payment' ELSE 'Debt service' END,lender,scheduled_payment,next_payment_on::text,payment_cadence,maturity_on::text,null,qbo_account_id,null FROM debt_instrument WHERE active AND current_balance>0
UNION ALL SELECT 'obligation:'||id,'Deadline',name,0,due_on::text,recurrence,null,null,null,null FROM corporate_obligation WHERE completed_at IS NULL
UNION ALL SELECT 'reimburse:'||id,'Reimbursement',vendor_name,amount,null,null,null,project_id,null,null FROM owner_reimbursement WHERE status='approved' AND qbo_txn_id IS NULL
UNION ALL SELECT 'draw:'||id,'Lender draw','Draw '||draw_number||' · '||status,coalesce(amount_approved,amount_requested),null,null,null,project_id,null,null FROM lender_draw WHERE status IN ('approved','submitted')
UNION ALL SELECT 'trade:'||s.id,'Contractor',v.display_name||' · '||s.reference,s.original_amount+s.approved_changes,null,null,null,s.project_id,v.qbo_vendor_id,s.reference FROM subcontract s JOIN vendor_profile v ON v.id=s.vendor_id WHERE s.status IN ('executed','in_progress','complete') AND s.qbo_purchase_order_id IS NULL`;
// Share the server render's expensive project scan. React drops this cache
// between requests. Refreshes therefore read a new company snapshot.
const forecastSettings=cache(loadFinanceSettings);
const forecastCompany=cache(async()=>loadCompany(await forecastSettings(),{forecast:true}));
const forecastHistory=cache(storedProfitAndLoss);
export async function readSources(): Promise<Snapshot> {
    const {financeSyncEvidence}=await import("../../../lib/finance/qbo/recovery.ts");
    const first=await financeSyncEvidence().catch(()=>null);
    const [{snapshot,projects,links,advanceChecks},bank]=await Promise.all([loadSnapshot(first?.lastComplete??null),bankRecord().catch(()=>null)]);
    const {readBankCheck}=await import("./statement-store.ts");
    const [bankCheck,register]=await Promise.all([
        readBankCheck(snapshot.today).catch(()=>undefined),readJobRegister(projects).catch(()=>undefined)
    ]);
    const evidence=await financeSyncEvidence().catch(()=>undefined);
    const problems=[...(evidence?.problems??["Could not check the time of the last complete QuickBooks update."])];
    if(evidence&&first?.revision!==evidence.revision)problems.push("The books changed while we calculated. Refresh for new totals.");
    const current=!!(snapshot.fresh&&snapshot.sync&&evidence?.lastComplete===snapshot.sync&&!problems.length);
    const coverage=budgetCoverage(projects,snapshot.jobs,links,current);
    if(current&&coverage.activeReview)problems.push("Check job budgets before using projected profit. Open Job budgets below.");
    if(!register)problems.push("Could not load the QuickBooks job list.");
    else if(register.issues.length)problems.push("Check job and estimate links in Job totals.");
    if(!bankCheck)problems.push("Bank activity checks are unavailable.");
    else problems.push(...bankCheck.issues);
    if(!statementMatches({...snapshot,bankCheck}))problems.push("The QuickBooks balance has not been reconciled to today’s bank records.");
    return applyRecord({...snapshot,advanceChecks:current?advanceChecks:[],register,evidence:evidence&&first?{...evidence,revision:first.revision}:evidence,budgetCoverage:coverage,bankCheck,integrityChecks:[...new Set([...(snapshot.integrityChecks??[]),...problems])]},bank);
}

async function loadSnapshot(lastComplete:string|null){
    const today = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Boise", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
    const historyFrom=day(today,-760);
    const [c, balances, rows, scheduled, deals, connection, evidence, orders, templates, posted, history, notesByInvoice, documents] = await Promise.all([
        forecastCompany(),
        currentFinanceAccounts(),
        query<{
            txn_type: string;
            qbo_id: string;
            doc_number: string | null;
            due: string | null;
            posted: string;
            customer_qbo_id: string | null;
            label: string | null;
            balance: string;
            total: string;
            pay_type: string | null;
            credit: boolean;
            template: string | null;
            unapplied: string | null;
            links: {TxnId?:string;TxnType?:string}[] | null;
            advance_raw:unknown;
            payment_lines:unknown;payment_links:unknown;
        }>(`
      SELECT t.txn_type,t.qbo_id,t.doc_number,t.due_date::text AS due,t.txn_date::text AS posted,t.customer_qbo_id,
      CASE WHEN t.txn_type IN ('Bill','BillPayment','Purchase') THEN v.display_name ELSE c.display_name END AS label,
      t.balance,t.total,coalesce(t.raw->>'PaymentType',t.raw->>'PayType') AS pay_type,t.raw->>'Credit'='true' AS credit,
      t.raw#>>'{RecurDataRef,value}' AS template,t.raw->>'UnappliedAmt' AS unapplied,
      CASE WHEN t.txn_type IN ('SalesReceipt','Deposit') THEN t.raw END AS advance_raw,
      CASE WHEN t.txn_type='Payment' THEN t.raw->'Line' END AS payment_lines,
      CASE WHEN t.txn_type='Payment' THEN t.raw->'LinkedTxn' END AS payment_links,
      CASE WHEN t.txn_type IN ('Payment','BillPayment') THEN jsonb_path_query_array(t.raw,'$.Line[*].LinkedTxn[*]') END AS links
      FROM ${ledgerSql} t LEFT JOIN qbo_customer c ON c.qbo_id=t.customer_qbo_id LEFT JOIN qbo_vendor v ON v.qbo_id=t.vendor_qbo_id
      WHERE (t.txn_type IN ('Invoice','Bill') AND t.balance>0) OR
      (t.txn_type IN ('BillPayment','Payment','Purchase','Deposit','Transfer','Estimate','SalesReceipt','RefundReceipt') AND t.txn_date BETWEEN $1 AND $2 AND t.total>0 AND
      (t.txn_type<>'Estimate' OR t.raw->>'TxnStatus'='Pending')) ORDER BY t.txn_date DESC,t.qbo_id`, [historyFrom, today]),
        query<Row>(scheduleSql),
        query<{
            name: string;
            brand: string;
            stage: string;
            amount: string;
        }>(`SELECT name,brand,stage,coalesce(estimate_amount,estimated_value,0) AS amount FROM deal
    WHERE closed_at IS NULL AND stage NOT IN ('Closed Won','Closed Lost') ORDER BY amount DESC,received_at DESC`),
        query<{
            ok: boolean; current_sync:boolean; budget_failures:number; unregistered:number; time_unavailable:boolean;
            started_at:string|null; finished_at:string|null; same_company:boolean;
        }>(`SELECT c.refresh_expires_at>now() AS ok, s.started_at>=c.connected_at AS current_sync,s.started_at,s.finished_at,
          ($1::timestamptz BETWEEN c.connected_at AND now() AND EXISTS(SELECT 1 FROM qbo_report
             WHERE report_key='finance-company' AND raw->>'realm'=c.realm_id)) AS same_company,
          coalesce((s.entities->>'BudgetChecksFailed')::int,0) AS budget_failures,
          s.entities->>'TimeUnavailable'='1' AS time_unavailable,
          (SELECT count(*)::int FROM qbo_customer a WHERE a.is_project AND a.active AND
            NOT EXISTS(SELECT 1 FROM p5_project p WHERE p.qbo_customer_id=a.qbo_id)) AS unregistered
          FROM qbo_connection c LEFT JOIN LATERAL
            (SELECT started_at,finished_at,entities FROM qbo_sync_run ORDER BY started_at DESC,id DESC LIMIT 1) s ON true WHERE c.id=1`,[lastComplete]),
        query<{id:string;origin:string|null;active:boolean;accepted:boolean;offer:string|null;advance:string|null;estimates:{id:string;number:string|null;amount:string;status:string}[]|null}>(`
          SELECT p.id,p.origin,
            EXISTS(SELECT 1 FROM qbo_customer c WHERE c.qbo_id=p.qbo_customer_id AND c.active) AS active,
            (SELECT sum(l.amount) FROM qbo_txn_line l
              JOIN qbo_txn v ON v.txn_type=l.txn_type AND v.qbo_id=l.qbo_id
              WHERE l.txn_type='Invoice' AND coalesce(l.customer_qbo_id,v.customer_qbo_id)=p.qbo_customer_id
              AND lower(l.item_name)='customer preconstruction advance') AS advance,
            jsonb_agg(jsonb_build_object('id',t.qbo_id,'number',t.doc_number,'amount',t.total::text,
              'status',t.raw->>'TxnStatus') ORDER BY t.txn_date DESC,t.qbo_id)
              FILTER (WHERE t.total>0 AND t.raw->>'TxnStatus' IN ('Accepted','Closed','Pending')) AS estimates,
            bool_or(t.raw->>'TxnStatus' IN ('Accepted','Closed')) AS accepted,
            CASE WHEN count(*) FILTER (WHERE t.raw->>'TxnStatus'='Pending')=1
              THEN max(t.total) FILTER (WHERE t.raw->>'TxnStatus'='Pending') END AS offer
          FROM p5_project p LEFT JOIN qbo_txn t ON t.txn_type='Estimate' AND t.customer_qbo_id=p.qbo_customer_id
          GROUP BY p.id,p.origin,p.qbo_customer_id`),
        query<{qbo_id:string;line_no:number|null;amount:string;due:string|null;vendor:string|null;doc_number:string|null;description:string|null;customer:string|null}>(`
          SELECT t.qbo_id,l.line_no,coalesce(l.amount,t.total) AS amount,t.due_date::text AS due,v.display_name AS vendor,t.doc_number,
           coalesce(l.description,l.item_name) AS description,coalesce(l.customer_qbo_id,t.customer_qbo_id) AS customer
          FROM qbo_txn t LEFT JOIN qbo_txn_line l ON t.txn_type=l.txn_type AND t.qbo_id=l.qbo_id
          LEFT JOIN qbo_vendor v ON t.vendor_qbo_id=v.qbo_id
          WHERE t.txn_type='PurchaseOrder' AND t.po_status='Open' ORDER BY t.qbo_id,l.line_no`),
        query<{raw:RecurringReport|null;synced_at:string|null;failed:boolean}>(`
          SELECT r.raw,r.synced_at,l.raw->>'failed'='true' AS failed FROM qbo_connection c
          LEFT JOIN qbo_report r ON r.report_key='cash-recurring:'||c.realm_id AND r.synced_at>=c.connected_at
          LEFT JOIN qbo_report l ON l.report_key='cost-check:'||c.realm_id AND l.synced_at>=r.synced_at
          WHERE c.id=1 AND c.refresh_expires_at>now()`),
        query<{template:string;date:string}>(`SELECT raw->'RecurDataRef'->>'value' AS template,txn_date::text AS date FROM qbo_txn
          WHERE txn_type IN ('Bill','Purchase') AND raw->'RecurDataRef'->>'value' IS NOT NULL AND txn_date BETWEEN $1 AND $2 AND total>0 AND (raw->>'Credit') IS DISTINCT FROM 'true'`,[day(today,-35),today]),
        forecastHistory(),
        query<{customer:string;id:string;note:string}>(`
          SELECT customer_qbo_id AS customer,qbo_id AS id,raw->>'PrivateNote' AS note
          FROM qbo_txn WHERE txn_type='Invoice' AND total>0 AND customer_qbo_id IS NOT NULL
            AND raw->>'PrivateNote' ILIKE '%payment %' AND raw->>'PrivateNote' LIKE '%$%'`),
        query<{txn_type:string;qbo_id:string;doc_number:string|null;customer:string|null;split:boolean;party:string|null;template:string|null;total:string|null;balance:string|null;
          due:string|null;posted:string|null;header_customer:string|null;invoice_links:unknown}>(`
          SELECT t.txn_type,t.qbo_id,t.doc_number,t.total,t.balance,t.raw#>>'{RecurDataRef,value}' AS template,
            t.due_date::text AS due,t.txn_date::text AS posted,t.customer_qbo_id AS header_customer,
            CASE WHEN t.txn_type='Invoice' THEN t.raw->'LinkedTxn' END AS invoice_links,
            CASE WHEN l.mixed THEN null ELSE coalesce(l.customer,t.customer_qbo_id) END AS customer,l.mixed AS split,
            c.display_name AS party
          FROM qbo_txn t LEFT JOIN qbo_customer c ON c.qbo_id=t.customer_qbo_id
          LEFT JOIN LATERAL (
            SELECT min(coalesce(line.customer_qbo_id,t.customer_qbo_id)) AS customer,
              count(DISTINCT coalesce(line.customer_qbo_id,t.customer_qbo_id,''))>1 AS mixed
            FROM qbo_txn_line line WHERE line.txn_type=t.txn_type AND line.qbo_id=t.qbo_id AND line.amount<>0
          ) l ON true WHERE t.txn_type IN ('Invoice','Bill','Purchase')`)
    ]);
    const warnings = [...c.gaps], moves: Move[] = [], actuals: Move[] = [];
    const integrityChecks:string[]=[];
    const check=(message:string)=>{integrityChecks.push(message);warnings.push(message)};
    const sync = c.lastSync.at ? new Date(c.lastSync.at).toISOString() : "";
    const connected = !!connection[0]?.ok;
    if(connection[0]?.unregistered) check(connection[0].unregistered+" QuickBooks project(s) need registration. Check the project list.");
    if(connection[0]?.budget_failures) check("Some project budgets could not be refreshed. Verify the cost lines.");
    if(connection[0]?.time_unavailable) check("Time entries were unavailable. Verify labor separately.");
    if(connection[0]?.finished_at && new Date(connection[0].finished_at).toISOString()!==sync)
        check("QuickBooks changed while the reports were loading. Reload the dashboard.");
    const {report, balanceSync} = balances;
    const accounts = balances.accounts.filter(a => ["Bank","Accounts Receivable","Accounts Payable","Credit Card"].includes(a.account_type));
    const templateReport = templates[0];
    const recurringSync = templateReport?.synced_at ? new Date(templateReport.synced_at).toISOString() : "";
    const actualSync=history?new Date(history.syncedAt).toISOString():"";
    const started=connection[0]?.started_at?new Date(connection[0].started_at).toISOString():"";
    reportChecks(started,Date.now(),{
        balance:report.size?balanceSync:"", history:c.pnl&&history?.report.periods.length?actualSync:"",
        recurring:templateReport?.raw?recurringSync:"",recurringFailed:templateReport?.failed
    }).forEach(check);
    if (!scheduled.some(s=>s.kind==="Debt service"||s.kind==="Card payment") && (c.liabilities.byGroup.loans||c.liabilities.byGroup.credit_cards))
        warnings.push("Check loan and card payment schedules. Outstanding cards are held until dated.");
    if (!scheduled.some(s => s.kind === "Insurance"))
        warnings.push("No active insurance policies registered.");
    for (const a of accounts) {
        if (report.size && !report.has(a.qbo_id) && Number(a.current_balance))
            check("An account is missing from the balance sheet. Review the sync. Check " + a.name + ".");
    }
    function owed(group: keyof typeof c.liabilities.byGroup) {
        const list = c.liabilities.groups.find(g => g.group === group)?.accounts ?? [];
        const total = list.reduce((s, a) => s + cents(report.get(a.qboId) ?? a.balance), 0);
        if (list.some(a => !report.has(a.qboId)) && total < 0) {
            warnings.push("A liability sign is unverified. Its magnitude is held provisionally.");
            return -total;
        }
        return Math.max(0, total);
    }
    const held = Math.max(owed("customer_deposits"), cents(c.position.heldFromProjects)), taxDue = owed("payroll") + owed("taxes");
    const banks = accounts.filter(a => a.account_type === "Bank" && a.sub_type !== "UndepositedFunds");
    const reserveAccountsVerified = c.cash.reserveAccountsVerified === true && verifyReserveBalances(banks, c.cash);
    if (!reserveAccountsVerified)
        check("Check QuickBooks for one tax savings account (1030) and one operating savings account (1040). Verify both balances.");
    const fresh = !!(connected && connection[0]?.current_sync && !connection[0]?.unregistered && !connection[0]?.budget_failures && sync && Date.now() - Date.parse(sync) < 4 * 3600000 && c.lastSync.status === "succeeded" && banks.length && banks.every(a => a.current_balance !== null));
    if (!fresh)
        warnings.unshift("QuickBooks is disconnected, incomplete or over four hours old. Update before using this forecast.");
    if (c.pnl && actualSync && new Date(c.pnl.syncedAt).toISOString()!==actualSync)
        check("The profit report changed during the refresh. Reload the dashboard.");
    const p = c.position, bank = banks.reduce((s, a) => s + cents(a.current_balance ?? 0), 0);
    if (bank !== cents(c.cash.operating + c.cash.operatingReserve + c.cash.taxReserve))
        check("Bank balances differ from the account sync. Review the balance sheet.");
    const ar = cents(c.openInvoices), ap = cents(c.openBills);
    for (const [type, expected] of [["Accounts Receivable", ar], ["Accounts Payable", ap]] as const) {
        const items = accounts.filter(a => a.account_type === type);
        if (!items.length || items.some(a => a.current_balance === null) || items.reduce((s, a) => s + cents(a.current_balance ?? 0), 0) !== expected)
            check(type + " does not reconcile to open documents. Check credits, unapplied money and the latest sync.");
    }
    const links=new Map((await sourceInfo().catch(()=>{check("Project links could not be checked. Refresh QuickBooks before relying on job totals.");return []})).map(row=>[Number(row.id),row] as const));
    const advanceChecks=!fresh||!connection[0]?.same_company?[]:advanceEvidence(balances.accounts,rows,c.projects.flatMap(({head,books})=>{
        const link=links.get(head.id);
        return link?.unique_job&&link.leaf&&head.qboCustomerId&&books?.currentLink&&books.project&&
            evidence.some(x=>Number(x.id)===head.id&&x.active)
            ? [{job:head.id,customer:head.qboCustomerId,project:books.project}] : [];
    }));
    const construction=new Map<number,ConstructionInput|null>();
    const jobs: Job[] = c.projects.map(project => {
        const { head:h, result:r, linesWithoutBudget,warnings:flags,labor }=project;
        const row=estimateRow(project,"",priceCheck(links.get(h.id)));
        // Spread just the unearned fraction of the current all-in forecast. The
        // paid deposit, open invoices and the work schedule are separate facts.
        const incomePlan=row.revenue!==null && row.office!==null && row.cost!==null &&
          r.projectedNetPct!==null && r.estimateAtCompletion>0 ? {
            revenue:row.revenue,cost:cents(r.estimateAtCompletion+r.companyCost),office:row.office
          } : null;
        const incomeIssue=incomePlan?"":row.reasons[0]||"Confirm the job forecast on Costs.";
        const source=evidence.find(x=>Number(x.id)===h.id);
        const stage=classify(h.status,source?.origin==="quickbooks",r.revisedContract,h.plannedStart??"",today);
        const signed=confirmed(stage) && r.revisedContract>0;
        const basis=[h.id,h.qboCustomerId,h.status,cents(r.originalContract),source?.origin].join(":");
        const known = r.revisedBudget > 0 && (!!project.liveCost || !linesWithoutBudget);
        const notes = flags.map(f => f.text);
        if(project.books?.reviewOverrides)check(h.name+" · Match saved cost adjustments to the new QuickBooks budget.");
        if (!known)
            notes.push("Incomplete budget. Margin withheld.");
        if (r.remainingCost > r.committed && !h.plannedCompletion)
            notes.push("Undated costs spread over 13 weeks.");
        const officePlan=h.office?{
            management:h.office.management, admin:h.office.admin, accounting:h.office.accounting,
            total:cents(officeTotal(h.office)),rate:cents(rateFor(h.office)),included:cents(h.office.included),
            draft:h.office.draft||!project.allocation||labor.invalid,basis:h.office.basis
        }:undefined;
        if(project.allocation?.credit) notes.push("Office pay already in the job budget · $"+project.allocation.credit.toLocaleString("en-US")+". Count the pay only once.");
        const estimates=links.get(h.id)?.unique_job?(source?.estimates??[]).map(e=>({
            url:qboLink("Estimate",e.id)!,number:e.number??"",amount:cents(e.amount),status:e.status
        })):undefined;
        const link=links.get(h.id);
        const basisForBuild=forecastConstructionInput(h.p5Id,project.books,{
            linked:!!(link?.leaf&&link.unique_job&&link.cap),
            estimates:source?.estimates,changes:project.changeOrders
        },{active:!!(source?.active&&connected&&connection[0]?.same_company),lastComplete,contract:cents(r.originalContract)});
        if(basisForBuild!==undefined)construction.set(h.id,basisForBuild);
        // Use one source of line status. A populated budget is not proof
        // that the work is done. Local completion is an explicit job decision.
        const localCosts=project.lines.map(l=>({
            documentKeys:l.costs.map(c=>c.txnType+":"+c.qboId),
            division:l.division,price:cents(l.price),budget:l.budget===null?null:cents(l.budget),
            actual:cents(l.actual),committed:cents(l.committed),complete:l.progress==="complete"
        }));
        const costLines=project.books?.lines.filter(l=>l.key.startsWith("Estimate:")&&l.docId&&l.lineId).map(l=>({
            docId:l.docId,lineId:l.lineId,
            division:l.division,price:l.price,budget:l.cost,projection:project.books?.independent&&!l.nativeKey?null:l.projection,
            actual:l.actual,committed:l.committed,complete:l.complete
        }));
        return { liveCost:project.liveCost, officePlan, costLines:[...localCosts,...(costLines??[])],estimates,registryKey:h.p5Id,advanceBalance:source?.advance==null?undefined:cents(source.advance),uniqueCustomer:links.get(h.id)?.unique_job, incomePlan, incomeIssue, salaryAssigned:cents(labor.covered), salaryRemaining:cents(labor.salaryOpen), laborRemaining:cents(labor.open), stage, basis, accepted:!!source?.accepted, offer:cents(source?.offer??0), id: h.id, name: h.name, brand: h.division, status: h.status, signed, contract: cents(r.originalContract), approved: cents(r.approvedChanges), pending: cents(r.pendingChanges), collected: cents(r.collected), open: cents(r.outstanding), unbilled: cents(r.remainingToBill), budget: cents(r.revisedBudget), actual: cents(r.actualCost), paid: cents(r.paidCost), committed: cents(r.committed), remaining: cents(r.remainingCost), net: known && r.revisedContract>0 && r.projectedNetPct!==null ? cents(r.projectedNetProfit) : null, gross: known ? cents(r.projectedGrossProfit) : null, earned: cents(r.earned), held: cents(r.customerMoneyHeld), start: h.plannedStart ?? "", finish: h.plannedCompletion ?? "", notes };
    });
    const pipeline:Snapshot["pipeline"] = deals.map(d => ({ label: d.brand + " · " + d.name, stage: d.stage, amount: cents(d.amount) }));
    const source = "QuickBooks";
    const targets=new Map(documents.map(r=>[r.txn_type+":"+r.qbo_id,r]));
    for (const t of rows) {
        const kind = t.txn_type, id = kind + ":" + t.qbo_id;
        const payment=kind==="Payment"||kind==="BillPayment";
        const parent=kind==="Payment"?"Invoice":"Bill";
        // Multiple payment lines may point at the very same invoice. Distinct
        // targets, mixed jobs, credits or unapplied amounts still need review.
        const links=[...new Map((t.links??[]).map(l=>[l.TxnType+":"+l.TxnId,l] as const)).values()];
        const unique=payment&&links.length===1&&links[0].TxnType===parent&&links[0].TxnId&&Number(t.unapplied??0)===0;
        const target=unique?targets.get(parent+":"+links[0].TxnId):targets.get(id);
        const customer=target?target.customer:payment&&links.length?null:t.customer_qbo_id;
        const matches = c.projects.filter(q => q.head.qboCustomerId && q.head.qboCustomerId === customer);
        const job = matches.length===1 ? matches[0].head.id : 0;
        if(matches.length>1)warnings.push("Multiple projects share a customer. Check the project mapping before relying on job totals.");
        const party=kind==="Payment"&&target?.party?target.party:t.label??undefined;
        const label = [party, kind, t.doc_number].filter(Boolean).join(" · ");
        const link = qboLink(kind, t.qbo_id) ?? undefined;
        const open=kind==="Invoice"||kind==="Bill";
        const item = { id, job, kind, label, party, source, link, estimated: false,
            invoiceOn:kind==="Bill"?t.posted:undefined,
            paymentCostKey:kind==="BillPayment"&&unique?"Bill:"+links[0].TxnId:id,
            document:(open?t.doc_number:unique?target?.doc_number:null)??undefined,
            faceAmount:open&&!target?.split&&t.total!=null?cents(t.total)*(kind==="Bill"?-1:1):undefined,
            template:t.template??target?.template??undefined };
        if (kind === "Estimate") {
            pipeline.push({ job, label, stage: "Pending estimate", amount: cents(t.total) });
            continue;
        }
        if (kind === "Invoice") {
            const linked=c.projects.flatMap(p=>p.milestones.filter(m=>m.qboInvoiceId===t.qbo_id).map(m=>({job:p.head.id,m})));
            const milestone=linked.length===1&&linked[0].job===job&&!target?.split?linked[0].m:undefined;
            if(linked.length&&!milestone)warnings.push(label+" · Check the project and milestone links before using this invoice date.");
            const planned=milestone?.expectedOn;
            moves.push({ ...item, date: planned && planned>=today ? planned : t.due ?? "", amount: cents(t.balance),
                milestoneName:milestone?.name, invoiceOn:t.posted, needsDate:!t.due && !planned });
            continue;
        }
        if (kind === "Bill") {

            let left = cents(t.balance);
            for (const q of c.projects) {
                const share = Math.min(left, Math.max(0, q.costs.filter(l => l.txnType === "Bill" && l.qboId === t.qbo_id).reduce((s, l) => s + cents(l.unpaid), 0)));
                if (share)
                    moves.push({ ...item, needsDate:!t.due, id: id + ":" + q.head.id, job: q.head.id, amount: -share, date: t.due ?? today });
                left -= share;
            }
            if (left)
                moves.push({ ...item, needsDate:!t.due, amount: -left, date: t.due ?? today });
            continue;
        }
        const credit=kind==="Purchase"&&t.credit;
        const outflow=kind==="RefundReceipt"||kind==="BillPayment"||kind==="Purchase"&&!credit;
        const unclear=payment&&(target?.split||matches.length>1||Number(t.unapplied)>0||
            (links.length>0&&(!unique||!target||!(Number(target.total)>0))));
        const actualKind=credit?"Purchase credit":kind==="Purchase"&&target?.split?"Split purchase":kind==="Purchase"&&t.pay_type==="CreditCard"?"Card charge":
            unclear?"Payment to review":kind;
        const documentLink=unique&&!unclear&&target?{
            documentKey:parent+":"+target.qbo_id,
            faceAmount:cents(target.total!)*(outflow?-1:1),
            documentBalance:target.balance==null?undefined:cents(target.balance)*(outflow?-1:1)
        }:{};
        actuals.push({ ...item,...documentLink, date: t.posted, amount: cents(t.total)*(outflow?-1:1), kind:actualKind });
    }
    // Reuse the same open order balance as each job's budget and commitments.
    for (const line of orders) {
        const balance=c.orderBalances?.get(line.qbo_id+":"+line.line_no);
        if(balance?.review)warnings.push("PO "+(line.doc_number??line.qbo_id)+" · Verify the remaining amount. A bill could overlap this order.");
        const amount=cents(balance?.amount??line.amount);
        if (!(amount>0)) continue;
        const project=c.projects.find(q=>q.costs.some(l=>l.txnType==="PurchaseOrder" && l.qboId===line.qbo_id && l.lineNo===line.line_no))
            ??c.projects.find(q=>line.customer && q.head.qboCustomerId===line.customer);
        const phase=project?.lines.find(l=>l.costs.some(x=>x.txnType==="PurchaseOrder" && x.qboId===line.qbo_id && x.lineNo===line.line_no));
        const label=[line.vendor,"PO "+(line.doc_number??line.qbo_id),line.description].filter(Boolean).join(" · ");
        const date=line.due??phase?.endsOn??phase?.startsOn??today;

        if(!line.line_no || !project) warnings.push(label+" · check unallocated purchase order.");
        moves.push({id:"po:"+line.qbo_id+":"+(line.line_no??0),label,job:project?.head.id??0,amount:-amount,date,kind:"Purchase order",
            source,needsDate:!line.due,estimated:false,included:!!project,committed:true,link:qboLink("PurchaseOrder",line.qbo_id)??undefined});
    }
    if(templateReport?.raw){
        warnings.push(...templateReport.raw.review);
        for(const t of templateReport.raw.rows){
            const project=c.projects.find(p=>t.project?p.books?.project===t.project:t.customer && p.head.qboCustomerId===t.customer);
            if ((t.customer||t.project) && !project) {
                warnings.push(t.name+" · link the recurring expense to a job. Excluded until matched.");
                continue;
            }
            if (t.date<today && t.repeat==="Once") {
                warnings.push(t.name+" · template date has passed. Check the next payment.");
                continue;
            }
            const label=t.vendor && !t.name.toLowerCase().includes(t.vendor.toLowerCase())?t.vendor+" · "+t.name:t.name;
            const kind=expenseKind(t.account || label);
            const category=kind==="Overhead"?expenseKind(label):kind;
            moves.push({id:"template:"+t.id,template:t.id,label,party:t.vendor,job:project?.head.id??0,amount:-t.amount,date:t.date,
                kind:category,source:"QuickBooks schedule",estimated:true,included:true,repeat:t.repeat,end:t.end,anchor:t.anchor});
            if(t.source!=="Purchase")warnings.push(label+" · estimated on the template date. Verify the "+t.source.toLowerCase()+" settlement date.");
        }
    }
    for (const j of jobs) {
        const project = c.projects.find(q => q.head.id === j.id)!;
        if(project.milestones.length)j.drawLedger=registryLedger(today,j.contract,project.milestones,id=>{
            const doc=targets.get("Invoice:"+id);
            const linked=c.projects.flatMap(p=>p.milestones.filter(m=>m.qboInvoiceId===id));
            if(!doc||doc.split||!doc.customer||doc.customer!==project.head.qboCustomerId||j.uniqueCustomer===false||
                !doc.total||doc.balance==null||linked.length!==1){
                check(j.name+" · Check the invoice linked to the milestone.");
                return;
            }
            return {id:"Invoice:"+id,number:doc.doc_number||id,link:qboLink("Invoice",id)??undefined,
                face:cents(doc.total),open:cents(doc.balance),on:doc.posted??undefined};
        });
        if (j.remaining>0) {
            for (const l of project.lines) {
                const amount=cents(l.remaining)-cents(l.committed);
                if (amount<=0 || (!l.endsOn && !l.startsOn)) continue;
                moves.push({id:"line:"+l.id,label:l.title,date:l.endsOn??l.startsOn??"",job:j.id,kind:l.internal&&l.p5Labor?.open===amount/100?"Job labor":"Project cost",
                    salaryRemaining:cents(l.p5Labor?.salaryOpen??0), laborRemaining:cents(l.p5Labor?.open??0),
                    source:"Job budget",amount:-amount,estimated:true,included:true});
            }
        }
        if (j.contract+j.approved<=0) continue;
        if(project.head.qboCustomerId && c.projects.some(q=>q.head.id!==j.id&&q.head.qboCustomerId===project.head.qboCustomerId))continue;
        let room = Math.max(0, Math.min(j.unbilled, j.contract + j.approved - j.collected - j.open));
        for (const m of project.milestones) {
            if (m.qboInvoiceId || m.invoiceStatus !== "not invoiced")
                continue;
            const amt = Math.min(room, Math.max(0, cents(m.amount)));
            if (amt < cents(m.amount))
                j.capped=(j.capped??0)+cents(m.amount)-amt;
            if (amt) {
                // A recorded milestone date is useful even without a collection
                // date. Never fabricate a missing milestone or revive late AR.
                moves.push({ id: "ms:" + m.id, label: m.name, date: m.expectedOn ?? "", invoiceOn:isHoldback(m.name)?undefined:m.invoiceOn??undefined,
                    amount: amt, job: j.id, kind: "Client payment", source: "Milestone", estimated: true });
            }
            room -= amt;
        }
        if(room && j.accepted && !project.milestones.some(m=>!m.qboInvoiceId)){
            const candidates=notesByInvoice.filter(n=>n.customer===project.head.qboCustomerId)
                .map(n=>({id:n.id,parts:installmentHints(n.note,room)})).filter(n=>n.parts.length);
            if(candidates.length===1){
                const {id,parts}=candidates[0];
                for(const part of parts) moves.push({
                    id:["hint",j.id,id,part.number,part.amount].join(":"),label:"Payment "+part.number+" · verify milestone",
                    job:j.id,kind:"Client payment",source:"Invoice note",amount:part.amount,estimated:true,
                    link:qboLink("Invoice",id)??undefined,date:""
                });
            }
        }
    }
    const checks=accounts.filter(a=>banks.includes(a)||a.account_type==="Credit Card").map(a=>({
        id:a.qbo_id,name:a.name,balance:a.current_balance==null?null:cents(a.current_balance),card:a.account_type==="Credit Card"
    }));
    const hierarchy = checks.some(a => a.card) ? await query<{
        id:string; parent:string|null; sub:boolean; rollup:string|null;
    }>(`SELECT qbo_id AS id, raw#>>'{ParentRef,value}' AS parent, raw->>'SubAccount'='true' AS sub,
               raw->>'CurrentBalanceWithSubAccounts' AS rollup
        FROM qbo_account WHERE active AND account_type='Credit Card'`) : [];
    const cardAccounts = checks.filter(a => a.card).map(a => {
        const meta = hierarchy.find(row => row.id === a.id);
        if (!meta || (meta.sub && !meta.parent))
            check(a.name + " · Check the card account link and subaccounts in QuickBooks.");
        return {...a, parent:meta?.parent, fromReport:report.has(a.id),
            rollup:meta?.rollup == null ? null : cents(meta.rollup)};
    });
    const cardPlan = cardSchedule(today, cents(c.liabilities.byGroup.credit_cards), cardAccounts, scheduled.filter(s => s.kind === "Card payment").map(s => ({
        id: s.id, label: s.label, reference: s.reference, date: s.on_date,
        amount: s.amount == null ? null : cents(s.amount),
    })));
    const cards = cardPlan.owed;
    moves.push(...cardPlan.moves);
    cardPlan.issues.forEach(check);
    for (const s of scheduled) {
        if (s.kind === "Card payment") continue;
        const job = Number(s.job ?? 0), project = c.projects.find(q => q.head.id === job);
        let amount = cents(s.amount ?? 0);
        if (s.kind === "Contractor") {
            const balance=subcontractBalance(amount,s.reference,s.contract_ref,project?.costs);
            if(balance.review)warnings.push(s.label+" · Check the unpaid subcontract amount. Only costs that name this subcontract reduced the hold.");
            amount=balance.remaining;
            if(amount<=0)continue;
        }
        if (s.kind === "Lender draw" && project && (project.milestones.length || project.result.invoiced > 0)) {
            warnings.push(s.label + " · Review against " + project.head.name + " payment schedule. Excluded to avoid duplicate receipts.");
            continue;
        }
        if (!amount && s.kind !== "Deadline") {
            warnings.push(s.label + " · Check missing or already allocated amount.");
            continue;
        }
        if (s.cadence && !["one_time", "once"].includes(s.cadence.toLowerCase()) && labelCadence(s.cadence) === "Once")
            warnings.push(s.label + " · Unknown frequency, next date only.");
        const committed = ["Contractor","Reimbursement"].includes(s.kind);

        if(s.kind==="Insurance"&&!s.on_date)warnings.push(s.label+" · Check next premium date and frequency. Holding one installment today. Expiration is not a billing date.");
        const date=s.on_date??(amount>0 && s.kind!=="Lender draw"?today:"");
        moves.push({ committed, needsDate:!s.on_date, id: s.id, label: s.label, amount: s.kind === "Lender draw" ? amount : -amount, job, kind: s.kind, source: "Registry", date, repeat: !s.on_date ? "Once" : labelCadence(s.cadence), end: s.stop ?? "", estimated: ["Insurance", "Lender draw"].includes(s.kind), included: ["Subscription", "Insurance", "Contractor","Debt service"].includes(s.kind) });
    }
    if (taxDue)
        moves.push({ id: "taxDue", label: "Payroll and taxes payable · confirm due date", amount: -taxDue, date: today, kind: "Payroll tax", job: 0, estimated: false, source: "Reserve hold" });
    if (c.ownerWeeklyPay > 0)
        moves.push({ id: "owners", label: "Owner compensation", amount: -cents(c.ownerWeeklyPay), date: today, repeat: "Weekly", kind: "Owner pay", job: 0, estimated: true, included: true, source: "Owner register" });
    if (c.pnl?.summary.monthlyPayroll)
        warnings.push("Payroll is in historical overhead. Use included payroll entries to set exact paydays.");
    if (!p.monthlyBurn)
        warnings.push("No average spending is available. Enter a monthly operating budget.");
    if (moves.some(m => m.repeat && m.repeat !== "Once" && m.date && m.date < today))
        warnings.push("Past renewals roll forward. Check missed payments against bills.");

    const overhead=splitExpenses(c.pnl?.accounts??[],cents(p.monthlyBurn),
        cents(Math.max(0,c.monthlyOwnerPay-(c.pnl?.summary.monthlyOwnerPayInOverhead??0))));
    const costsPosted=c.projects.flatMap(q=>q.costs.filter(l=>l.date&&l.date<=today&&(l.paid||l.unpaid)).map(l=>({
        job:q.head.id, date:l.date!, name:l.txnType==="TimeActivity"?"Job labor":l.vendor||l.itemName||l.accountName||l.txnType,
        amount:cents(l.paid+l.unpaid),paid:cents(l.paid)
    })));
    const start=await startingValues();
    if(!start&&process.env.P5_OBJECT_STORAGE_ENABLED==="true")warnings.push("Check owner draws and the starting budget. The private plan was unavailable.");
    const ownerDraw=start?await drawPosition(start,today,warnings).catch(()=>{
        warnings.push("Check owner draws. QuickBooks matching is unavailable.");
        return {date:start.issued,total:start.paid*start.each,remaining:start.paid*start.each,cleared:start.cleared*start.each};
    }):undefined;
    const ownerPayPosted=await query<{id:string;date:string;amount:string;owner:string}>(`SELECT t.qbo_id AS id,t.txn_date::text AS date,t.total AS amount,concat_ws(' ',t.raw#>>'{EntityRef,name}',equity.name) AS owner
      FROM qbo_txn t JOIN qbo_account bank ON bank.qbo_id=t.raw#>>'{AccountRef,value}'
      JOIN qbo_account equity ON equity.qbo_id=t.raw#>>'{Line,0,AccountBasedExpenseLineDetail,AccountRef,value}'
      WHERE t.txn_type='Purchase' AND t.txn_date BETWEEN (date_trunc('year',$1::date)-interval '1 year')::date-3 AND $1::date
        AND bank.account_type='Bank' AND bank.sub_type='Checking' AND equity.account_type='Equity'
        AND coalesce(t.raw->>'Credit','false')='false' AND jsonb_array_length(t.raw->'Line')=1
        AND lower(equity.name) ~ '(draw|distribution)' AND t.total>0
        AND bank.synced_at>=t.synced_at-interval '5 minutes'`,[today]);
    const identifiedDraws=ownerPayPosted.flatMap(x=>{
        const owner=ownerIdentity(x.owner);
        if(!owner){
            check("Confirm who received checking withdrawal #"+x.id+" on "+x.date+". Check the payee before counting it toward owner pay.");
            return [];
        }
        return [{id:x.id,date:x.date,amount:cents(x.amount),owner}];
    });
    // Fixed plan year. Do not move the deadline each time QuickBooks syncs.
    // A separate funded account or protected amount is unavailable now.
    const {reserves:reserved,taxReserve}=await forecastSettings();
    const taxBasis={rate:taxReserve.rate,confirmed:taxReserve.rateConfirmedByCpa,book:cents(c.cash.taxReserve),
        calculated:cents(p.taxSetAside),source:c.taxBasis};
    // P5's minimum is a required year-end plan balance, never opening savings.
    const reserveBuild={start:"2026-12-23",finish:"2027-12-23",required:cents(100_000),
        protected:Math.max(0,cents(c.cash.operatingReserve),cents(reserved.otherProtectedReserves))};
    const openReceipts=moves.filter(m=>m.source==="QuickBooks"&&m.kind==="Invoice").reduce((s,m)=>s+m.amount,0);
    const openBills=moves.filter(m=>m.source==="QuickBooks"&&m.kind==="Bill").reduce((s,m)=>s-m.amount,0);
    if(openReceipts!==ar || openBills!==ap)
        check("Open documents and the company totals disagree. Check the latest payments, bills and credits.");
    const snapshot:Snapshot={ reconciliation:checks,today,taxBasis,reserveBuild,reserveAccountsVerified,integrityChecks:[...new Set(integrityChecks)],ownerPayPosted:identifiedDraws, ownerDraw, sync, overhead, costsPosted, actualSync, actualMonths:history?actualMonths(history.report):[], recurringSync, postedTemplates:posted, balanceSync, connected, fresh, warnings: [...new Set(warnings)], accounts: banks.map(a => ({ name: a.name, balance: cents(a.current_balance ?? 0) })), bank, operating: cents(c.cash.operating), savings: cents(c.cash.operatingReserve + c.cash.taxReserve), undeposited: cents(c.cash.undeposited), held, tax: Math.max(cents(p.taxSetAside), cents(c.cash.taxReserve)), reserve: Math.max(cents(p.reserves), cents(c.cash.operatingReserve)), cards, taxDue, burn: cents(p.monthlyBurn), ar, ap, overdue: cents(c.overdueInvoices), ytd: c.pnl ? cents(c.ytdNetIncome) : null, jobs, moves, pipeline, actuals };
    snapshot.collectionHistory=collectionHistory(rows,documents,historyFrom,today);
    if(start){
        try{
            const schedule=openSchedule(start.salt);
            const settled=closedStageInvoices(documents,c.projects,schedule.asOf,today,id=>qboLink("Invoice",id)??undefined);
            return {snapshot:progressSnapshot(snapshot,schedule,settled,construction),projects:c.projects,links,advanceChecks};
        }
        catch{warnings.push("Project payment plan unavailable. Verify the expected checks before using cash projections.")}
    }
    if(process.env.P5_OBJECT_STORAGE_ENABLED==="true"){
        snapshot.progressFailed=true;
        snapshot.warnings=[...new Set(warnings)];
    }
    return {snapshot,projects:c.projects,links,advanceChecks};
}

export type FinancialLine = {
    key:string; division:string; label:string; vendor:string; source:string;
    budget:number|null; price:number|null; actual:number; paid:number; committed:number;
    billed:number; collected:number; open:number;
};
export type FinancialDetails = {
    sync:string; basis:string;
    months:{month:string;income:number|null;gross:number|null;net:number|null}[];
    jobs:{id:number;p5Id:string;project:string;name:string;flags:string[];lines:FinancialLine[]}[];
    documents:{id:string;job:number;kind:string;number:string;date:string;due:string;customer:string;
        status:string;amount:number;open:number|null;link:string}[];
};

/** Read the same posted P&L and project books as the forecast. No private
 * notes, payment details or raw provider payloads are sent to the browser. */
export async function readFinancialDetails():Promise<FinancialDetails>{
    const [company,history,docs]=await Promise.all([forecastCompany(),forecastHistory(),
        query<{txn_type:string;qbo_id:string;doc_number:string|null;posted:string|null;due:string|null;
            customer_qbo_id:string|null;customer:string|null;status:string;total:string;balance:string|null}>(`
          SELECT t.txn_type,t.qbo_id,t.doc_number,t.txn_date::text AS posted,t.due_date::text AS due,
            t.customer_qbo_id,c.display_name AS customer,t.total,t.balance,
            CASE WHEN lower(coalesce(t.raw->>'TxnStatus','')) IN ('void','voided')
              OR (t.total=0 AND t.raw->>'PrivateNote' ILIKE 'Voided%') THEN 'Void'
              WHEN t.txn_type='Estimate' THEN coalesce(t.raw->>'TxnStatus','Unknown')
              WHEN t.txn_type='Payment' THEN 'Payment'
              WHEN t.txn_type='CreditMemo' THEN 'Credit'
              WHEN t.total=0 THEN 'Zero net'
              WHEN t.balance IS NULL THEN 'Check balance'
              WHEN t.balance=0 THEN 'Settled'
              WHEN t.balance<t.total THEN 'Part paid' ELSE 'Open' END AS status
          FROM qbo_txn t LEFT JOIN qbo_customer c ON c.qbo_id=t.customer_qbo_id
          WHERE t.txn_type IN ('Invoice','Estimate','CreditMemo','Payment') AND t.total IS NOT NULL
          ORDER BY t.txn_date DESC NULLS LAST,t.txn_type,t.qbo_id`)]);
    const report=history?.report;
    const months=(report?.periods??[]).flatMap((p,i)=>{
        const month=(p.start||p.end||"").slice(0,7);
        if(!/^\d{4}-\d{2}$/.test(month))return [];
        const total=(key:"Income"|"GrossProfit"|"NetIncome")=>{
            const value=report?.totals[key]?.[i];
            return value==null?null:cents(value);
        };
        return [{month,income:total("Income"),gross:total("GrossProfit"),net:total("NetIncome")}];
    });
    const matching=(customer:string|null)=>company.projects.filter(p=>customer&&p.head.qboCustomerId===customer);
    const documents=docs.map(d=>{
        const matches=matching(d.customer_qbo_id);
        return {id:d.txn_type+":"+d.qbo_id,job:matches.length===1?matches[0].head.id:0,kind:d.txn_type,
            number:d.doc_number??"",date:d.posted??"",due:d.due??"",customer:d.customer??"",status:d.status,
            amount:cents(d.total)*(d.txn_type==="CreditMemo"?-1:1),
            open:d.txn_type==="Invoice"&&d.balance!=null?cents(d.balance):null,
            link:qboLink(d.txn_type,d.qbo_id)??""};
    });
    const jobs=company.projects.map(p=>{
        const b=p.books;
        const flags=new Set<string>([...(b?.notes??[]),...p.warnings.map(w=>w.text)]);
        if(b?.stale)flags.add("Refresh QuickBooks before relying on this project.");
        if(b?.estimates.length&&b.price!==cents(p.result.revisedContract))
            flags.add("Accepted estimates differ from the project contract. Check changes and revisions.");
        if(b?.complete&&b.budget!==cents(p.result.revisedBudget))
            flags.add("The project budget and QuickBooks cost totals differ.");
        if(matching(p.head.qboCustomerId).length>1)flags.add("Several jobs share this customer. Reconcile before combining costs.");
        const lines:FinancialLine[]=[];
        if(b){
            // A locked independent budget can coexist with estimates. Do not
            // present both sets of costs as additive, or count budget revenue twice.
            const nativeKeys=new Set(b.native?.items.map(x=>x.key));

            for(const l of b.lines){
                const native=nativeKeys.has(l.key);
                const cost=b.independent&&!native&&!l.source.includes("QuickBooks budget")?null:l.cost;
                lines.push({key:l.key,division:l.division,label:l.label,
                    vendor:[...new Set(l.costs.map(x=>x.vendor).filter(Boolean))].join(", "),
                    source:l.source,budget:cost,price:native&&b.estimates.length?null:l.price,actual:l.actual,paid:l.paid,
                    committed:l.committed,billed:l.billed,collected:l.collected,open:l.open});
            }
        }else for(const l of p.lines){
            lines.push({key:"local:"+l.id,division:l.division,label:l.title,vendor:l.vendorName??"",source:"P5 budget",
                budget:l.budget==null?null:cents(l.budget),price:cents(l.price),actual:cents(l.actual),paid:cents(l.paid),
                committed:cents(l.committed),billed:0,collected:0,open:0});
        }
        for(const cost of b?.loose??p.unassigned) lines.push({
            key:"cost:"+cost.key,division:"",label:cost.itemName||cost.accountName||cost.txnType,vendor:cost.vendor??"",
            source:"Unassigned "+cost.txnType+" "+(cost.docNumber??""),budget:null,price:null,
            actual:cents(cost.paid+cost.unpaid),paid:cents(cost.paid),committed:cents(cost.committed),billed:0,collected:0,open:0
        });
        return {id:p.head.id,p5Id:p.head.p5Id,project:b?.project??"",name:p.head.name,flags:[...flags],lines};
    });
    return {sync:history?new Date(history.syncedAt).toISOString():"",basis:report?.basis??"",months,jobs,documents};
}
