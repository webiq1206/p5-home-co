import {InfoTip} from "../InfoTip.tsx";
/**
 * Pricing releases. Administrators preview the P5 Cost Book, see every rate and
 * rule that would change, stage an immutable version, publish it, or restore an
 * earlier approved one. Draft workbook edits never change a live price.
 */
import { redirect } from "next/navigation";

import { getSessionUser } from "../../lib/auth.ts";
import AdminChrome from "../AdminChrome.tsx";
import PricingReleases from "./PricingReleases.tsx";

export const dynamic = "force-dynamic";
export const metadata = { title: "Pricing releases | P5 Admin", robots: { index: false, follow: false } };

export default async function PricingReleasePage() {
  const user = await getSessionUser();
  if (!user) redirect("/admin/login");
  if (user.role !== "administrator") redirect("/admin");
  return (
    <>
    <AdminChrome user={user} active="pricing" subtitle="Pricing" />
    <main className="admin-main" style={{ maxWidth: 720 }}>
      <h1 className="app-title">Pricing <InfoTip term="pricing releases">A preview shows the difference. Staging saves a version. Publishing makes it the price list for new estimates.</InfoTip></h1>
      <p className="app-lede">
        One cost book prices all five sites. Nothing changes until you publish here, and estimates already saved keep their prices.
      </p>
      <PricingReleases />
    </main>
    </>
  );
}
