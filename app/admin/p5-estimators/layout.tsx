/**
 * The estimator administration screens sit inside the admin app shell like
 * every other section (owner, 29 November 2026). They are reached from the
 * Pricing section, so that admin tab is the one marked. The page's own
 * Costs, Hours, Requests, Estimates and More tabs mark themselves.
 */
import { redirect } from "next/navigation";

import { getSessionUser } from "../../lib/auth.ts";
import AdminChrome from "../AdminChrome.tsx";

export default async function EstimatorAdminLayout({ children }: { children: React.ReactNode }) {
  const user = await getSessionUser();
  if (!user) redirect("/admin/login");
  return (
    <>
      <AdminChrome user={user} active="pricing" subtitle="Estimators" />
      {children}
    </>
  );
}
