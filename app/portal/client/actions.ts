"use server";

import { mailButton } from "../../../lib/p5/mailDesign.ts";
import { clientScope } from "../../lib/portal/auth.ts";
import { changes } from "../../lib/portal/project.ts";
import { query, transaction } from "../../lib/db.ts";
import { activeTransport } from "../../lib/notifications/transport.ts";
import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
export async function clientReply(f: FormData) {
  const scope = await clientScope(String(f.get("project")));
  if (!scope) redirect("/portal?error=project");
  const id = scope.project;
  const action = f.get("decision");
  const path =
    "/portal/client?project=" +
    id +
    "&tab=" +
    (action ? "progress" : "messages") +
    "&notice=";
  if (action) {
    if (action !== "approved" && action !== "revision")
      throw Error("Invalid response");
    const order = (await changes(id)).find(
      (o) => o.id === f.get("order") && o.status === "pending",
    );
    if (!order) redirect(path + "changed");
    const updated = await transaction(async (client) => {
      const locked = await client.query(
        "SELECT 1 FROM project_change_order WHERE project_id=$1 AND id=$2 AND updated_at::text=$3 AND status='pending' AND price=$4 AND title=$5 FOR UPDATE",
        [id, order.id, order.stamp, order.price, order.title],
      );
      if (!locked.rowCount) return false;
      const r = await client.query(
        `UPDATE portal_entry SET decision=$1,decision_by=$2,decided_at=now()
     WHERE project_id=$3 AND change_id=$4 AND change_version=$5 AND kind='change' AND id=$6
     AND decision IS NULL AND withdrawn_at IS NULL AND EXISTS(SELECT 1 FROM portal_contact WHERE id=$2 AND is_active AND project_id=$3)
     RETURNING id`,
        [action, scope.contact, id, order.id, order.version, f.get("entry")],
      );
      return !!r.rowCount;
    });
    if (!updated) redirect(path + "changed");
  } else {
    const body = String(f.get("message") ?? "").trim();
    if (!body || body.length > 4000) redirect(path + "invalid");
    const posted = await query(
      `INSERT INTO portal_entry(project_id,contact_id,kind,body,request_id)
    SELECT $1,id,'message',$3,$4 FROM portal_contact WHERE id=$2 AND project_id=$1 AND is_active AND kind='client' ON CONFLICT(request_id) DO NOTHING RETURNING id`,
      [id, scope.contact, body, f.get("key")],
    );
    if (!posted.length) redirect(path + "sent");
  }
  // The authenticated queue is the source of truth. Email only a generic pointer.
  const link = "https://p5homeco.com/admin/finance/portal?project=" + id;
  await activeTransport()
    .send("hello@p5homeco.com", {
      subject: action
        ? "Client change response in P5"
        : "New client message in P5",
      text: "Open the P5 client queue to review this update. " + link,
      html: mailButton(link,"Review this update in P5"),
    })
    .catch(() => null);
  revalidatePath("/admin/finance/portal");
  revalidatePath("/portal/client");
  redirect(path + (action ? "recorded" : "sent"));
}
