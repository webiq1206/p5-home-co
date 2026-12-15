import { PDFDocument, StandardFonts, rgb } from "pdf-lib";
import { clientScope } from "../../../lib/portal/auth.ts";
import { projectInfo, allocations } from "../../../lib/portal/project.ts";
import { displayDate } from "../../../lib/portal/policy.ts";
export const dynamic = "force-dynamic";
// Report just the allocation to this invoice, never the customer's whole payment.
export async function GET(req: Request) {
  const params = new URL(req.url).searchParams;
  const scope = await clientScope(params.get("project") ?? "");
  const headers = {
    "Cache-Control": "private, no-store",
    "X-Content-Type-Options": "nosniff",
  };
  const lost = () => new Response(null, { status: 404, headers });
  if (!scope) return lost();
  const data = await projectInfo(scope.project);
  if (!data?.customer || !data.billingReady) return lost();
  const item = (await allocations(data.customer, data.invoices)).find(
    (r) => r.key === params.get("key"),
  );
  if (!item) return lost();
  const doc = await PDFDocument.create(),
    page = doc.addPage([612, 792]);
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const bold = await doc.embedFont(StandardFonts.HelveticaBold);
  const line = (text: string, y: number, size = 13, strong = false) =>
    page.drawText(text.replace(/[^ -~]/g, " "), {
      font: strong ? bold : font,
      size,
      x: 52,
      y,
      color: rgb(0.16, 0.21, 0.18),
      maxWidth: 500,
      lineHeight: size * 1.4,
    });
  line("P5 HOME CO", 718, 14, true);
  line("Project payment record", 658, 29, true);
  line("Project   " + data.project.p5Id, 598);
  line("Invoice   " + item.number.slice(0, 40), 564);
  line("Payment date   " + displayDate(item.date), 530);
  line("Amount applied to this invoice", 442);
  line(
    item.amount.toLocaleString("en-US", { style: "currency", currency: "USD" }),
    400,
    26,
    true,
  );
  line(
    "This record reflects the amount allocated to this invoice in QuickBooks. It excludes amounts applied to other invoices.",
    305,
  );
  if (data.synced) line("Last sync   " + displayDate(data.synced), 240);
  line("Questions?   accounting@p5homeco.com   |   (208) 477-1169", 91, 12);
  return new Response(new Uint8Array(await doc.save()), {
    headers: {
      ...headers,
      "Content-Type": "application/pdf",
      "Content-Disposition": 'attachment; filename="P5-payment-record.pdf"',
    },
  });
}
