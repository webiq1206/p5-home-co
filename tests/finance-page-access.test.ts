import { test } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { relative, join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

// App Router executes layouts and pages independently. A guard in the layout
// alone cannot guarantee authorization before the child starts a loader.
const admin = fileURLToPath(new URL("../app/admin/", import.meta.url));
for (const [area, guard] of [["finance", "requireFinanceViewer"], ["kb", "requireStaffViewer"]]) {
  test(area + " pages enforce access before loading data", () => {
    const dir = join(admin, area);
    const pages = readdirSync(dir, { recursive: true, encoding: "utf8" })
      .filter(p => /(^|[\\/])page\.tsx$/.test(p));
    assert.ok(pages.length > 0);
    const layout = readFileSync(join(dir, "layout.tsx"), "utf8");
    assert.match(layout, /await getSessionUser\(\)/);
    assert.ok(layout.includes('redirect("/admin/login")'));
    for (const route of pages) {
      const path = join(dir, route);
      const source = readFileSync(path, "utf8");
      const from = relative(dirname(path), join(admin, "page-access.ts")).split("\\").join("/");
      assert.ok(source.includes('import { ' + guard + ' } from "' + from + '"'), route);
      const start = source.match(/export default async function \w+\([\s\S]*?\) \{\s*([^\n]+)/);
      assert.ok(start, route);
      assert.match(start[1], new RegExp("^(?:const \\w+ = )?await " + guard + "\\(\\);$"), route);
    }
  });
}
