import test from "node:test";
import assert from "node:assert/strict";
import {
  DriveError,
  DRIVE_FOLDER_MIME,
  driveGet,
  type DriveFile,
} from "../app/lib/integrations/google-drive.ts";
import { checkParent, failureCode } from "../app/lib/portal/drive-check.ts";
import { claimEmptyFolder, portalRoot } from "../app/lib/portal/files.ts";
const folder: DriveFile = {
  id: portalRoot,
  name: "Root",
  mimeType: DRIVE_FOLDER_MIME,
  capabilities: { canAddChildren: true },
  ownedByMe: true,
  shared: false,
};
test("folder verification requires the designated private folder and write capability", () => {
  assert.equal(checkParent(null), "no-folder");
  assert.equal(checkParent({ ...folder, id: "another" }), "no-folder");
  assert.equal(
    checkParent({ ...folder, capabilities: { canAddChildren: false } }),
    "readonly",
  );
  assert.equal(
    checkParent({ ...folder, shared: true, permissions: [{ type: "anyone" }] }),
    "sharing",
  );
  assert.equal(checkParent(folder), null);
});
test("Drive returns actionable codes without provider messages or secrets", async () => {
  for (const reason of ["accessNotConfigured", "SERVICE_DISABLED"]) {
    const fetcher = async () =>
      Response.json(
        {
          error: {
            message: "private",
            errors: [
              { reason: reason === "SERVICE_DISABLED" ? "forbidden" : reason },
            ],
            details: [{ reason }],
          },
        },
        { status: 403 },
      );
    await assert.rejects(
      driveGet({ token: "fixture", fetcher }, portalRoot),
      (e) => failureCode(e, "folder") === "api-disabled",
    );
  }
  assert.equal(
    failureCode(new DriveError(400, "invalid_grant", "private"), "exchange"),
    "code",
  );
  assert.equal(
    failureCode(new DriveError(403, "scope", "private"), "exchange"),
    "scope",
  );
  assert.equal(failureCode(new Error("private"), "storage"), "storage");
});
test("only empty, unshared, uniquely numbered folders can be paired", async () => {
  const project = "P5-2026-1234";
  const root = { ...folder, id: "id1", name: project, parents: [portalRoot] };
  const photos = {
    ...folder,
    id: "2",
    name: "Client Photos",
    parents: ["id1"],
  };
  const docs = { ...photos, name: "Client Documents", id: "3" };
  let children = [photos, docs],
    writes = 0,
    hasFile = false;
  const fetcher = async (
    input: string | URL | Request,
    options?: RequestInit,
  ) => {
    if (options?.method === "PATCH") {
      writes++;
      return Response.json({
        ...root,
        appProperties: { p5PortalProject: "3" },
      });
    }
    return Response.json({
      files: String(input).includes("id1")
        ? children
        : hasFile
          ? [{ id: "x" }]
          : [],
    });
  };
  const claim = (dirs: DriveFile[]) =>
    claimEmptyFolder({ token: "fixture", fetcher }, 3, project, dirs);
  assert.equal(await claim([{ ...root, name: "P5-2026-1235" }]), null);
  await assert.rejects(claim([root, root]));
  await assert.rejects(claim([{ ...root, shared: true }]));
  await assert.rejects(claim([{ ...root, parents: ["other"] }]));
  await assert.rejects(
    claim([{ ...root, appProperties: { p5PortalProject: "99" } }]),
  );
  children = [photos, photos];
  await assert.rejects(claim([root]));
  children = [photos, docs];
  hasFile = true;
  await assert.rejects(claim([root]));
  assert.equal(writes, 0);
  hasFile = false;
  assert.equal((await claim([root]))?.appProperties?.p5PortalProject, "3");
  assert.equal(writes, 1);
});
