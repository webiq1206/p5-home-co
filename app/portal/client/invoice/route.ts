import { invoiceReviewFields, visibleInvoice } from "../../../lib/portal/invoice-visibility.ts";
import { clientPreview } from "../../../lib/portal/navigation.ts";
import { downloadScope } from "../../../lib/portal/preview.ts";
import { queryOne } from "../../../lib/db.ts";
import {
  getFreshAccessToken,
  qboApiHost,
} from "../../../lib/finance/qbo/oauth.ts";
import { paymentLink, cents } from "../../../lib/portal/policy.ts";
export const dynamic = "force-dynamic";
const headers = {
  "Cache-Control": "private, no-store",
  "Referrer-Policy": "no-referrer",
  "X-Content-Type-Options": "nosniff",
};
export async function GET(req: Request) {
  const params = new URL(req.url).searchParams;
  const scope = await downloadScope(params);
  const ref = params.get("invoice") ?? "";
  if (!scope || !/^\d{1,25}$/.test(ref))
    return new Response(null, { status: 404, headers });
  const pdf = params.get("pdf") === "1";
  const preview = params.has("previewContact");
  if (preview && !pdf) return new Response(null, { status: 404, headers });
  const back = (reason: string) =>
    new Response(null, {
      status: 303,
      headers: {
        ...headers,
        Location:
          (preview ? clientPreview(scope.project, scope.contact)
            : "/portal/client?project=" + scope.project) +
          "&tab=billing&notice=" +
          reason,
      },
    });
  try {
    const row = await queryOne<{
      customer_qbo_id: string;
      balance: string;
      total: string;
      review: unknown;
    }>(
      `
    SELECT t.customer_qbo_id,t.balance,t.total,${invoiceReviewFields} AS review FROM p5_project p JOIN qbo_txn t ON t.customer_qbo_id=p.qbo_customer_id
    WHERE p.id=$1 AND t.qbo_id=$2 AND t.txn_type='Invoice' AND nullif(trim(p.qbo_customer_id),'') IS NOT NULL
    AND NOT EXISTS(SELECT 1 FROM p5_project other WHERE other.id<>p.id AND other.qbo_customer_id=p.qbo_customer_id)`,
      [scope.project, ref],
    );
    if (!row || !visibleInvoice(row.review, ref))
      return new Response(null, { status: 404, headers });
    if (
      row.total == null ||
      row.balance == null ||
      (!pdf && Number(row.balance) <= 0)
    )
      return back("check");
    const token = await getFreshAccessToken();
    if (!token) return back("unavailable");
    const url =
      qboApiHost() + "/v3/company/" + token.realmId + "/invoice/" + ref;
    const read = (suffix: string, accept: string) =>
      fetch(url + suffix, {
        redirect: "error",
        cache: "no-store",
        signal: AbortSignal.timeout(10000),
        headers: {
          Authorization: "Bearer " + token.accessToken,
          Accept: accept,
        },
      });
    const live = await read(
      pdf ? "?minorversion=75" : "?minorversion=75&include=invoiceLink",
      "application/json",
    );
    if (!live.ok) return back("unavailable");
    const { Invoice: i } = await live.json();
    if (!visibleInvoice(i, ref))
      return new Response(null, { status: 404, headers });
    if (
      i?.Id !== ref ||
      i.CustomerRef?.value !== row.customer_qbo_id ||
      typeof i.TotalAmt !== "number" ||
      cents(i.TotalAmt) !== cents(Number(row.total)) ||
      typeof i.Balance !== "number" ||
      cents(i.Balance) !== cents(Number(row.balance))
    )
      return back("check");
    if (!pdf) {
      const link = paymentLink(i.InvoiceLink);
      if (!link || i.Balance <= 0) return back("noLink");
      return new Response(null, {
        status: 303,
        headers: { ...headers, Location: link },
      });
    }
    const res = await read("/pdf?minorversion=75", "application/pdf");
    if (
      !res.ok ||
      !res.headers.get("content-type")?.includes("application/pdf")
    )
      return back("unavailable");
    return new Response(res.body, {
      headers: {
        ...headers,
        "Content-Type": "application/pdf",
        "Content-Disposition":
          'attachment; filename="P5-invoice-' + ref + '.pdf"',
      },
    });
  } catch {
    return back("unavailable");
  }
}
