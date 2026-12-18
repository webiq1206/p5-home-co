import { mailFrame, contactActions } from "../../../lib/p5/mailDesign.ts";
/**
 * Plans, a written scope or photographs added to an instant estimate by the
 * customer (owner, 29 November 2026: "add an upload option ... it should be
 * very clear that they can upload something, plans or a scope").
 *
 * The upload is optional and comes AFTER the range: by then the customer has
 * given a name, email and phone, and the estimate has a scope project to hold
 * the files. They are stored exactly as the Scopes tool stores a staff upload
 * (the same pieces table, the same storage, copied on to QuickBooks and
 * HubSpot), so the team opens the project, reads the files there and prices
 * the scope line by line from the cost book.
 *
 * What it deliberately does not do: change the range the customer was shown.
 * That range comes from their answers and the cost book. A price moved by a
 * machine reading of somebody's drawings, with nobody looking, is not a number
 * the company can stand behind, so a person refines it. The wording on the
 * screen says so and promises no time.
 *
 * The saved estimate's token is the key: whoever holds the link can add files
 * to that estimate and to nothing else. Nothing uploaded is opened, rendered
 * or run on the way in.
 */
import { MAX_FILE_BYTES, UPLOAD_PART_BYTES, storeBytes } from "../scopes/files.ts";
import {
  assetByClientKey, clearUploadParts, insertAsset, listAssets, logEvent, readUploadPart, saveUploadPart, uploadPartCount,
} from "../scopes/store.ts";
import type { Message } from "../notifications/render.ts";
import { brandConfig } from "./brands.ts";
import type { GuidedRow } from "./store.ts";
import type { BrandId } from "./types.ts";

/** A customer upload has no employee behind it; the scope platform's actor columns are nullable. */
const NO_EMPLOYEE = null as unknown as number;

/** Every customer file's key starts with this, so staff files and customer files never collide or get confused. */
export const CUSTOMER_KEY_PREFIX = "cust-";
export const CUSTOMER_KEY = /^cust-[A-Za-z0-9]{16,60}$/;
/** Files one estimate may hold from the customer. A plan set is one file; this leaves room for photographs. */
export const CUSTOMER_FILE_LIMIT = 20;
export const CUSTOMER_FILE_BYTES = MAX_FILE_BYTES;
export const CUSTOMER_PART_BYTES = UPLOAD_PART_BYTES;

/** What a customer may send: drawings, documents, spreadsheets and photographs. Decided by the name, checked again by nobody opening it. */
const DOCUMENTS = ["pdf", "dwg", "dxf", "doc", "docx", "xls", "xlsx", "csv", "txt", "rtf"] as const;
const PHOTOS = ["jpg", "jpeg", "png", "webp", "heic", "heif"] as const;
export const CUSTOMER_FILE_TYPES: readonly string[] = [...DOCUMENTS, ...PHOTOS];
export const CUSTOMER_FILE_ACCEPT = CUSTOMER_FILE_TYPES.map((type) => `.${type}`).join(",");

export class CustomerUploadError extends Error {
  status: number;
  constructor(status: number, message: string) { super(message); this.status = status; }
}

export function customerFileKind(name: string): "document" | "photo" | null {
  const extension = /\.([A-Za-z0-9]{1,5})$/.exec(name.trim())?.[1]?.toLowerCase() ?? "";
  if ((DOCUMENTS as readonly string[]).includes(extension)) return "document";
  if ((PHOTOS as readonly string[]).includes(extension)) return "photo";
  return null;
}

export const megabytes = (bytes: number) => Math.round(bytes / 1024 / 1024);

export function safeFileName(name: string): string {
  return name.replace(/[\u0000-\u001f/\\]/g, "_").trim().slice(0, 180) || "file";
}

