import Link from "next/link";
import type { ProjectView } from "../../../lib/finance/dashboard.ts";
import {estimateRow,dollars,percent} from "./model.ts";

export function MarginPair({project,issue}:{project:ProjectView;issue:string}){
  const row=estimateRow(project,"",issue);
  return <>
    <div style={{display:"flex",flexWrap:"wrap",gap:"12px 30px",fontVariantNumeric:"tabular-nums",marginBlock:"12px"}}>
      {(["profit","before"] as const).map(key=><div key={key}>
        <small>{key==="profit"?"Estimated job profit":"Before office costs"}</small><br/>
        <strong>{row[key]===null?"Needs review":dollars(row[key])+" · "+percent(row[key],row.revenue)}</strong>
      </div>)}
      <div><small>Office labor</small><br/><strong>{dollars(row.office)}</strong></div>
    </div>
    {row.reasons.length>0&&<p className="app-muted">{row.reasons.join(" ")}</p>}
    <Link className="fd-link" prefetch={false} href={"/admin/finance/margins?job="+row.id}>Compare with QuickBooks · Print or download PDF</Link>
  </>;
}
