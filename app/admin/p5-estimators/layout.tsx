/**
 * The estimator administration screens sit inside the admin app shell like
 * every other section (owner, 29 November 2026). They are reached from the
 * Pricing tab, so that tab is the one marked. The pages keep their own checks.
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
