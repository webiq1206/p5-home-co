import {useState} from "react";
import {logFinanceExport} from "./actions.ts";
import {type MapView,type Period} from "./map-reserves.ts";
import {savedNow} from "./map-summary.ts";
import {money,type Snapshot} from "./model.ts";
export function MapExport({d,view,name,preview,scope,notes}:{scope:string;notes:string[];d:Snapshot;view:MapView;name:string;preview:boolean}){
 const [status,say]=useState(""),[busy,wait]=useState(false);
 if(view.failures.length)return <p role="alert">Exports paused until the cash totals reconcile.</p>;
 async function run(format:"pdf"|"xlsx"){
   wait(true);say("Preparing private report…");
   try{
     if(!await logFinanceExport(format,d.evidence?.revision??"unknown","cash",preview))throw Error();
     const table=(title:string,rows:Period[])=>({title,headers:["From","Through","Open","In","Low","Low date","Out","Net","Close"],
       rows:rows.map(r=>[r.start,r.end,r.opening,r.incoming,r.low.outside,r.low.date,r.outgoing,r.net,r.closing])});
     const {exportFinance}=await import("./reports.ts");
     await exportFinance(format,{name:"Money Map · "+name,period:view.all.start+" to "+view.all.end,
       notes:[...(scope?[scope]:[]),"Bank cash includes savings. The low excludes savings and unavailable balances.",
         ...(d.bankRecord&&!d.bankPreview?["Bank as of "+d.bankRecord.date+". Available "+money(d.bankRecord.available)+". Estimated check hold release "+(d.holdRelease??"unknown")+"."]:[]),
         "Transfers between P5 accounts are separate from money in and out.",
         (view.minimumSet?"Cash minimum "+money(view.policy.minimum):"Cash minimum unset")+". Last successful sync "+(d.sync||"unknown"),
         ...(preview?["Preview only. Verify before making a decision."]:[]),...view.problems,...notes],
       sections:[table("Monthly forecast",view.months),table("First and fifteenth",view.halves),table("Year totals",view.years),
        ...(savedNow(d).tax===null?[]:[{title:"Savings by half month",headers:["Through","Tax added","Tax saved","Op. added","Op. saved","After savings"],
         rows:view.halves.map(r=>{const p=r.points.at(-1)!;return [r.end,r.toTax,p.tax,r.toOperating,p.operating,p.cash-p.tax-p.operating-p.restricted]})}]),
        {title:"Savings transfers",headers:["Date","To tax","To operating","Tax gap","Operating gap","Cash gap"],rows:view.days.filter(p=>p.due).map(p=>[p.date,p.toTax,p.toOperating,p.taxGap,p.opGap,p.short])}]});
     say("Report prepared.");
   }catch{say("Export failed. Check Finance access or refresh the plan.")}
   finally{wait(false)}
 }
 return <div className="cp-actions"><button disabled={busy} onClick={()=>run("xlsx")}>Excel</button><button disabled={busy} onClick={()=>run("pdf")}>PDF</button><small role="status">{status}</small></div>;
}
