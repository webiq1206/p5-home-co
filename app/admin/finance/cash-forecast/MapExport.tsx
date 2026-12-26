import {useState} from "react";
import {logFinanceExport} from "./actions.ts";
import {group,type MapView,type Period} from "./map-reserves.ts";
import {money,type Snapshot} from "./model.ts";
export function MapExport({d,view,name,preview}:{d:Snapshot;view:MapView;name:string;preview:boolean}){
 const [status,say]=useState(""),[busy,wait]=useState(false);
 async function run(format:"pdf"|"xlsx"){
   wait(true);say("Preparing private report…");
   try{
     if(!await logFinanceExport(format,d.evidence?.revision??"unknown","cash",preview))throw Error();
     const table=(title:string,rows:Period[])=>({title,headers:["From","Through","Open","In","Low","Low date","Out","Net","Close"],
       rows:rows.map(r=>[r.start,r.end,r.opening,r.incoming,r.low.outside,r.low.date,r.outgoing,r.net,r.closing])});
     const {exportFinance}=await import("./reports.ts");
     await exportFinance(format,{name:"Money Map · "+name,period:view.all.start+" to "+view.all.end,
       notes:["Forecast only. Bank cash includes savings. Low excludes funded and projected set-asides.",
         "Cash minimum "+money(view.policy.minimum)+". Last successful sync "+(d.sync||"unknown"),
         ...(preview?["Preview only. Verify before making a decision."]:[]),...view.problems],
       sections:[table("Monthly forecast",view.months),table("First and fifteenth",group(view.days,"half")),table("Year totals",view.years),
        {title:"Reserve plan",headers:["Date","To tax","To operating","Tax gap","Operating gap","Cash gap"],rows:view.days.filter(p=>p.due).map(p=>[p.date,p.toTax,p.toOperating,p.taxGap,p.opGap,p.short])}]});
     say("Report prepared.");
   }catch{say("Export failed. Check Finance access or refresh the plan.")}
   finally{wait(false)}
 }
 return <div className="cp-actions"><button disabled={busy} onClick={()=>run("xlsx")}>Excel</button><button disabled={busy} onClick={()=>run("pdf")}>PDF</button><small role="status">{status}</small></div>;
}