/** Checked before the first byte is accepted and again on every piece. */
export function checkCustomerFile(input: { name: string; size: number; parts: number; uploadKey: string }): { kind: "document" | "photo"; name: string } {
  if (!CUSTOMER_KEY.test(input.uploadKey)) throw new CustomerUploadError(400, "This upload could not be started. Refresh the page and try again.");
  const name = safeFileName(input.name);
  const kind = customerFileKind(name);
  if (!kind) throw new CustomerUploadError(415, `${name} is not a type we can take here. Send a PDF, a drawing (DWG or DXF), a document, a spreadsheet or a photo.`);
  if (!Number.isFinite(input.size) || input.size <= 0) throw new CustomerUploadError(400, `${name} is empty.`);
  if (input.size > CUSTOMER_FILE_BYTES) {
    throw new CustomerUploadError(413, `${name} is over ${megabytes(CUSTOMER_FILE_BYTES)} MB. Reply to your estimate email with a share link to it and we will take it from there.`);
  }
  if (!Number.isInteger(input.parts) || input.parts < 1 || input.parts !== Math.ceil(input.size / CUSTOMER_PART_BYTES)) {
    throw new CustomerUploadError(400, `${name} did not arrive in the expected pieces. Try it again.`);
  }
  return { kind, name };
}

export type CustomerFile = { name: string; size: number; kind: string; addedAt: string };

/** The customer's own files on this estimate, oldest first. Staff files on the same project are never listed to a customer. */
export async function customerFiles(projectId: number): Promise<CustomerFile[]> {
  return (await listAssets(projectId))
    .filter((asset) => asset.client_key.startsWith(CUSTOMER_KEY_PREFIX))
    .map((asset) => ({ name: asset.file_name ?? asset.label, size: asset.size_bytes ?? 0, kind: asset.kind, addedAt: new Date(asset.created_at).toISOString() }));
}

export type PieceInput = { uploadKey: string; name: string; size: number; parts: number; part: number | null; piece: Buffer | null; finish: boolean };

/**
 * Take one piece, and on the last request join the pieces into one stored file.
 * A piece sent twice is kept once and a repeated finish returns the file made
 * the first time, so a phone that loses signal can simply try again.
 */
export async function receiveCustomerPiece(projectId: number, input: PieceInput): Promise<{ received: number; parts: number; file: CustomerFile | null; duplicate: boolean }> {
  const checked = checkCustomerFile(input);
  const already = await assetByClientKey(projectId, input.uploadKey);
  const fileOf = (asset: { file_name: string | null; label: string; size_bytes: number | null; kind: string; created_at: string | Date }): CustomerFile => ({
    name: asset.file_name ?? asset.label, size: asset.size_bytes ?? 0, kind: asset.kind, addedAt: new Date(asset.created_at).toISOString(),
  });
  if (already) return { received: input.parts, parts: input.parts, file: fileOf(already), duplicate: true };

  if ((await customerFiles(projectId)).length >= CUSTOMER_FILE_LIMIT) {
    throw new CustomerUploadError(409, `This estimate already has ${CUSTOMER_FILE_LIMIT} files. Reply to your estimate email with anything more.`);
  }
  if (input.piece) {
    if (input.part === null || !Number.isInteger(input.part) || input.part < 0 || input.part >= input.parts) throw new CustomerUploadError(400, "A piece of the file arrived out of place. Try it again.");
    if (input.piece.length === 0 || input.piece.length > CUSTOMER_PART_BYTES) throw new CustomerUploadError(400, "A piece of the file was the wrong size. Try it again.");
    await saveUploadPart(projectId, input.uploadKey, input.part, input.piece);
  }
  const have = await uploadPartCount(projectId, input.uploadKey);
  if (!input.finish) return { received: have, parts: input.parts, file: null, duplicate: false };
  if (have !== input.parts) throw new CustomerUploadError(409, `Only ${have} of ${input.parts} pieces of ${checked.name} arrived. Try it again.`);

  const pieces: Buffer[] = [];
  for (let i = 0; i < input.parts; i += 1) {
    const data = await readUploadPart(projectId, input.uploadKey, i);
    if (!data) throw new CustomerUploadError(409, `A piece of ${checked.name} is missing. Try it again.`);
    pieces.push(data);
  }
  const data = Buffer.concat(pieces);
  if (data.length !== input.size) throw new CustomerUploadError(409, `${checked.name} did not arrive complete. Try it again.`);
  const stored = await storeBytes(projectId, data);
  const { asset, duplicate } = await insertAsset({
    projectId, clientKey: input.uploadKey, kind: checked.kind, label: `From the customer: ${checked.name}`.slice(0, 200),
    fileName: checked.name,
    // Never trust a browser's type for something a person will later open: it is stored as a download.
    mimeType: "application/octet-stream",
    size: data.length, sha256: stored.sha256, bucket: stored.bucket, key: stored.key, data: stored.data,
    state: "ready", userId: NO_EMPLOYEE,
  });
  await clearUploadParts(projectId, input.uploadKey);
  if (!duplicate) await logEvent(projectId, "customer_file_added", { name: checked.name, bytes: data.length, source: "online-estimator" }, null);
  return { received: input.parts, parts: input.parts, file: fileOf(asset), duplicate };
}

