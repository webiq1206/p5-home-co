import { query } from "../db.ts";
import type { SessionUser } from "../auth.ts";

function validId(value: unknown): value is string {
  return typeof value === "string" && /^[1-9]\d*$/.test(value) &&
    Number.isSafeInteger(Number(value));
}

// Both views follow the same live mailbox assignments. Pin the anchor to
// its own project so a stale link can't silently select a different person.
export async function assignedProjects(contact: string, project: string, requested: string) {
  if (![contact, project, requested].every(validId)) return null;
  const options = await query<{
    id: string; project: string; name: string; full_name: string; email: string;
  }>(
    `SELECT DISTINCT ON (c.project_id) c.id,c.project_id AS project,p.name,c.full_name,anchor.email
     FROM portal_contact c JOIN p5_project p ON p.id=c.project_id
     JOIN portal_contact anchor ON anchor.id=$1 AND anchor.project_id=$2
       AND anchor.is_active AND anchor.kind='client'
     WHERE c.kind='client' AND c.is_active AND lower(c.email)=lower(anchor.email)
     ORDER BY c.project_id,c.id`,
    [contact, project],
  );
  const selected = options.find(o => String(o.project) === requested);
  if (!selected) return null;
  return {
    project: Number(selected.project), contact: Number(selected.id),
    email: selected.email, name: selected.full_name,
    projects: options.map(o => ({ id: String(o.project), contact: String(o.id), name: o.name })),
  };
}

export async function previewAssignment(
  user: SessionUser | null, project?: string, contact?: string,
) {
  if (user?.role !== "administrator" || !user.isActive ||
      !validId(project) || !validId(contact)) return null;
  return assignedProjects(contact, project, project);
}

export type ProjectScope = NonNullable<Awaited<ReturnType<typeof assignedProjects>>>;
