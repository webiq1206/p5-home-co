import { createHash } from "node:crypto";
import type { Drive } from "../../lib/integrations/google-drive.ts";

export const groupMailbox = "hello@p5homeco.com";
// Pin the owner's workbook without embedding a private Drive URL or ID in source.
const trackerFingerprint = "e1ad66bc6f27c0f8d2e8af52aba45a492ed91016dff6524e7ec7320ce95e877c";
const filesUrl = "https://www.googleapis.com/drive/v3/files";
const tabs = ["Groups", "Activity"] as const;
const exportMime = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";

function check(condition: unknown): asserts condition {
  if (!condition) throw new Error("Private group tracker unavailable");
}

// Only B:O from row five in these two tabs belongs in the admin response.
// Preserve the header and row order for the dashboard's schema checks.
function rows(values: unknown): string[][] {
  check(Array.isArray(values) && values.length && values.length <= 10000);
  const result = values.map(row => {
    check(Array.isArray(row) && row.length <= 14);
    return Array.from({ length: 14 }, (_, i) => {
      const v = row[i];
      check(v == null || typeof v === "string" || typeof v === "number" || typeof v === "boolean");
      return String(v ?? "");
    });
  });
  check(result[0].some(Boolean));
  return result.filter(row => row.some(Boolean));
}

// Drive export is useful when the connected Google project has Drive enabled
// but no Sheets API. Never fall back on a permissions or policy denial.
async function readExport(response: Response) {
  check(response.ok);
  const bytes = await response.arrayBuffer();
  check(bytes.byteLength > 0 && bytes.byteLength <= 10 * 1024 * 1024);
  const { default: ExcelJS } = await import("exceljs");
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.load(bytes);
  return tabs.map(name => {
    const sheet = workbook.getWorksheet(name);
    check(sheet && sheet.rowCount >= 5 && sheet.rowCount <= 10004);
    const table: unknown[][] = [];
    for (let r = 5; r <= sheet.rowCount; r++) {
      const row = sheet.getRow(r);
      if (r !== 5 && !row.hasValues) continue;
      table.push(Array.from({ length: 14 }, (_, i) => {
        const cell = row.getCell(i + 2);
        const v = cell.value;
        const value = v && typeof v === "object" && "result" in v ? v.result : v;
        if (value instanceof Date) return value.toLocaleDateString("en-US", { timeZone: "UTC" });
        if (value && typeof value === "object") {
          if ("text" in value) return value.text;
          if ("richText" in value) return value.richText.map(part => part.text).join("");
          throw new Error("Unreadable tracker value");
        }
        return value;
      }));
    }
    return rows(table);
  });
}

async function snapshot(drive: Drive, fingerprint: string) {
  const request = (url: URL) => drive.fetcher(url, {
    headers: { authorization: "Bearer " + drive.token },
    cache: "no-store",
    redirect: "error",
    signal: AbortSignal.timeout(12000),
  });

  const metadata = new URL(filesUrl);
  metadata.searchParams.set("q", "name = 'P5 Facebook Groups' and 'me' in owners and trashed = false and mimeType = 'application/vnd.google-apps.spreadsheet'");
  metadata.searchParams.set("spaces", "drive");
  metadata.searchParams.set("fields", "files(id,mimeType,trashed,shared,ownedByMe,owners(emailAddress),modifiedTime)");
  const fileResponse = await request(metadata);
  if (fileResponse.status === 401) return null;
  check(fileResponse.ok);
  const { files } = await fileResponse.json();
  check(Array.isArray(files));
  const file = files.find(item => typeof item?.id === "string" && /^[a-zA-Z0-9_-]+$/.test(item.id)
    && createHash("sha256").update(item.id).digest("hex") === fingerprint);
  check(file);
  const book: string = file.id;
  const fileUrl = filesUrl + "/" + book;
  const sheetsUrl = "https://sheets.googleapis.com/v4/spreadsheets/" + book + "/values:batchGet";
  // ownedByMe comes from the active token. Also verify the sole owner's
  // mailbox, since saved connection metadata alone can become out of date.
  check(file.mimeType === "application/vnd.google-apps.spreadsheet"
    && file.ownedByMe === true && file.shared === false && file.trashed === false
    && file.owners?.length === 1 && file.owners[0].emailAddress?.toLowerCase() === groupMailbox);
  const modifiedAt = typeof file.modifiedTime === "string" && Number.isFinite(Date.parse(file.modifiedTime))
    ? new Date(file.modifiedTime).toISOString() : null;

  const url = new URL(sheetsUrl);
  for (const name of tabs) url.searchParams.append("ranges", name + "!B5:O");
  url.searchParams.set("valueRenderOption", "FORMATTED_VALUE");
  url.searchParams.set("majorDimension", "ROWS");
  const response = await request(url);
  if (response.status === 401) return null;
  const data = await response.json();
  let tables: string[][][];
  if (response.status === 403) {
    check(data.error?.details?.some((detail: { reason?: string }) => detail.reason === "SERVICE_DISABLED")
      || data.error?.errors?.some((detail: { reason?: string }) => detail.reason === "accessNotConfigured"));
    const exportUrl = new URL(fileUrl + "/export");
    exportUrl.searchParams.set("mimeType", exportMime);
    const exported = await request(exportUrl);
    if (exported.status === 401) return null;
    tables = await readExport(exported);
  } else {
    check(response.ok && data.spreadsheetId === book && data.valueRanges?.length === tabs.length);
    tables = tabs.map((name, i) => {
      const range = data.valueRanges[i];
      check(range.majorDimension === "ROWS" && range.range?.replaceAll("'", "").startsWith(name + "!B5:O"));
      return rows(range.values);
    });
  }
  return { groups: tables[0], activity: tables[1], modifiedAt, readAt: new Date().toISOString() };
}

export async function readGroupSource(drive: Drive, fingerprint = trackerFingerprint) {
  check(drive.token);
  const first = await snapshot(drive, fingerprint);
  if (first) return first;
  check(drive.renew);
  // Recheck ownership with the renewed identity before reading any values.
  const token = await drive.renew(drive.token);
  check(token);
  const retry = await snapshot({ ...drive, token }, fingerprint);
  check(retry);
  return retry;
}
