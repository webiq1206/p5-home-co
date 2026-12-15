"use server";

/**
 * Portal administration actions: invite, enable/disable, review submissions.
 * Finance-role gated, audited (S168, S174).
 */

import { revalidatePath } from "next/cache";
import { headers } from "next/headers";

import { getSessionUser, type SessionUser } from "../../../lib/auth.ts";
import { query, transaction } from "../../../lib/db.ts";
import { activeTransport } from "../../../lib/notifications/transport.ts";
import { createLoginTokens } from "../../../lib/portal/auth.ts";

async function requireFinanceUser(): Promise<SessionUser> {
  const user = await getSessionUser();
  if (!user || (user.role !== "administrator" && user.role !== "manager")) {
    throw new Error(
      "Finance access requires an administrator or manager session.",
    );
  }
  return user;
}

async function audit(
  actorId: number,
  action: string,
  objectId: string,
  next: unknown,
): Promise<void> {
  await query(
    `INSERT INTO finance_audit (actor_id, action, object_kind, object_id, next)
     VALUES ($1,$2,'portal_contact',$3,$4::jsonb)`,
    [actorId, action, objectId, JSON.stringify(next)],
  );
}

async function portalOrigin(): Promise<string | null> {
  const h = await headers();
  const forwarded = h.get("x-forwarded-host")?.split(",")[0]?.trim();
  const proto = h.get("x-forwarded-proto")?.split(",")[0]?.trim() || "https";
  if (
    forwarded &&
    !/^(0\.0\.0\.0|127\.0\.0\.1|\[::\]|\[::1\])/.test(forwarded)
  ) {
    return `${proto}://${forwarded}`;
  }
  const host = h.get("host");
  if (host && !/^(0\.0\.0\.0|127\.0\.0\.1|\[::\]|\[::1\])/.test(host)) {
    return `${host.startsWith("localhost") ? "http" : "https"}://${host}`;
  }
  return null;
}

export async function invitePortalContact(formData: FormData): Promise<void> {
  const user = await requireFinanceUser();
  const kind = String(formData.get("kind") ?? "");
  const vendorId = Number(formData.get("vendorId")) || null;
  const projectId = Number(formData.get("projectId")) || null;
  const fullName = String(formData.get("fullName") ?? "").trim();
  const email = String(formData.get("email") ?? "").trim();

  if (!fullName || !email.includes("@"))
    throw new Error("Name and email are required.");
  if (kind === "vendor" && !vendorId)
    throw new Error("Pick the vendor this contact belongs to.");
  if (kind === "client" && !projectId)
    throw new Error("Pick the project this client belongs to.");
  if (kind !== "vendor" && kind !== "client")
    throw new Error("Unknown contact kind.");

  if (kind === "client" && !formData.has("reviewed"))
    throw Error("Verify the client and project first.");
  // Each contact has one NULL scope column. The original unique key therefore
  // cannot prevent duplicates. Serialize invitations for the same scope and
  // address, then read under a fresh snapshot after acquiring the lock.
  const contactId = await transaction(async (client) => {
    const scope = kind === "client" ? projectId : vendorId;
    await client.query(
      "SELECT pg_advisory_xact_lock(hashtextextended($1 || lower($2), 0))",
      [`portal:${kind}:${scope}:`, email],
    );
    const key = [
      kind,
      kind === "vendor" ? vendorId : null,
      kind === "client" ? projectId : null,
      email,
    ];
    const existing = await client.query<{ id: string }>(
      `SELECT id FROM portal_contact
       WHERE kind = $1 AND vendor_id IS NOT DISTINCT FROM $2
         AND project_id IS NOT DISTINCT FROM $3 AND lower(email) = lower($4)
       ORDER BY is_active DESC, id LIMIT 1 FOR UPDATE`,
      key,
    );
    const prior = existing.rows[0];
    if (prior) {
      await client.query(
        "UPDATE portal_contact SET is_active = TRUE, full_name = $2 WHERE id = $1",
        [prior.id, fullName],
      );
      return prior.id;
    }
    const inserted = await client.query<{ id: string }>(
      `INSERT INTO portal_contact (kind, vendor_id, project_id, email, full_name, invited_by)
       VALUES ($1,$2,$3,$4,$5,$6) RETURNING id`,
      [...key, fullName, user.id],
    );
    return inserted.rows[0].id;
  });
  await audit(user.id, "portal_invite", email, {
    kind,
    vendorId,
    projectId,
    fullName,
  });

  // Send the first sign-in link right away so the invite is one step.
  const origin = await portalOrigin();
  if (origin) {
    const tokens = await createLoginTokens(email, contactId);
    const transport = activeTransport();
    for (const { contact, token } of tokens) {
      const url = `${origin}/api/portal/auth?token=${token}`;
      await transport.send(contact.email, {
        subject: "Your P5 Home Co portal access",
        text:
          `Hello ${contact.fullName},\n\nP5 Home Co set up portal access for you. ` +
          `Sign in with this one-time link (expires in 15 minutes):\n\n${url}\n\n` +
          `You can request a fresh link any time at ${origin}/portal.`,
        html:
          `<p>Hello ${contact.fullName},</p>` +
          `<p>P5 Home Co set up portal access for you. ` +
          `<a href="${url}">Sign in with this one-time link</a> (expires in 15 minutes).</p>` +
          `<p>You can request a fresh link any time at <a href="${origin}/portal">${origin}/portal</a>.</p>`,
      });
    }
  }
  revalidatePath("/admin/finance/portal");
}