const escapeHtml = (value: string) => value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const oneLine = (value: string | null | undefined) => (value ?? "").replace(/\s+/g, " ").trim();

/**
 * One short team email for a batch of files, whatever their number. The
 * subject never starts with "New lead": the inbox sync copies that mail into
 * HubSpot, and this one is only a pointer to the project.
 */
export function filesAddedEmail(row: GuidedRow, files: readonly CustomerFile[], scopeUrl: string, folderUrl: string | null = null): Message {
  const brandName = brandConfig(row.brand as BrandId)?.name ?? row.brand;
  const name = oneLine(`${row.first_name} ${row.last_name}`) || "A customer";
  const project = oneLine(row.customer_view?.projectName) || "estimate";
  const count = `${files.length} file${files.length === 1 ? "" : "s"}`;
  const subject = `Files added: ${name}, ${project} (${brandName})`;
  const lines = files.map((file) => `${oneLine(file.name)} (${Math.max(1, megabytes(file.size))} MB)`);
  const text = [
    `${name} added ${count} to their online estimate.`, "", ...lines.map((line) => `- ${line}`), "",
    `Open the project to read them and refine the scope: ${scopeUrl}`,
    ...(folderUrl ? [`Client folder in Google Drive: ${folderUrl}`] : []),
    "The customer was told a person reads the files and refines the estimate. Their on-screen range has not changed.",
  ].join("\n");
  const html = mailFrame({brand:brandName,title:project,label:"Files added",content:`<div style="font-family:-apple-system,Segoe UI,Helvetica,Arial,sans-serif;font-size:16px;line-height:1.5;color:#383837;max-width:560px">
<p style="margin:0 0 12px"><strong>${escapeHtml(name)}</strong> added ${escapeHtml(count)} to their online estimate.</p>
${contactActions(row)}
<ul style="margin:0 0 16px;padding-left:20px">${lines.map((line) => `<li>${escapeHtml(line)}</li>`).join("")}</ul>
<p style="margin:0 0 16px"><a href="${escapeHtml(scopeUrl)}" style="display:inline-block;padding:14px 22px;border-radius:999px;background:#383837;color:#fbfaf6;text-decoration:none;font-weight:700">Open the project</a></p>${folderUrl ? `
<p style="margin:0 0 16px"><a href="${escapeHtml(folderUrl)}" style="color:#383837;font-weight:700">Open client folder in Google Drive</a></p>` : ""}
<p style="margin:0;color:#5a5a58;font-size:14px">The customer was told a person reads the files and refines the estimate. Their on-screen range has not changed.</p>
</div>`});
  return { subject, text, html };
}

/** The files the team has not been told about yet: everything added since the last announcement. */
export function unannounced(files: readonly CustomerFile[], lastAnnouncedAt: string | null): CustomerFile[] {
  return lastAnnouncedAt ? files.filter((file) => file.addedAt > lastAnnouncedAt) : [...files];
}
