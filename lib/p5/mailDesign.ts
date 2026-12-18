import { ESTIMATOR_BRAND as local } from "./brand.ts";
import { safeEmailReplyTo } from "./emailReplyTo.ts";
import { phoneHref } from "./phoneHref.ts";

export const mailEscape = (value: unknown) => String(value ?? "").replace(/[&<>"']/g,
  c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]!));

export function mailHref(value: unknown) {
  const email = safeEmailReplyTo(typeof value === "string" ? value.trim() : "", "");
  return email ? "mailto:" + encodeURIComponent(email).replace("%40", "@").replace(/%2B/g,"+") : "";
}

type Contact = { phone?: string | null; email?: string | null; address?: string | null };
export function mailButton(url: string, label: string, primary = true) {
  if (!/^(https:\/\/|tel:\+|sms:\+|mailto:)\S+$/i.test(url)) return "";
  const colors = primary ? "background:#383837;color:#ffffff" : "background:#fbfaf6;color:#232523";
  return `<a href="${mailEscape(url)}" class="mail-action" style="display:block;box-sizing:border-box;padding:12px 6px;border:1px solid #383837;${colors};text-align:center;text-decoration:none;font:700 16px/22px Arial,Helvetica,sans-serif">${mailEscape(label)}</a>`;
}

/** Contact is supplied by the caller. Never infer a destination from message text or substitute a team number for a lead. */
export function contactActions(contact: Contact, replySubject = "") {
  const raw = typeof contact.phone === "string" ? contact.phone.trim() : "";
  const phone = /^[+()\d .-]+$/.test(raw) ? raw : "";
  const tel = phoneHref(phone), sms = phoneHref(phone, "sms"), email = mailHref(contact.email);
  const address = typeof contact.address === "string" ? contact.address.trim() : "";
  const buttons = [
    sms && mailButton(sms, "Text", false),
    email && mailButton(email + (replySubject ? "?subject=" + encodeURIComponent(replySubject) : ""), "Email", !tel),
  ].filter(Boolean);
  if (!tel && !email && !address) return "";
  return `<div style="margin:16px 0 20px">
    ${tel ? mailButton(tel, "Call " + phone) : ""}
    ${buttons.length ? `<table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="width:100%;table-layout:fixed;margin-top:8px"><tr>${buttons.map((b,i) => `<td style="padding:0 ${i+1<buttons.length?4:0}px 0 ${i?4:0}px">${b}</td>`).join("")}</tr></table>` : ""}
    ${address ? `<div style="margin-top:8px">${mailButton("https://www.google.com/maps/search/?api=1&query=" + encodeURIComponent(address), "Open in Maps", false)}</div>` : ""}
  </div>`;
}

export const mobileMailStyles = `
  body { -webkit-text-size-adjust:100%; }
  img { max-width:100%; height:auto; }
  p, div, td, th, h1, h2, a, li, pre { overflow-wrap:anywhere; word-break:break-word; }
  pre { white-space:pre-wrap; font:inherit; }
  table { max-width:100%; mso-table-lspace:0pt; mso-table-rspace:0pt; }
  .mail-body a { color:#383837; }
  @media only screen and (max-width:600px) {
    td.mail-stat { display:block!important; width:auto!important; text-align:left!important; padding:10px 12px!important; }
    .mail-stat div { display:inline; padding-right:8px; line-height:1.6; }
    .mail-stat div:nth-child(2) { display:inline-block; word-break:normal; overflow-wrap:normal; }
    .mail-edge { padding:0!important; }
    .mail-pad { padding:20px 16px!important; }
    .mail-body h1 { font-size:26px!important; line-height:1.2!important; }
    .mail-body table, .email-wrapper table { max-width:100%!important; }
    td, th, a { white-space:normal!important; }
    .mail-body .mail-pair td { display:block!important; width:auto!important; padding:3px 0!important; }
    .mail-body .mail-pair td:first-child { padding-top:12px!important; }
    .mail-body .mail-pair td:last-child { padding-bottom:12px!important; }
  }`;

