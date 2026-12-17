import { balanceByAccount } from "../../../lib/finance/qbo/balance.ts";
import type { RawReport } from "../../../lib/finance/qbo/reports.ts";
import { query } from "../../../lib/db.ts";
import { loadCompany, qboLink } from "../../../lib/finance/dashboard.ts";
import { loadFinanceSettings } from "../../../lib/finance/settings.ts";
import { day, cents, cadences, periodEnd, type Snapshot, type Move, type Job, type Cadence } from "./model.ts";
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
};
const labelCadence = (value: string | null): Cadence => cadences.find(c => c.toLowerCase() === value?.toLowerCase()) ?? "Once";
const scheduleSql = `
SELECT 'sub:'||id AS id, 'Subscription' AS kind, vendor_name||' · '||product AS label, amount,
 next_renewal::text AS on_date, CASE WHEN auto_renew THEN cadence ELSE 'Once' END AS cadence,
 null::text AS stop, null::bigint AS job,null::text AS reference FROM subscription_registry WHERE active
UNION ALL SELECT 'policy:'||id,'Insurance',carrier||' · '||policy_type,premium,expires_on::text,cadence,null,null,null FROM insurance_policy WHERE active
UNION ALL SELECT 'debt:'||id,CASE WHEN kind='card' THEN 'Card payment' ELSE 'Debt service' END,lender,scheduled_payment,next_payment_on::text,payment_cadence,maturity_on::text,null,qbo_account_id FROM debt_instrument WHERE active AND current_balance>0
UNION ALL SELECT 'obligation:'||id,'Deadline',name,0,due_on::text,recurrence,null,null,null FROM corporate_obligation WHERE completed_at IS NULL
UNION ALL SELECT 'reimburse:'||id,'Reimbursement',vendor_name,amount,null,null,null,project_id,null FROM owner_reimbursement WHERE status='approved' AND qbo_txn_id IS NULL
UNION ALL SELECT 'draw:'||id,'Lender draw','Draw '||draw_number||' · '||status,coalesce(amount_approved,amount_requested),null,null,null,project_id,null FROM lender_draw WHERE status IN ('approved','submitted')
UNION ALL SELECT 'trade:'||s.id,'Contractor',v.display_name||' · '||s.reference,s.original_amount+s.approved_changes,null,null,null,s.project_id,v.qbo_vendor_id FROM subcontract s JOIN vendor_profile v ON v.id=s.vendor_id WHERE s.status IN ('executed','in_progress','complete') AND s.qbo_purchase_order_id IS NULL`;
export async function readSources(): Promise<Snapshot> {
    const today = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Boise", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
    const settings = await loadFinanceSettings();
    const [c, accounts, rows, scheduled, deals, connection, sheet, accepted] = await Promise.all([
        loadCompany(settings),
        query<{
            qbo_id: string;
            name: string;
            account_type: string;
            current_balance: string | null;
            acct_num: string | null;
            sub_type: string | null;
        }>(`SELECT qbo_id,name,account_type,current_balance,acct_num,sub_type FROM qbo_account WHERE active AND account_type IN ('Bank','Accounts Receivable','Accounts Payable','Credit Card')`),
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
        }>(`
      SELECT t.txn_type,t.qbo_id,t.doc_number,t.due_date::text AS due,t.txn_date::text AS posted,t.customer_qbo_id,
      coalesce(c.display_name,v.display_name) AS label,t.balance,t.total,t.raw->>'PaymentType' AS pay_type
      FROM qbo_txn t LEFT JOIN qbo_customer c ON c.qbo_id=t.customer_qbo_id LEFT JOIN qbo_vendor v ON v.qbo_id=t.vendor_qbo_id
      WHERE (t.txn_type IN ('Invoice','Bill') AND t.balance>0) OR
      (t.txn_type IN ('BillPayment','Payment','Purchase','Deposit','Transfer','Estimate') AND t.txn_date BETWEEN $1 AND $2 AND t.total>0 AND
      (t.txn_type<>'Estimate' OR t.raw->>'TxnStatus'='Pending')) ORDER BY t.txn_date DESC,t.qbo_id`, [day(today, -365), today]),
        query<Row>(scheduleSql),
        query<{
            name: string;
            brand: string;
            stage: string;
            amount: string;
        }>(`SELECT name,brand,stage,coalesce(estimate_amount,estimated_value,0) AS amount FROM deal
    WHERE closed_at IS NULL AND stage NOT IN ('Closed Won','Closed Lost') ORDER BY amount DESC,received_at DESC`),
        query<{
            ok: boolean;
        }>(`SELECT EXISTS (SELECT 1 FROM qbo_connection WHERE refresh_expires_at>now()) AS ok`),
        query<{
            raw: RawReport;
            synced_at: string;
        }>(`SELECT raw,synced_at FROM qbo_report WHERE report_key='cash-balance' AND synced_at>now()-interval '36 hours' AND period_end >= $1`, [day(today, -1)]),
        query<{
            customer_qbo_id: string;
        }>(`SELECT DISTINCT customer_qbo_id FROM qbo_txn WHERE txn_type='Estimate' AND raw->>'TxnStatus' IN ('Accepted','Closed')`)
    ]);
    const warnings = [...c.gaps], moves: Move[] = [], actuals: Move[] = [];
    const sync = c.lastSync.at ? new Date(c.lastSync.at).toISOString() : "";
    const connected = !!connection[0]?.ok;
    const report = balanceByAccount(sheet[0]?.raw ?? {});
    if (!report.size)
        warnings.push("Balance sheet check pending. Refresh QuickBooks to verify liability signs.");
    if (!scheduled.some(s => s.kind === "Subscription"))
        warnings.push("No active subscriptions registered. Check recurring expenses.");
    if (!scheduled.some(s => s.kind === "Insurance"))
        warnings.push("No active insurance policies registered.");
    for (const a of accounts) {
        const amount = report.get(a.qbo_id);
        if (amount !== undefined)
            a.current_balance = String(amount);
        else if (report.size && Number(a.current_balance))
            warnings.push("An account is missing from the balance sheet. Review the sync.");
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
    const held = Math.max(owed("customer_deposits"), cents(c.position.heldFromProjects)), cards = owed("credit_cards"), taxDue = owed("payroll") + owed("taxes");
    const banks = accounts.filter(a => a.account_type === "Bank" && a.sub_type !== "UndepositedFunds");
    const fresh = !!(connected && sync && Date.now() - Date.parse(sync) < 36 * 3600000 && c.lastSync.status === "succeeded" && banks.length && banks.every(a => a.current_balance !== null));
    if (!fresh)
        warnings.unshift("QuickBooks is disconnected, incomplete or over 36 hours old. Update before using this forecast.");
    if (!c.pnl || Date.now() - new Date(c.pnl.syncedAt).getTime() > 36 * 3600000)
        warnings.push("The profit and loss report is missing or stale.");
    const p = c.position, bank = banks.reduce((s, a) => s + cents(a.current_balance ?? 0), 0);
    if (bank !== cents(c.cash.operating + c.cash.operatingReserve + c.cash.taxReserve))
        warnings.push("Bank balances differ from the account sync. Review the balance sheet.");
    const ar = cents(c.openInvoices), ap = cents(c.openBills);
    for (const [type, expected] of [["Accounts Receivable", ar], ["Accounts Payable", ap]] as const) {
        const items = accounts.filter(a => a.account_type === type);
        if (!items.length || items.some(a => a.current_balance === null) || items.reduce((s, a) => s + cents(a.current_balance ?? 0), 0) !== expected)
            warnings.push(type + " does not reconcile to open documents. Check credits, unapplied money and the latest sync.");
    }
    const jobs: Job[] = c.projects.map(({ head: h, result: r, linesWithoutBudget, warnings: flags,companyOverheadRateUsed }) => {
        const signed = !["Draft", "Proposal", "Contract Pending"].includes(h.status) && r.revisedContract > 0;
        if (signed && !accepted.some(a => a.customer_qbo_id && a.customer_qbo_id === h.qboCustomerId))
            warnings.push(h.name + " · Verify contract acceptance. Registry value only.");
        const known = r.revisedBudget > 0 && !linesWithoutBudget;
        const notes = flags.map(f => f.text);
        if (signed && !known)
            notes.push("Incomplete budget. Margin withheld.");
        if (signed && r.remainingCost > 0 && !h.plannedCompletion)
            notes.push("Undated costs spread over 13 weeks.");
        if (signed && notes.length)
            warnings.push(h.name + " · " + notes.join(" "));
        return { id: h.id, name: h.name, brand: h.division, status: h.status, signed, contract: cents(r.originalContract), approved: cents(r.approvedChanges), pending: cents(r.pendingChanges), collected: cents(r.collected), open: cents(r.outstanding), unbilled: cents(r.remainingToBill), budget: cents(r.revisedBudget), actual: cents(r.actualCost), paid: cents(r.paidCost), committed: cents(r.committed), remaining: cents(r.remainingCost), net: known && signed && c.pnl && companyOverheadRateUsed>0 ? cents(r.projectedNetProfit) : null, gross: known ? cents(r.projectedGrossProfit) : null, earned: cents(r.earned), held: cents(r.customerMoneyHeld), start: h.plannedStart ?? "", finish: h.plannedCompletion ?? "", notes };
    });
    const pipeline = deals.map(d => ({ label: d.brand + " · " + d.name, stage: d.stage, amount: cents(d.amount) }));
    const source = "QuickBooks";
    for (const t of rows) {
        const kind = t.txn_type, id = kind + ":" + t.qbo_id;
        const job = c.projects.find(q => q.head.qboCustomerId && q.head.qboCustomerId === t.customer_qbo_id)?.head.id ?? 0;
        const label = [t.label, kind, t.doc_number].filter(Boolean).join(" · ");
        const link = qboLink(kind, t.qbo_id) ?? undefined;
        const item = { id, job, kind, label, party: t.label ?? undefined, source, link, estimated: false };
        if (kind === "Estimate") {
            pipeline.push({ label, stage: "Pending estimate", amount: cents(t.total) });
            continue;
        }
        if (kind === "Invoice") {
            moves.push({ ...item, date: t.due ?? "", amount: cents(t.balance) });
            continue;
        }
        if (kind === "Bill") {
            let left = cents(t.balance);
            for (const q of c.projects) {
                const share = Math.min(left, Math.max(0, q.costs.filter(l => l.txnType === "Bill" && l.qboId === t.qbo_id).reduce((s, l) => s + cents(l.unpaid), 0)));
                if (share)
                    moves.push({ ...item, id: id + ":" + q.head.id, job: q.head.id, amount: -share, date: t.due ?? "" });
                left -= share;
            }
            if (left)
                moves.push({ ...item, amount: -left, date: t.due ?? "" });
            continue;
        }
        actuals.push({ ...item, date: t.posted, amount: cents(t.total) * (["BillPayment", "Purchase"].includes(kind) ? -1 : 1), kind: t.pay_type === "CreditCard" ? "Card charge" : kind });
    }
    for (const j of jobs) {
        if (!j.signed)
            continue;
        const project = c.projects.find(q => q.head.id === j.id)!;
        let room = Math.max(0, Math.min(j.unbilled, j.contract + j.approved - j.collected - j.open));
        for (const m of project.milestones) {
            if (m.qboInvoiceId || m.invoiceStatus !== "not invoiced")
                continue;
            const amt = Math.min(room, Math.max(0, cents(m.amount)));
            if (amt < cents(m.amount))
                warnings.push(j.name + " · Scheduled payments capped at the unbilled balance.");
            if (amt)
                moves.push({ id: "ms:" + m.id, label: m.name, date: m.expectedOn ?? "", amount: amt, job: j.id, kind: "Client payment", source: "Milestone", estimated: true });
            room -= amt;
        }
        if (room)
            warnings.push(j.name + " · Part of the contract has no payment schedule.");
        let remaining = j.remaining;
        for (const l of project.lines) {
            if (l.remaining <= 0 || !remaining || (!l.endsOn && !l.startsOn))
                continue;
            const amt = Math.min(remaining, cents(l.remaining));
            moves.push({ id: "line:" + l.id, label: l.title, date: l.endsOn ?? l.startsOn ?? "", job: j.id, kind: "Project cost", source: "Job budget", amount: -amt, estimated: true, included: true });
            remaining -= amt;
        }
    }
    if (c.overdueInvoices > 0)
        warnings.push("Overdue invoices need new collection dates. They are excluded until scheduled.");
    let cardLeft = cards;
    for (const s of scheduled) {
        const job = Number(s.job ?? 0), project = c.projects.find(q => q.head.id === job);
        let amount = cents(s.amount ?? 0);
        if (s.kind === "Card payment") {
            amount = Math.min(amount, cardLeft);
            cardLeft -= amount;
        }
        if (s.kind === "Contractor") {
            if (!s.reference || !project || scheduled.filter(t => t.job === s.job && t.reference === s.reference && t.kind === s.kind).length !== 1) {
                warnings.push(s.label + " · Confirm subcontract balance and enter any outstanding amount in the plan.");
                continue;
            }
            amount -= project.costs.filter(e => e.vendorId === s.reference).reduce((n, e) => n + cents(e.paid + e.unpaid + e.committed), 0);
            if (amount <= 0)
                continue;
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
        moves.push({ id: s.id, label: s.label, amount: s.kind === "Lender draw" ? amount : -amount, job, kind: s.kind, source: "Registry", date: s.on_date ?? "", repeat: s.kind === "Card payment" ? "Once" : labelCadence(s.cadence), end: s.stop ?? "", estimated: ["Insurance", "Lender draw", "Contractor"].includes(s.kind), included: ["Subscription", "Insurance", "Contractor"].includes(s.kind) });
    }
    if (cardLeft)
        moves.push({ id: "cards", label: "Card balance · confirm due date", amount: -cardLeft, date: today, kind: "Card payment", job: 0, estimated: false, source: "Reserve hold" });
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
    if (moves.some(m => m.date > periodEnd(today)))
        warnings.push("Some payments fall beyond the 24-month forecast.");
    return { today, sync, balanceSync: sheet[0]?.synced_at ? new Date(sheet[0].synced_at).toISOString() : "", connected, fresh, warnings: [...new Set(warnings)], accounts: banks.map(a => ({ name: a.name, balance: cents(a.current_balance ?? 0) })), bank, operating: cents(c.cash.operating), savings: cents(c.cash.operatingReserve + c.cash.taxReserve), undeposited: cents(c.cash.undeposited), held, tax: Math.max(cents(p.taxSetAside), cents(c.cash.taxReserve)), reserve: Math.max(cents(p.reserves), cents(c.cash.operatingReserve)), cards, taxDue, burn: cents(p.monthlyBurn), ar, ap, overdue: cents(c.overdueInvoices), ytd: c.pnl ? cents(c.ytdNetIncome) : null, jobs, moves, pipeline, actuals };
}
