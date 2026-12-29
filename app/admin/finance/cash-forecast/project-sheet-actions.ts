"use server";
import {createHash} from "node:crypto";
import {getSessionUser} from "../../../lib/auth.ts";
import {openDrive} from "../../../lib/scopes/drive.ts";
import {authorized} from "./store.ts";
import {parseProjectSheet, projectRanges, type ProjectSheet, type ProjectTab} from "./project-sheet.ts";

const approved = "824477764e66b8e0e52fecfb391d2e1fdee676274deecd0254d4394dd72cfd8b";
// The editable sheet captions alone cannot reassign a tab to another job.
const approvedLinks = "8cf94c781606fbd8c4b720e083f7d55cf9cdb04bcd77d3472cfad0ddceee4de6";
// Read only these worksheets in schema order, regardless of their visible
// position. A copied or similarly named tab cannot replace a pinned source.
const approvedTabs = [
  "be5912db1b10c693013f2da933ff83ddd6251fa2439935f87e2331ae324c7770",
  "8a3806397b43c229ecefd6b4f891003ad7dd24c3ae77e06dac584e08b9d67248",
  "2b6c29004ba6a898c643e4c1cd4236e50639f3be29d8d5ca7a44d7bdc6769e8b",
  "336eb7c351e525497ce52bdbf7fb92b3c442c343a2189f7a96757cd2cfd523d5",
];

// No caller-selected document, query, ranges, or credentials. Return only
// checked project data to an active Finance user, never raw Google responses.
export async function readProjectSheet(): Promise<ProjectSheet|null> {
  const user=await getSessionUser();
  if(!authorized(user))return null;
  try {
    const drive = await openDrive();
    if (!drive) return null;
    const signal = AbortSignal.timeout(20000);
    const headers = {Authorization:"Bearer "+drive.token};
    async function get(url: string) {
      const response = await fetch(url,{cache:"no-store",redirect:"error",signal,headers});
      if (!response.ok) throw Error("Budget source unavailable.");
      return response.json();
    }
    const search = new URLSearchParams({
      q:"trashed=false and mimeType='application/vnd.google-apps.spreadsheet' and name='P5 Project Budgets and Client Prices'",
      fields:"nextPageToken,files(id)", pageSize:"100", supportsAllDrives:"true", includeItemsFromAllDrives:"true",
    });
    let id: string | undefined;
    do {
      const page: {files:{id:string}[]; nextPageToken?:string} = await get("https://www.googleapis.com/drive/v3/files?"+search);
      id = page.files.find(f=>createHash("sha256").update(f.id).digest("hex")===approved)?.id;
      if (id || !page.nextPageToken) break;
      search.set("pageToken",page.nextPageToken);
    } while (!signal.aborted);
    if (!id) return null;
    const api = "https://sheets.googleapis.com/v4/spreadsheets/"+id;
    const metadata: {sheets:{properties:ProjectTab}[]} =
      await get(api+"?fields=sheets(properties(sheetId,title,index,hidden))");
    const visible = metadata.sheets.map(s=>s.properties).filter(t=>!t.hidden);
    const tabs = approvedTabs.map(key=>{
      const tab=visible.find(t=>createHash("sha256").update(id+"/"+t.sheetId+"/"+t.title).digest("hex")===key);
      if (!tab) throw Error("Check project tabs.");
      return tab;
    });
    const params = new URLSearchParams({valueRenderOption:"UNFORMATTED_VALUE",dateTimeRenderOption:"SERIAL_NUMBER"});
    for (const range of projectRanges(tabs)) params.append("ranges",range);
    const data: {valueRanges:{values?:unknown[][]}[]} = await get(api+"/values:batchGet?"+params);
    const sheet = parseProjectSheet(tabs,data.valueRanges.map(r=>r.values ?? []),
      "https://docs.google.com/spreadsheets/d/"+id+"/edit",new Date().toISOString());
    const pairs = sheet.jobs.map(j=>j.tabId+":"+j.number).sort();
    const otherPhase=sheet.jobs[3].estimateNumbers?.[1];
    return createHash("sha256").update([id,...pairs,otherPhase].join("/")).digest("hex")===approvedLinks ? sheet : null;
  } catch {
    return null;
  }
}