type Identity = { name: string; logo: string; accent: string; domain: string };
const home = "https://p5homeco.com";
const family: Identity[] = [
  { name:"P5 Home Co", domain:"p5homeco.com", logo:home+"/brands/p5-home-co-lockup-dark.png", accent:"#A58C72" },
  ...[["Construction","#C48D3F"],["Remodeling","#7D9479"],["Cabinet","#659B9A"],["Handyman","#C56B4A"]].map(([team,accent]) => ({
    name:`Boise ${team} Co`, domain:`boise${team.toLowerCase()}.co`,
    logo:`${home}/brands/letterhead/boise-${team.toLowerCase()}-co.png`, accent
  })),
  { name:"Boise ADU Co", domain:"p5homeco.com", logo:home+"/brands/letterhead/boise-adu-co.png", accent:"#C97C99" },
];
function identity(value?: string) {
  const key = value?.trim().toLowerCase().replace(/\.$/, "");
  return family.find(b => [b.name.toLowerCase(), b.name.split(" ")[1].toLowerCase(), b.domain].includes(key || ""))
    || (key === "p5" ? family[0] : { ...local, logo: `https://${local.domain}${local.logo}` });
}

/** Only content is markup. Use escaped, explicit presentation fields for the envelope. */
export function mailFrame({brand, title, label, content, textLogo, inlineOnly}: {
  inlineOnly?: boolean; textLogo?: boolean; brand?: string; title?: string; label?: string; content: string;
}) {
  const b = identity(brand);
  const name = mailEscape(b.name);
  const logo = b.logo && !textLogo
    ? `<img src="${b.logo}" width="226" alt="${name}" style="display:block;border:0;width:226px;max-width:100%;height:auto;font:20px Georgia,serif;color:#383837">`
    : `<span style="font:26px Georgia,serif;color:#383837;letter-spacing:1px">${name}</span>`;
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="color-scheme" content="light">${inlineOnly ? "" : `<title>${mailEscape(title || b.name)}</title><style>${mobileMailStyles}</style>`}</head>
<body data-p5-mail="1" style="margin:0;background:#f2f0eb;color:#242623;font:16px/1.55 Arial,Helvetica,sans-serif">
<table width="100%" role="presentation" cellpadding="0" cellspacing="0" style="table-layout:fixed;background:#f2f0eb"><tr><td class="mail-edge" align="center" style="padding:24px 10px">
<table width="100%" role="presentation" cellpadding="0" cellspacing="0" style="width:100%;max-width:600px;table-layout:fixed;background:#fff;text-align:left;border-top:5px solid ${b.accent}">
<tr><td class="mail-pad" style="padding:25px 32px;background:#fbfaf6;border-bottom:1px solid #dedbd4">${logo}</td></tr>
<tr><td class="mail-pad mail-body" style="padding:${inlineOnly ? "22px 18px" : "26px 32px"};color:#242623;overflow-wrap:anywhere;word-break:break-word;font:16px/1.55 Arial,Helvetica,sans-serif">
${label ? `<p style="font:bold 12px/1.5 Arial,sans-serif;color:#625a50;text-transform:uppercase;letter-spacing:1.5px;margin:0 0 6px">${mailEscape(label)}</p>` : ""}
${title ? `<h1 style="font:normal 30px/1.2 Georgia,serif;color:#242623;margin:0 0 16px">${mailEscape(title)}</h1>` : ""}
${content}</td></tr>
<tr><td class="mail-pad" style="padding:18px 32px;background:#383837;color:#ffffff;font:14px/1.6 Arial,sans-serif;border-bottom:3px solid ${b.accent}"><b>${name}</b><br>${b.domain}</td></tr>
</table></td></tr></table></body></html>`;
}

export function mailParagraph(text: string) {
  return `<p style="margin:0 0 16px;white-space:pre-wrap">${mailEscape(text).replace(/\r?\n/g,"<br>")}</p>`;
}

export function mailDetails(rows: readonly (readonly string[])[]) {
  return `<table class="mail-pair" role="presentation" width="100%" cellspacing="0" cellpadding="0" style="table-layout:fixed;border-collapse:collapse;margin:12px 0 20px">${rows.map(([k,v]) =>
    `<tr><td style="width:33%;vertical-align:top;font-size:14px;color:#565d58;padding:9px 10px 9px 0;border-top:1px solid #dedbd4">${mailEscape(k)}</td><td style="padding:9px 0;white-space:pre-wrap">${mailEscape(v)}</td></tr>`).join("")}</table>`;
}

export function operationalMail(title: string, text: string, contact?: Contact) {
  return mailFrame({ title, label:"Team notification", content:
    (contact ? contactActions(contact) : "") + mailParagraph(text) +
    mailButton(`https://${local.domain}/admin/p5-estimators`, "Open estimator admin") });
}
