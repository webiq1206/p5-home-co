import {useState} from "react";
import {logFinanceExport} from "./actions.ts";
import type {MapView} from "./map-reserves.ts";
import {mapExportData} from "./map-export.ts";
import {money,type Snapshot} from "./model.ts";
export function MapExport({d,view,name,preview,scope,notes}:{scope:string;notes:string[];d:Snapshot;view:MapView;name:string;preview:boolean}){
 const [status,say]=useState(""),[busy,wait]=useState(false);
 if(view.failures.length)return <p role="alert">Exports paused until the cash totals reconcile.</p>;
 async function run(format:"pdf"|"xlsx"){
   wait(true);say("Preparing private report…");
   try{
     if(!await logFinanceExport(format,d.evidence?.revision??"unknown","cash",preview))throw Error();
     const report=mapExportData(d,view);
     const {exportFinance}=await import("./reports.ts");
     await exportFinance(format,{name:"Money Map · "+name,period:view.all.start+" to "+view.all.end,
       notes:[...(scope?[scope]:[]),...report.notes,
         ...(d.bankRecord&&!d.bankPreview?["Bank as of "+d.bankRecord.date+". Available "+money(d.bankRecord.available)+". Estimated check hold release "+(d.holdRelease??"unknown")+"."]:[]),
         (view.minimumSet?"Cash minimum "+money(view.policy.minimum):"Cash minimum unset")+". Last successful sync "+(d.sync||"unknown"),
         ...(preview?["Preview only. Verify before making a decision."]:[]),...view.problems,...notes],
       sections:report.sections});
     say("Report prepared.");
   }catch{say("Export failed. Check Finance access or refresh the plan.")}
   finally{wait(false)}
 }
 return <div className="cp-actions"><button disabled={busy} onClick={()=>run("xlsx")}>Excel</button><button disabled={busy} onClick={()=>run("pdf")}>PDF</button><small role="status">{status}</small></div>;
}
