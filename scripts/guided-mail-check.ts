/**
 * Operator-only smoke test. Does not create a scope, contact, lead, appointment or accounting record.
 * The only permitted delivery destination is our own P5 QA alias. Importing never sends.
 */
import { pathToFileURL } from "node:url";
import { DEFAULT_FINANCE } from "../lib/p5/pricing.ts";
import { BRAND_CONFIGS } from "../app/lib/estimator/brands.ts";
import { priceEstimate, customerEstimate, priceWithheld } from "../app/lib/estimator/price.ts";
import { sendCustomerEstimate } from "../app/lib/estimator/customerDelivery.ts";
import { smtpTransport } from "../app/lib/notifications/transport.ts";
import type { BrandId, Answers } from "../app/lib/estimator/types.ts";

export const cases: [BrandId, string, Answers][] = [
  ["p5", "kitchen-remodel", { size: "medium", scope: "replace" }],
  ["remodeling", "bathroom-remodel", { bath: "hall" }],
  ["construction", "custom-home", {}],
  ["cabinet", "kitchen-cabinets", {}],
  ["handyman", "handyman", { tasks: { faucet: 2 } }],
];

export function checkRow([brand, project, answers]: typeof cases[number]) {
  const now = new Date();
  const estimate = priceEstimate({ brand, project, tier: "mid", answers, address: null, property: null },
    { now, finance: { ...DEFAULT_FINANCE, interestRate: 0, companyTaxRate: 0, netCostSource: "Synthetic internal mail check" } });
  const view = customerEstimate(estimate, { token: "preview", address: null, createdAt: now, officialCopy: "after-review" });
  view.estimateNumber = "QA-" + brand.toUpperCase();
  return {
    first_name: "Internal", last_name: "Test only", brand, price_withheld: priceWithheld(estimate),
    email: "hello+estimate-check-" + brand + "@p5homeco.com", customer_view: view,
  };
}

function allowedInbox(to: string) {
  return /^hello\+estimate-check-(?:p5|remodeling|construction|cabinet|handyman)@p5homeco\.com$/.test(to);
}

async function run() {
  const [action, batch, only] = process.argv.slice(2);
  if (action !== "verify-p5-inbox" || !/^[A-Za-z0-9]{6,24}$/.test(batch || "")) throw Error("Explicit verification and batch identifier required.");
  if (only && !cases.some(([brand]) => brand === only)) throw Error("Unknown site");
  const addresses = cases.map(([brand]) => "hello+estimate-check-" + brand + "@p5homeco.com");
  if (new Set(addresses).size !== 5 || addresses.length !== 5 || !addresses.every(allowedInbox)) {
    throw Error("Invalid P5 test inbox configuration");
  }
  const smtp = smtpTransport();
  if (!smtp) throw Error("Workspace SMTP unavailable.");
  for (const entry of cases) {
    const [brand, project] = entry;
    if (only && only !== brand) continue;
    const row = checkRow(entry);
    const url = BRAND_CONFIGS[brand].site + (brand === "p5" ? "/estimator" : "/instant-estimate") + "?project=" + project;
    const result = await sendCustomerEstimate(row, url, {
      name: "P5 controlled delivery check",
      async send(to, message) {
        if (to !== row.email || !allowedInbox(to)) throw Error("Test mailbox only");
        if (message.attachments?.length !== 1) throw Error("Missing attachment");
        return smtp.send(to, { ...message, subject: "[QA " + batch + "] " + message.subject });
      },
    });
    console.log(brand, result.ok ? "SMTP accepted" : "delivery not confirmed");
    if (!result.ok) process.exitCode = 1;
  }
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  run().catch(() => { console.error("Could not complete the controlled check."); process.exitCode = 1; });
}
