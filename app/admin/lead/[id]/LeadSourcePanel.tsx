import { growthAttribution, type SourceRow } from "../../../lib/leads/growthAttribution.ts";
import { SYNTHETIC_ESTIMATOR_FORM } from "../../../lib/leads/synthetic-qa.ts";
import EditReportedSource from "./EditReportedSource.tsx";

export default function LeadSourcePanel({ row, editable }: {
  row: SourceRow & { id: string; original_form?: string | null }; editable: boolean;
}) {
  const a = growthAttribution(row);
  const original = [a.source, a.campaign, a.creative].filter(Boolean).join(" / ");
  const latest = [a.recentSource, a.recentCampaign, a.recentCreative].filter(Boolean).join(" / ");
  if (row.original_form === SYNTHETIC_ESTIMATOR_FORM || row.utm?.meta_test_lead === "true") return null;
  return (
    <details className="lead-panel" style={{ overflowWrap: "anywhere" }}>
      <summary style={{ cursor: "pointer", fontWeight: 650 }}>
        {a.reported ? "Reported source · " + a.reported : editable ? "How did they hear about us?" : "Source details"}
      </summary>
      <div className="lead-meta" style={{ marginBlock: 16 }}>
        <div><b>Intake source</b>{row.lead_source ?? "Unknown"}</div>
        {original && <div><b>First campaign</b>{original}</div>}
        {latest && latest !== original && <div><b>Latest campaign</b>{latest}</div>}
        {a.reported && <div><b>Customer reported</b>{[a.reported, a.reportedCode?.toUpperCase(), row.utm?.reported_prompt].filter(Boolean).join(" · ")}</div>}
      </div>
      {editable && <EditReportedSource id={row.id} revision={row.utm?.reported_revision ?? ""}
        channel={a.reported ?? ""} code={row.utm?.reported_code ?? ""} prompt={row.utm?.reported_prompt ?? ""} />}
    </details>
  );
}
