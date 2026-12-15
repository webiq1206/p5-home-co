"use server";
import { redirect } from "next/navigation";
import { getSessionUser } from "../../../lib/auth.ts";
import { reviewGrant } from "../../../lib/portal/drive-check.ts";
import { linkEmptyProjects } from "../../../lib/portal/stage.ts";
import { query } from "../../../lib/db.ts";

export async function recheckDrive() {
  const user = await getSessionUser();
  if (user?.role !== "administrator") throw Error("Administrator only");
  const result = await reviewGrant(user.id);
  redirect("/admin/finance/health?drive=" + result);
}
export async function cancelCheck() {
  const user = await getSessionUser();
  if (user?.role !== "administrator") throw Error("Administrator only");
  await query("DELETE FROM drive_verification WHERE actor_id=$1", [user.id]);
  redirect("/admin/finance/health");
}
export async function finishFolders() {
  const user = await getSessionUser();
  if (user?.role !== "administrator") throw Error("Administrator only");
  const result = await linkEmptyProjects(user.id).catch(() => null);
  redirect(
    "/admin/finance/portal?result=" +
      (!result
        ? "drive"
        : result.skipped
          ? "check"
          : result.linked
            ? "linked"
            : "nothing"),
  );
}
