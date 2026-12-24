import {createHash} from "node:crypto";
import {openDrive} from "../../../lib/scopes/drive.ts";
import {trackerDays,trackerProjects,type Tracker} from "./insights.ts";

// A name match alone must never admit a copied, similarly titled or shared sheet.
// Resolve the approved document using the server's existing Drive permissions.
const fingerprint="b62a0a931b5380d6a2d1a16486e72db8095d3527400a59f4130683e44efddb2e";
export async function readTracker():Promise<Tracker|null>{
  const drive=await openDrive();
  if(!drive)return null;
  async function get(url:string){
    const response=await fetch(url,{cache:"no-store",redirect:"error",signal:AbortSignal.timeout(12000),
      headers:{Authorization:"Bearer "+drive!.token}});
    if(!response.ok)throw Error("Unable to read approved tracker");
    return response.json();
  }
  const query=new URLSearchParams({q:"trashed=false and mimeType='application/vnd.google-apps.spreadsheet' and name contains 'P5 Home Co | Project Audit and Cash Forecast'",fields:"files(id)",pageSize:"100",supportsAllDrives:"true",includeItemsFromAllDrives:"true"});
  const candidates: {files:{id:string}[]}=await get("https://www.googleapis.com/drive/v3/files?"+query);
  const id=candidates.files.find(f=>createHash("sha256").update(f.id).digest("hex")===fingerprint)?.id;
  if(!id)return null;
  const info:{sheets:{properties:{title:string}}[]}=await get("https://sheets.googleapis.com/v4/spreadsheets/"+id+"?fields=sheets(properties(title))");
  const flowTabs=info.sheets.map(s=>s.properties.title).filter(v=>/^[a-zA-Z0-9]+Flow$/.test(v));
  if(flowTabs.length!==1)return null;
  const params=new URLSearchParams({valueRenderOption:"UNFORMATTED_VALUE",dateTimeRenderOption:"SERIAL_NUMBER"});
  for(const r of ["Daily!B7:L745",flowTabs[0]+"!P7:T745","Overview!C9:C12","Reconcile!B7:O17","LineItems!B7:T176"])params.append("ranges",r);
  const data:{valueRanges:{values:unknown[][]}[]}=await get("https://sheets.googleapis.com/v4/spreadsheets/"+id+"/values:batchGet?"+params);
  const [rows,flows,opening,reconciliation,items]=data.valueRanges.map(r=>r.values);
  if(rows.length!==739)return null;
  const days=trackerDays(rows,flows,opening);
  const [unknown,cash,cards,held]=opening.map(r=>Math.round(Number(r[0])*100));
  if(![unknown,cash,cards,held].every(Number.isSafeInteger))return null;
  const jobs=trackerProjects(reconciliation,items);
  return {jobs,readAt:new Date().toISOString(),days,url:"https://docs.google.com/spreadsheets/d/"+id+"/edit",cash,unknown,cards,held};
}
