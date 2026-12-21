/**
 * Read-only P5 growth reporting. The caller authorizes the viewer, restricts
 * ownerId exactly as on the lead board, and opts in to finance separately.
 * The selected period follows deals by date received, through their latest
 * outcome. Open work and today's clocks are always the current snapshot.
 */
import { growthAttribution } from "../../lib/leads/growthAttribution.ts";
import { LEGACY_RESPONSE_CUTOFF } from "../../lib/leads/follow-up.ts";
import { BRANDS, DEAL_STAGES, isClosed, type DealStage } from "../../lib/leads/types.ts";

export type GrowthOptions = {
  ownerId: number | null;
  timeZone?: string;
  start?: string;
  end?: string;
  dueDay?: string;
  includeFinance?: boolean;
};

export type GrowthSource = {
  source: string;
  code: string | null;
  leads: number;
  qualified: number;
  booked: number;
  held: number;
  won: number;
  lost: number;
  /** Known contract amounts only, never the customer's planning estimate. */
  wonValue: number | null;
  wonValueKnown: number;
  /** Measurable projected net profit only, as calculated by Finance. */
  expectedProfit: number | null;
  profitKnown: number;
};

export type GrowthMetrics = {
  start: string;
  end: string;
  dueDay: string;
  today: number;
  week: number;
  month: number;
  monthByBrand: {brand: string; qualified: number}[];
  open: number;
  openValue: number | null;
  openValueKnown: number;
  stages: {stage: DealStage; count: number}[];
  unassigned: number;
  overdue: number;
  dueToday: number;
  dueOnDay: number;
  dueInRange: number;
  missingDate: number;
  estimatesSent: number;
  estimatesDue: number;
  pendingDecisions: number;
  waiting: number;
  needsReply: number;
  upcomingAppointments: number;
  firstAttempts: number;
  onTime: number;
  missingAttempt: number;
  unverifiedAttempts: number;
  medianMinutes: number | null;
  activeProjects: number | null;
  total: GrowthSource;
  sources: GrowthSource[];
};

type Period = {
  today: string; monday: string; month: string;
  start: string; end: string; dueDay: string; timeZone: string;
};

function checkDate(day: string) {
  if (!/^\d{4}-\d\d-\d\d$/.test(day) || !Number.isFinite(Date.parse(day)) ||
      new Date(day).toISOString().slice(0, 10) !== day) throw new RangeError("Invalid reporting day");
  return day;
}

