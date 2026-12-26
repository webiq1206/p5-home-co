"use server";
import {createHash} from "node:crypto";
import {getSessionUser} from "../../../lib/auth.ts";
import {openDrive} from "../../../lib/scopes/drive.ts";
import {authorized} from "./store.ts";
import {parseMoneyMap,sourceRanges,type MoneyMapSource} from "./map-source.ts";

const approved="09b8d4110150b9fa22d319b0750ac2931eb079b19b67ee51afe4801ff12ed4bb";
export async function compareMoneyMap():Promise<MoneyMapSource|null>{
  const user=await getSessionUser();
  if(!authorized(user))return null;
  try{
    const drive=await openDrive();
    if(!drive)return null;
    const signal=AbortSignal.timeout(20000);
    async function get(url:string){
      const response=await fetch(url,{cache:"no-store",redirect:"error",signal,
        headers:{Authorization:"Bearer "+drive!.token}});
      if(!response.ok)throw Error("Source unavailable.");
      return response.json();
    }
    const search=new URLSearchParams({
      q:"trashed=false and mimeType='application/vnd.google-apps.spreadsheet' and name contains 'Money Map'",
      fields:"nextPageToken,files(id)",pageSize:"100",supportsAllDrives:"true",includeItemsFromAllDrives:"true"
    });
    let id:string|undefined;
    do{
      const page:{files:{id:string}[];nextPageToken?:string}=await get("https://www.googleapis.com/drive/v3/files?"+search);
      id=page.files.find(f=>createHash("sha256").update(f.id).digest("hex")===approved)?.id;
      if(id||!page.nextPageToken)break;
      search.set("pageToken",page.nextPageToken);
    }while(!signal.aborted);
    if(!id)return null;
    const params=new URLSearchParams({valueRenderOption:"UNFORMATTED_VALUE",dateTimeRenderOption:"SERIAL_NUMBER"});
    for(const range of sourceRanges)params.append("ranges",range);
    const data:{valueRanges:{values:unknown[][]}[]}=await get("https://sheets.googleapis.com/v4/spreadsheets/"+id+"/values:batchGet?"+params);
    return parseMoneyMap(data.valueRanges.map(r=>r.values),new Date().toISOString());
  }catch{return null}
}