export async function setContactActive(formData: FormData): Promise<void> {
  const user = await requireFinanceUser();
  const id = Number(formData.get("id"));
  const active = String(formData.get("active")) === "true";
  if (!id) throw new Error("Contact id is required.");

  await query(`UPDATE portal_contact SET is_active = $2 WHERE id = $1`, [
    id,
    active,
  ]);
  // Disabling access also ends any live sessions immediately.
  if (!active) {
    await query(`DELETE FROM portal_session WHERE contact_id = $1`, [id]);
    await query(
      `UPDATE portal_login_token SET used_at=now() WHERE contact_id=$1 AND used_at IS NULL`,
      [id],
    );
  }
  await audit(
    user.id,
    active ? "portal_enable" : "portal_disable",
    String(id),
    { active },
  );
  revalidatePath("/admin/finance/portal");
}

export async function reviewSubmission(formData: FormData): Promise<void> {
  const user = await requireFinanceUser();
  const id = Number(formData.get("id"));
  if (!id) throw new Error("Submission id is required.");
  await query(
    `UPDATE portal_submission SET reviewed_at = now(), reviewed_by = $2 WHERE id = $1`,
    [id, user.id],
  );
  await audit(user.id, "portal_submission_reviewed", String(id), null);
  revalidatePath("/admin/finance/portal");
}

