import { query, transaction } from "../db.ts";
import { openDrive } from "../scopes/drive.ts";
import {
  driveFolders,
  driveGet,
  namedAccess,
} from "../integrations/google-drive.ts";
import { portalRoot, claimEmptyFolder, verifyRoot } from "./files.ts";

// A previous publication, even a withdrawn one, always requires manual setup.
export async function linkEmptyProjects(actor: number) {
  const drive = await openDrive();
  if (!drive || !namedAccess(await driveGet(drive, portalRoot)))
    throw Error("Check Drive");
  const folders = await driveFolders(drive, portalRoot);
  const jobs = await query<{
    id: string;
    p5_id: string;
  }>(`SELECT id,p5_id FROM p5_project p
 WHERE status='Active' AND nullif(trim(p.qbo_customer_id),'') IS NOT NULL
 AND NOT EXISTS (SELECT 1 FROM p5_project other WHERE other.qbo_customer_id=p.qbo_customer_id AND other.id<>p.id)
 AND EXISTS (SELECT 1 FROM qbo_txn t WHERE t.txn_type='Invoice' AND t.customer_qbo_id=p.qbo_customer_id)
 AND NOT EXISTS (SELECT 1 FROM portal_contact c WHERE c.project_id=p.id)
 AND NOT EXISTS (SELECT 1 FROM portal_publication b WHERE b.project_id=p.id) ORDER BY id`);
  const queue = jobs
    .filter((j) => folders.some((f) => f.name === j.p5_id))
    .slice(0, 12);
  let linked = 0,
    skipped = 0;
  async function next() {
    while (queue.length) {
      const j = queue.shift()!;
      try {
        const id = Number(j.id);
        const root = await claimEmptyFolder(drive!, id, j.p5_id, folders);
        if (!root || !(await verifyRoot(drive!, root.id, id)))
          throw Error("Unverified folder");
        const saved = await transaction(async (c) => {
          await c.query(
            "SELECT pg_advisory_xact_lock(hashtextextended($1,0))",
            ["portal-files:" + id],
          );
          const result = await c.query(
            `INSERT INTO portal_publication(project_id,drive_root)
       SELECT id,$2 FROM p5_project p WHERE id=$1 AND p5_id=$3 AND status='Active'
       AND NOT EXISTS (SELECT 1 FROM portal_contact WHERE project_id=$1)
       ON CONFLICT DO NOTHING RETURNING project_id`,
            [id, root.id, j.p5_id],
          );
          if (!result.rowCount) return false;
          await c.query(
            `INSERT INTO finance_audit(actor_id,action,object_kind,object_id) VALUES ($1,'stage_empty_folders','portal_publication',$2)`,
            [actor, String(id)],
          );
          return true;
        });
        if (saved) linked++;
        else skipped++;
      } catch {
        skipped++;
      }
    }
  }
  await Promise.all([next(), next(), next()]);
  return { linked, skipped };
}