function shift(day: string, days: number) {
  const date = new Date(day);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

/** Shift calendar dates, never instants, so the weeks spanning DST still have seven local days. */
export function growthPeriod(options: GrowthOptions, now: Date): Period {
  if (options.ownerId !== null && (!Number.isSafeInteger(options.ownerId) || options.ownerId <= 0)) {
    throw new RangeError("Invalid owner");
  }
  const timeZone = options.timeZone ?? "America/Boise";
  const parts = new Intl.DateTimeFormat("en-US", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" })
    .formatToParts(now);
  const today = ["year", "month", "day"].map(k => parts.find(p => p.type === k)!.value).join("-");
  const monday = shift(today, -((new Date(today).getUTCDay() + 6) % 7));
  const month = today.slice(0, 7) + "-01";
  const end = checkDate(options.end ?? today);
  const start = checkDate(options.start ?? shift(end, -29));
  if (start > end) throw new RangeError("Start must be on or before end");
  return { today, monday, month, start, end, dueDay: checkDate(options.dueDay ?? today), timeZone };
}

type Deal = {
  id: string;
  stage: DealStage;
  brand: string | null;
  received: string;
  unassigned: boolean;
  estimated_value: string | null;
  due: string | null;
  overdue: boolean;
  upcoming: boolean;
  attempted: boolean;
  reached: boolean;
  blocked: boolean;
  inbound: boolean;
  legacy: boolean;
  on_time: boolean;
  minutes: number | null;
  booked: boolean;
  held: boolean;
  qualified: boolean;
  lead_source: string;
  lead_source_detail: string | null;
  original_campaign: string | null;
  utm: Record<string, string> | null;
};
type Finance = {
  activeProjects: number | null;
  byDeal: Map<string, {contract: number; profit: number | null}>;
};

const empty = (source: string, code: string | null): GrowthSource => ({
  source, code, leads: 0, qualified: 0, booked: 0, held: 0, won: 0, lost: 0,
  wonValue: null, wonValueKnown: 0, expectedProfit: null, profitKnown: 0,
});
const addMoney = (base: number | null, value: number) =>
  (Math.round((base ?? 0) * 100) + Math.round(value * 100)) / 100;

function isQualified(row: Deal) {
  return row.qualified || row.stage === "Closed Won";
}

function accumulate(group: GrowthSource, row: Deal, finance?: Finance) {
  group.leads++;
  if (isQualified(row)) group.qualified++;
  if (row.booked || row.held || row.stage === "Appointment Scheduled") group.booked++;
  if (row.held) group.held++;
  if (row.stage === "Closed Lost") group.lost++;
  if (row.stage !== "Closed Won") return;
  group.won++;
  const contract = finance?.byDeal.get(row.id);
  if (!contract) return;
  group.wonValue = addMoney(group.wonValue, contract.contract);
  group.wonValueKnown++;
  if (contract.profit !== null) {
    group.expectedProfit = addMoney(group.expectedProfit, contract.profit);
    group.profitKnown++;
  }
}

function inRange(r: Period, day: string) {
  return day >= r.start && day <= r.end;
}

export function summariseGrowth(rows: Deal[], r: Period, finance?: Finance): GrowthMetrics {
  const stages = DEAL_STAGES.filter(s => !isClosed(s)).map(stage => ({stage, count: 0}));
  const byBrand = new Map<string, number>(BRANDS.map(brand => [brand, 0] as const));
  const result: GrowthMetrics = {
    start: r.start, end: r.end, dueDay: r.dueDay,
    today: 0, week: 0, month: 0, monthByBrand: [], open: 0, openValue: null, openValueKnown: 0,
    stages, unassigned: 0, overdue: 0, dueToday: 0, dueOnDay: 0, dueInRange: 0,
    missingDate: 0, estimatesSent: 0, estimatesDue: 0, pendingDecisions: 0, waiting: 0, needsReply: 0,
    upcomingAppointments: 0, firstAttempts: 0, onTime: 0, missingAttempt: 0,
    unverifiedAttempts: 0, medianMinutes: null, activeProjects: finance?.activeProjects ?? null,
    total: empty("Total", null), sources: [],
  };
  const sources = new Map<string, GrowthSource>();
  const minutes: number[] = [];
  for (const row of rows) {
    if (row.received === r.today) result.today++;
    if (row.received >= r.monday && row.received <= r.today) result.week++;
    if (row.received >= r.month && row.received <= r.today) {
      result.month++;
      if (isQualified(row)) {
        const brand = row.brand && byBrand.has(row.brand) ? row.brand : "Other";
        byBrand.set(brand, (byBrand.get(brand) ?? 0) + 1);
      }
    }
    if (!isClosed(row.stage)) {
      result.open++;
      const stage = stages.find(s => s.stage === row.stage);
      if (stage) stage.count++;
      if (row.unassigned) result.unassigned++;
      if (row.estimated_value !== null) {
        result.openValue = addMoney(result.openValue, Number(row.estimated_value));
        result.openValueKnown++;
      }
      if (row.due === null) result.missingDate++;
      else {
        if (row.overdue) result.overdue++;
        else if (row.due === r.today) result.dueToday++;
        if (row.due === r.dueDay) result.dueOnDay++;
        if (inRange(r, row.due)) result.dueInRange++;
      }
      if (row.stage === "Estimate Sent") {
        result.estimatesSent++;
        if (row.due === null || row.due <= r.today) result.estimatesDue++;
      }
      if (row.stage === "Decision Pending") result.pendingDecisions++;
      if (!row.blocked) {
        if (row.inbound) result.needsReply++;
        else if ((row.attempted || row.legacy) && !row.reached) result.waiting++;
      }
      if (row.upcoming) result.upcomingAppointments++;
    }
    if (!inRange(r, row.received)) continue;
    if (row.legacy) result.unverifiedAttempts++;
    else if (row.attempted) {
      result.firstAttempts++;
      if (row.on_time) result.onTime++;
      if (row.minutes !== null && row.minutes >= 0) minutes.push(row.minutes);
    } else result.missingAttempt++;

    const { channel, code } = growthAttribution(row);
    const key = JSON.stringify([channel, code]);
    const source = sources.get(key) ?? empty(channel, code);
    sources.set(key, source);
    accumulate(source, row, finance);
    accumulate(result.total, row, finance);
  }
  if (minutes.length) {
    minutes.sort((a, b) => a - b);
    const mid = Math.floor(minutes.length / 2);
    result.medianMinutes = Math.round((minutes[mid] + minutes[(minutes.length - 1) - mid]) / 2);
  }
  result.monthByBrand = Array.from(byBrand, ([brand, qualified]) => ({brand, qualified}));
  result.sources = Array.from(sources.values()).sort((a, b) =>
    b.leads - a.leads || a.source.localeCompare(b.source) || (a.code ?? "").localeCompare(b.code ?? ""));
  return result;
}

// One query for current work, period cohorts and all sources. EXISTS-style
// activity flags count a deal at most once, even after a reschedule or a retry.
const LEADS = `
 WITH scoped AS (
   SELECT d.id, d.stage, d.brand, d.received_at, d.received_at AT TIME ZONE ($2::text) AS local_time,
          d.owner_user_id IS NULL AS unassigned, d.estimated_value,
          CASE WHEN d.next_action_at IS NOT NULL
            THEN greatest(d.next_action_at, d.snoozed_until) END AS due_at,
          d.appointment_at, d.sla_deadline, d.first_two_way_at IS NOT NULL AS reached,
          coalesce(to_jsonb(c)->>'do_not_contact', 'false') = 'true' AS blocked,
          least(d.first_attempt_at, d.first_two_way_at) AS attempted_at,
          $5::timestamptz >= $4::timestamptz AND d.created_at <= $4::timestamptz
            AND d.received_at <= $4::timestamptz
            AND (d.first_attempt_at IS NULL OR d.first_attempt_at > $4::timestamptz)
            AND (d.first_two_way_at IS NULL OR d.first_two_way_at > $4::timestamptz) AS legacy,
          d.lead_source, d.lead_source_detail, d.original_campaign, d.utm
     FROM deal d JOIN contact c ON c.id = d.contact_id
    WHERE ($1::bigint IS NULL OR d.owner_user_id = $1::bigint)
      AND d.received_at <= $5::timestamptz
      AND (d.stage NOT IN ('Closed Won','Closed Lost') OR
           d.received_at >= ($3::date::timestamp AT TIME ZONE ($2::text)) OR
           (d.received_at >= ($6::date::timestamp AT TIME ZONE ($2::text)) AND
            d.received_at < (($7::date + 1)::timestamp AT TIME ZONE ($2::text))))
      AND d.original_form IS DISTINCT FROM 'p5-estimator-synthetic-qa'
      AND d.utm->>'meta_test_lead' IS DISTINCT FROM 'true'
      AND (d.stage <> 'Closed Lost' OR coalesce(d.closed_lost_reason, '') NOT IN
           ('Removed in QuickBooks','Removed in HubSpot','Merged into another deal in HubSpot'))
 )
 SELECT s.id::text AS id, s.stage, s.brand, s.unassigned, s.estimated_value::text,
        to_char(s.local_time, 'YYYY-MM-DD') AS received,
        to_char(s.due_at AT TIME ZONE ($2::text), 'YYYY-MM-DD') AS due,
        coalesce(s.due_at < $5::timestamptz, false) AS overdue,
        coalesce(s.appointment_at >= $5::timestamptz, false) AS upcoming,
        s.attempted_at IS NOT NULL AS attempted, s.reached, s.legacy, s.blocked,
        CASE WHEN s.stage NOT IN ('Closed Won','Closed Lost') AND NOT s.blocked THEN
          coalesce((SELECT m.direction = 'inbound' FROM activity m
            WHERE m.deal_id = s.id AND (m.direction IS NOT NULL OR m.is_two_way
                OR (m.is_human_attempt AND m.outcome IN ('Sent Email','Sent Text')))
            ORDER BY m.occurred_at DESC, m.id DESC LIMIT 1), false)
          ELSE false END AS inbound,
        coalesce(s.attempted_at <= s.sla_deadline, false) AS on_time,
        (extract(epoch FROM s.attempted_at - s.received_at) / 60)::float8 AS minutes,
        (s.appointment_at IS NOT NULL OR coalesce(a.booked, false)) AS booked,
        coalesce(a.held, false) AS held, coalesce(a.qualified, false) AS qualified,
        s.lead_source, s.lead_source_detail, s.original_campaign, s.utm
   FROM scoped s
   LEFT JOIN LATERAL (
     SELECT bool_or(outcome = 'Appointment Scheduled') AS booked,
            bool_or(outcome = 'Appointment Held') AS held,
            bool_or(outcome = 'Qualified') AS qualified
       FROM activity
      WHERE deal_id = s.id AND outcome IN ('Appointment Scheduled','Appointment Held','Qualified')
   ) a ON (s.local_time::date BETWEEN $6::date AND $7::date
              OR s.local_time::date >= $8::date)`;

// Finance is optional. Use authoritative project IDs only, never a fuzzy match
// on customer names. A shared scope cannot safely be credited to two sources.
async function financeFor(winners: string[]): Promise<Finance> {
  const data: Finance = { activeProjects: null, byDeal: new Map() };
  const { queryOne } = await import("../../lib/db.ts");
  try {
    data.activeProjects = (await queryOne<{n: number}>(`
      SELECT count(*)::int AS n FROM p5_project
       WHERE status IN ('Ready to Start','Active','On Hold','Substantial Completion','Closeout')`))?.n ?? null;
    if (!winners.length) return data;
    const { queryLeadLinks } = await import("../../lib/leads/estimate-links.ts");
    const links = await queryLeadLinks<{ deal_id: string; project_id: number }>(pairs => `
      WITH unique_links AS (
        SELECT project_id, min(deal_id) AS deal_id FROM ${pairs} links
         GROUP BY project_id HAVING count(DISTINCT deal_id) = 1
      )
      SELECT l.deal_id::text AS deal_id, min(p.id)::int AS project_id
        FROM unique_links l
        JOIN scope_project s ON s.id = l.project_id AND s.deleted_at IS NULL
        JOIN p5_project p ON p.scope_project_id = s.id
       WHERE l.deal_id = ANY($1::bigint[])
         AND p.status IN ('Ready to Start','Active','On Hold','Substantial Completion','Closeout','Closed')
       GROUP BY l.deal_id HAVING count(DISTINCT p.id) = 1`, [winners]);
    if (!links.length) return data;
    const { loadFinanceSettings } = await import("../../lib/finance/settings.ts");
    const { loadProject } = await import("../../lib/finance/dashboard.ts");
    const settings = await loadFinanceSettings();
    for (const link of links) {
      const view = await loadProject(link.project_id, settings);
      if (!view || view.result.revisedContract <= 0) continue;
      const { revisedContract, projectedNetPct, projectedNetProfit } = view.result;
      data.byDeal.set(link.deal_id, {
        contract: revisedContract,
        profit: projectedNetPct === null || view.linesWithoutBudget > 0 || view.books?.stale || view.target?.conflict
          ? null : projectedNetProfit,
      });
    }
  } catch {
    // Partial migrations or missing finance snapshots must never erase leads.
    console.warn("[growth] Some linked finance figures were unavailable.");
  }
  return data;
}

export async function loadGrowthMetrics(options: GrowthOptions): Promise<GrowthMetrics> {
  const now = new Date();
  const period = growthPeriod(options, now);
  const { query } = await import("../../lib/db.ts");
  const since = period.monday < period.month ? period.monday : period.month;
  const rows = await query<Deal>(LEADS, [
    options.ownerId, period.timeZone, since, LEGACY_RESPONSE_CUTOFF, now.toISOString(), period.start, period.end, period.month,
  ]);
  const finance = options.includeFinance && options.ownerId === null
    ? await financeFor(rows.filter(d => d.stage === "Closed Won" && inRange(period, d.received)).map(d => d.id))
    : undefined;
  return summariseGrowth(rows, period, finance);
}