export async function manageProject(form: FormData) {
  const user = await requireFinanceUser();
  const project = Number(form.get("project"));
  const action = String(form.get("action"));
  const value = (name: string) => String(form.get(name) ?? "").trim();
  const { redirect } = await import("next/navigation");
  const path = "/admin/finance/portal?project=" + project;
  const { projectInfo, cabinet } =
    await import("../../../lib/portal/project.ts");
  const { confirmed } = await import("../../../lib/portal/policy.ts");
  const data = await projectInfo(project);
  if (!data) throw Error("Project unavailable");
  const p = data.project;
  let note = "saved";
  try {
    if (action === "confirm") {
      if (
        !form.has("checked") ||
        value("version") !== data.version ||
        !data.customer ||
        !confirmed(
          p.contractAmount,
          p.approvedChangeOrders,
          p.invoicedToDate,
          true,
        )
      )
        throw Error();
      await query(
        `INSERT INTO portal_publication(project_id,contract_version,reviewed_by) VALUES ($1,$2,$3)
     ON CONFLICT(project_id) DO UPDATE SET contract_version=$2,reviewed_by=$3,updated_at=now()`,
        [project, data.version, user.id],
      );
    } else if (action === "drive" || action === "detach") {
      let root: string | null = null;
      if (action === "drive") {
        const { driveFolderIdFrom, driveCreateFolder } =
          await import("../../../lib/integrations/google-drive.ts");
        const { openDrive } = await import("../../../lib/scopes/drive.ts");
        const { verifyRoot, foldersFor, albums } =
          await import("../../../lib/portal/files.ts");
        const drive = await openDrive();
        root = driveFolderIdFrom(value("folder"));
        if (
          !root ||
          !drive ||
          !form.has("checked") ||
          !(await verifyRoot(drive, root, project))
        )
          throw Error();
        const prior = await query(
          "SELECT 1 FROM portal_publication WHERE drive_root=$1 AND project_id<>$2",
          [root, project],
        );
        if (prior.length) throw Error();
        const existing = await foldersFor(drive, root);
        for (const [index, name] of albums.entries())
          if (!existing[index])
            await driveCreateFolder(drive, root, name, {
              p5ClientPublication: p.p5Id,
            });
        if (!(await foldersFor(drive, root)).every(Boolean)) throw Error();
      }
      await query(
        `INSERT INTO portal_publication(project_id,drive_root) VALUES ($1,$2)
    ON CONFLICT(project_id) DO UPDATE SET drive_root=$2,updated_at=now()`,
        [project, root],
      );
    } else if (action === "pair" || action === "unpair") {
      let cipher: string | null = null;
      if (action === "pair") {
        const { encryptSecret } =
          await import("../../../lib/finance/crypto.ts");
        if (!/^[\w-]{1,600}\.[\w-]{43}$/.test(value("code"))) throw Error();
        cipher = encryptSecret(value("code"));
        if (!(await cabinet(p.p5Id, cipher))) throw Error();
      }
      await query(
        `INSERT INTO portal_publication(project_id,cabinet_cipher) VALUES ($1,$2)
     ON CONFLICT(project_id) DO UPDATE SET cabinet_cipher=$2,updated_at=now()`,
        [project, cipher],
      );
    } else if (action === "withdraw") {
      await query(
        `UPDATE portal_entry SET withdrawn_at=now() WHERE project_id=$1 AND id=$2
    AND actor_id IS NOT NULL AND decision IS NULL AND kind<>'message'`,
        [project, value("entry")],
      );
    } else if (action === "publish") {
      const kind = value("kind"),
        body = value("body");
      if (
        !["change", "milestone", "message", "progress"].includes(kind) ||
        !body ||
        body.length > 4000
      )
        throw Error();
      const order =
        kind === "change"
          ? data.orders.find(
              (o) => o.version === value("order") && o.status === "pending",
            )
          : null;
      if (
        (kind === "change" && !order) ||
        (kind === "milestone" && !value("date"))
      )
        throw Error();
      const posted = await query(
        `INSERT INTO portal_entry(project_id,actor_id,kind,body,event_on,change_id,change_version,price,request_id)
    VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9) ON CONFLICT(request_id) DO NOTHING RETURNING id`,
        [
          project,
          user.id,
          kind,
          body,
          kind === "milestone" ? value("date") : null,
          order?.id ?? null,
          order?.version ?? null,
          order?.price ?? null,
          value("key"),
        ],
      );
      if (posted.length && form.has("notify")) {
        const contacts = await query<{ email: string }>(
          "SELECT DISTINCT lower(email) email FROM portal_contact WHERE is_active AND kind='client' AND project_id=$1",
          [project],
        );
        const transport = activeTransport();
        const results = await Promise.all(
          contacts.map((c) =>
            transport
              .send(c.email, {
                subject: "A new update in your P5 project",
                text: "Sign in to your P5 portal to view the update. https://p5homeco.com/portal",
                html: '<p><a href="https://p5homeco.com/portal">Open your P5 portal</a> to view your project update.</p>',
              })
              .catch(() => ({ ok: false })),
          ),
        );
        if (!results.length || results.some((r) => !r.ok)) note = "notice";
      }
    } else throw Error();
    await audit(user.id, "portal_" + action, p.p5Id, {
      project,
      action,
      entry: value("entry") || value("key") || null,
    });
  } catch {
    note = ["drive", "pair", "publish", "confirm"].includes(action)
      ? action
      : "retry";
  }
  revalidatePath("/admin/finance/portal");
  revalidatePath("/portal/client");
  redirect(path + "&result=" + note);
}
