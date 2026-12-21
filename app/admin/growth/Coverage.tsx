import Link from "next/link";
import { checkCoverage } from "./reconcile.ts";
import { P5_HUBSPOT_PORTAL_ID } from "../../lib/integrations/hubspot-portal.ts";

export default async function Coverage({run,enabled}:{run:boolean;enabled:boolean}){
  const result=run&&enabled?await checkCoverage().catch(()=>null):null;
  return <section className="app-card growth-help">
    <h2>HubSpot coverage</h2>
    {!enabled?<p>HubSpot is disabled in settings.</p>:<>
      <p>Compare open deals by exact HubSpot ID. Unlinked records stay separate until the connection is verified.</p>
      <Link href="/admin/growth?check=crm" prefetch={false} className="app-btn app-btn-quiet">Check HubSpot dates</Link>
      {run&&!result&&<p role="alert">Could not verify the full pipeline. Check HubSpot access and try again.</p>}
      {result&&<>
        <p role="status">{result.checked} open in HubSpot · {result.missing} missing dates · {result.unlinked} without P5 links · {result.localOnly.length} P5 deals without an open HubSpot match.</p>
        {result.issues.length>0&&<details className="growth-row">
          <summary>Review {result.issues.length} HubSpot differences</summary>
          {result.issues.map(x=><div key={x.id} className="growth-row">
            <strong>{x.stage}</strong> · {x.problems.join(" · ")}
            <small>{x.due!==null?new Date(x.due).toLocaleString("en-US",{timeZone:"America/Boise"}):"No date in HubSpot"}</small>
            <a className="app-btn app-btn-quiet" href={"https://app-na2.hubspot.com/contacts/"+P5_HUBSPOT_PORTAL_ID+"/record/0-3/"+x.id} target="_blank" rel="noreferrer">HubSpot #{x.id} ↗</a>
            {x.localId&&<Link className="app-btn app-btn-quiet" href={"/admin/lead/"+x.localId}>P5 #{x.localId}</Link>}
          </div>)}
        </details>}
        {!!result.localOnly.length&&<details className="growth-row">
          <summary>Review P5 records</summary>
          {result.localOnly.map(id=><Link key={id} className="app-btn app-btn-quiet" href={"/admin/lead/"+id}>P5 #{id}</Link>)}
        </details>}
      </>}
    </>}
  </section>;
}
