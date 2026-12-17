import { cache } from "react";
import { redirect } from "next/navigation";
import { getSessionUser } from "../lib/auth.ts";

// The router can start a page and its parent layout concurrently. Authorize
// both before reading records or running any lazy maintenance. React shares
// the session result only within the current server render.
export const requireStaffViewer = cache(async () => {
  const user = await getSessionUser();
  if (!user?.isActive) redirect("/admin/login");
  return user;
});

export const requireFinanceViewer = cache(async () => {
  const user = await requireStaffViewer();
  if (user.role !== "administrator" && user.role !== "manager") redirect("/admin");
  return user;
});
