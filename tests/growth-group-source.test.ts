import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { readGroupSource } from "../app/admin/growth/group-source.ts";

const id = "test-id";
const testFingerprint = "6cc41d5ec590ab78cccecf81ef167d418c309a4598e8e45fef78039f7d9aa9fe";
const read = (drive: Parameters<typeof readGroupSource>[0]) => readGroupSource(drive, testFingerprint);
const owner = {
  id, mimeType: "application/vnd.google-apps.spreadsheet", ownedByMe: true,
  owners: [{ emailAddress: "hello@p5homeco.com" }], shared: false, trashed: false,
  modifiedTime: "2026-12-21T22:00:00.000Z",
};
const valid = {
  spreadsheetId: id,
  valueRanges: [
    { range: "Groups!B5:O1000", majorDimension: "ROWS", values: [["Facebook group", "Membership"], ["Test", "Joined", 0]] },
    { range: "'Activity'!B5:O1000", majorDimension: "ROWS", values: [["Facebook group", "Date"], [], ["Test", "12/21/2026"]] },
  ],
};

function fixture(...responses: Response[]) {
  const urls: URL[] = [];
  const fetcher: typeof fetch = async (input, init) => {
    assert.equal(init?.cache, "no-store");
    assert.equal(init?.redirect, "error");
    assert.equal(init?.method ?? "GET", "GET");
    assert.ok(new Headers(init?.headers).get("authorization")?.startsWith("Bearer "));
    urls.push(new URL(String(input)));
    const reply = responses.shift();
    assert.ok(reply);
    return reply;
  };
  return { urls, drive: { token: "offline", fetcher } };
}

test("admin groups is read-only and verifies the same permissions before any Drive reads", () => {
  const route = readFileSync(new URL("../app/api/admin/growth/groups/route.ts", import.meta.url), "utf8");
  const beforeDrive = route.slice(0, route.indexOf("await driveStatus()"));
  for (const gate of ["getSessionUser()", "user?.isActive", "view_reports", "view_all_leads", "canSeeFinance(user.role)"]) {
    assert.ok(beforeDrive.includes(gate));
  }
  assert.match(route, /private, no-store/);
  assert.match(route, /status\.mode !== "account"/);
  assert.doesNotMatch(route, /export (async )?function (POST|PUT|PATCH|DELETE)/);
});

test("reads only the two tracker ranges with display values and no extra metadata", async () => {
  const f = fixture(Response.json({ files: [owner] }), Response.json(valid));
  const data = await read(f.drive);
  assert.deepEqual(Object.keys(data).sort(), ["activity", "groups", "modifiedAt", "readAt"]);
  assert.equal(data.modifiedAt, owner.modifiedTime);
  assert.ok(Number.isFinite(Date.parse(data.readAt)));
  assert.deepEqual(data.groups[1].slice(0, 3), ["Test", "Joined", "0"]);
  assert.equal(data.activity[0][0], "Facebook group");
  assert.equal(data.activity.length, 2);
  assert.equal(data.activity[1].length, 14);
  assert.equal(f.urls[0].pathname, "/drive/v3/files");
  assert.match(f.urls[0].searchParams.get("q") ?? "", /'me' in owners/);
  assert.equal(f.urls[1].origin, "https://sheets.googleapis.com");
  assert.deepEqual(f.urls[1].searchParams.getAll("ranges"), ["Groups!B5:O", "Activity!B5:O"]);
  assert.equal(f.urls[1].searchParams.get("valueRenderOption"), "FORMATTED_VALUE");
});

test("refuses wrong, non-private, trashed or unowned workbooks before any cell reads", async () => {
  for (const change of [{ id: "other" }, { shared: true }, { ownedByMe: false }, { trashed: true },
    { owners: [{ emailAddress: "other@example.org" }] }, { mimeType: "application/pdf" }]) {
    const f = fixture(Response.json({ files: [{ ...owner, ...change }] }));
    await assert.rejects(read(f.drive));
    assert.equal(f.urls.length, 1);
  }
});

test("renews once on expired credentials and rechecks ownership before retrying", async () => {
  const f = fixture(Response.json({ files: [owner] }), new Response(null, { status: 401 }),
    Response.json({ files: [{ ...owner, ownedByMe: false }] }));
  let count = 0;
  await assert.rejects(read({ ...f.drive, renew: async () => { count++; return "renewed"; } }));
  assert.equal(count, 1);
  assert.deepEqual(f.urls.map(url => url.hostname), ["www.googleapis.com", "sheets.googleapis.com", "www.googleapis.com"]);
});

test("never bypasses a permission denial or accepts partial or switched tab data", async () => {
  for (const response of [
    Response.json({ error: { errors: [{ reason: "insufficientPermissions" }] } }, { status: 403 }),
    Response.json({ ...valid, valueRanges: [] }),
    Response.json({ ...valid, valueRanges: [...valid.valueRanges].reverse() }),
    Response.json({ ...valid, spreadsheetId: "other" }),
  ]) {
    const f = fixture(Response.json({ files: [owner] }), response);
    await assert.rejects(read(f.drive));
    assert.equal(f.urls.length, 2);
  }
});

test("a disabled Sheets API permits only the private export of the same workbook", async () => {
  const f = fixture(Response.json({ files: [owner] }),
    Response.json({ error: { details: [{ reason: "SERVICE_DISABLED" }] } }, { status: 403 }),
    new Response(null, { status: 403 }));
  await assert.rejects(read(f.drive));
  assert.equal(f.urls[2].origin, "https://www.googleapis.com");
  assert.equal(f.urls[2].pathname, "/drive/v3/files/" + id + "/export");
  assert.equal(f.urls.length, 3);
});

test("lookalike files never replace the pinned production source", async () => {
  const f = fixture(Response.json({ files: [owner] }));
  await assert.rejects(readGroupSource(f.drive));
  assert.equal(f.urls.length, 1);
});
