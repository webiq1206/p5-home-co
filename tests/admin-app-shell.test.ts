import assert from "node:assert/strict";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";

const read = (path: string) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");
const css = read("app/admin/admin.css").replace(/\/\*[\s\S]*?\*\//g, match => match.replace(/[^\n]/g, " ").replace(/^ {2}/, "/*").replace(/ {2}$/, "*/"));
const rawCss = read("app/admin/admin.css");
const enhance = read("app/admin/AdminEnhance.tsx");

function pages(dir: string, found: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) pages(path, found);
    else if (name === "page.tsx") found.push(path);
  }
  return found;
}

test("every admin screen is inside the app shell", () => {
  assert.match(read("app/admin/layout.tsx"), /<AdminEnhance \/>/);
  const root = new URL("../app/admin", import.meta.url).pathname;
  for (const page of pages(root)) {
    if (page.endsWith("/login/page.tsx")) continue;
    // A page has the shell from itself or from a layout between it and the admin root.
    let dir = page.slice(0, page.lastIndexOf("/")), covered = /AdminChrome/.test(readFileSync(page, "utf8"));
    while (!covered && dir.length >= root.length) {
      try { covered = dir !== root && /AdminChrome/.test(readFileSync(join(dir, "layout.tsx"), "utf8")); } catch { /* no layout here */ }
      dir = dir.slice(0, dir.lastIndexOf("/"));
    }
    // Detail pages that swap the menu for a back bar still use the shared bar styles.
    covered ||= /admin-bar/.test(readFileSync(page, "utf8"));
    assert.ok(covered, `${page.slice(root.length)} is outside the app shell`);
  }
});

test("the phone behaviours only set attributes, and only below 760px", () => {
  assert.ok(!/appendChild|insertBefore|insertAdjacent|innerHTML|\.remove\(\)|replaceWith|classList/.test(enhance), "AdminEnhance must not insert, move or restyle nodes");
  assert.match(enhance, /\(max-width: 759px\)/);
  for (const attribute of ["data-cards", "data-label", "data-clamp", "data-fold", "data-fold-head"]) {
    assert.ok(enhance.includes(attribute) && css.includes(attribute), `${attribute} needs both the script and the style`);
  }
  // A tap target that opens something says so to assistive technology and works from the keyboard.
  assert.ok(enhance.includes('"aria-expanded"') && enhance.includes('"tabindex"') && enhance.includes('"keydown"'));
  // Reading matter, forms and anything asking for attention are never clamped or folded.
  for (const kept of [".kb-article", "form", ".lead-why", '[role="alert"]', ":target"]) assert.ok(enhance.includes(kept), `${kept} must be kept open`);
});

test("folding and clamping are phone only and the app shell never reaches the public site", () => {
  const phone = css.slice(rawCss.indexOf("Phone behaviours"));
  const outside = phone.replace(/@media \(max-width: 759px\) \{[\s\S]*?\n\}\n/g, "");
  assert.ok(!/data-fold="closed"|data-clamp="closed"|table\[data-cards\] > thead/.test(outside), "content may only be hidden inside the phone media query");
  const shell = css.slice(rawCss.indexOf("App shell (owner"));
  for (const rule of shell.match(/^[^@\s/}][^{}]*\{/gm) ?? []) {
    const selector = rule.slice(0, -1).trim();
    if (/^(from|to|\d+%)/.test(selector)) continue;
    // Commas inside :where(...) and :is(...) do not start a new selector.
    let flat = selector; while (/\([^()]*\)/.test(flat)) flat = flat.replace(/\([^()]*\)/g, "");
    for (const part of flat.split(",")) {
      assert.ok(/^\s*(\.admin-body|\.admin-|\.app-|textarea\.app-)/.test(part), `"${part.trim()}" is not scoped to the admin`);
    }
  }
  assert.ok(!css.includes("—") && !enhance.includes("—"));
});

test("phone tab strips scroll the last pill into view and a lead keeps the tab bar", () => {
  const block = (selector: string) => css.match(new RegExp(`${selector.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")} \\{[^}]*\\}`))?.[0] ?? "";
  const tabs = block(".admin-body .app-tabs");
  const fin = block(".admin-body .fin-nav, .admin-body .kb-nav, .admin-body .fin-subnav");
  assert.match(block(".admin-body .app-tab"), /flex: 0 0 auto/);
  for (const rule of [tabs, fin]) {
    assert.match(rule, /min-width: 0/);
    assert.match(rule, /overflow-x: auto/);
  }
  assert.match(css, /\.admin-body \.app-tabs::after/);
  assert.match(css, /\.admin-body \.fin-nav::after/);
  const lead = read("app/admin/lead/[id]/page.tsx");
  assert.match(lead, /AdminChrome/);
  assert.match(lead, /Client folder: not created yet/);
  assert.match(lead, /QuickBooks/);
  const pricing = read("app/admin/pricing/PricingReleases.tsx");
  assert.match(pricing, /Discard this check/);
  assert.match(pricing, /This file matches live pricing exactly/);
  assert.ok(pricing.indexOf("app-counts") < pricing.indexOf("This file matches live pricing exactly"));
});

test("touch targets in the shell are at least 44px", () => {
  for (const [name, pattern] of [
    ["tab bar link", /\.admin-body \.admin-nav-link \{[^}]*min-height: (\d+)px/],
    ["action button", /\.admin-body \.lead-action, \.admin-body \.dash-menu-group li a \{[^}]*min-height: (\d+)px/],
    ["app button", /\.app-btn \{[^}]*min-height: (\d+)px/],
    ["field", /\.admin-body main :where\(input:not[^{]*\{[^}]*min-height: (\d+)px/],
    ["plain button", /\.admin-body main :where\(button:not\(\[class\]\)[^{]*\{[^}]*min-height: (\d+)px/],
    ["fold heading", /\[data-fold\] > \[data-fold-head\] \{[^}]*min-height: (\d+)px/],
  ] as const) {
    const match = css.match(pattern);
    assert.ok(match, `${name} rule not found`);
    assert.ok(Number(match[1]) >= 44, `${name} is ${match[1]}px`);
  }
});

test("app screens: tabs, tucked add forms and plain words (owner, 4 December 2026)", () => {
  // An empty add form waits behind its button, on a phone only, and a form in use is never tucked.
  assert.ok(enhance.includes("data-tuck") && css.includes('form[data-tuck="closed"]'));
  assert.match(enhance, /filled \|\| form\.querySelector\('\[role="alert"\]/);
  const afterPhone = rawCss.slice(rawCss.lastIndexOf("@media (max-width: 759px)"));
  assert.ok(afterPhone.includes('form[data-tuck="closed"]'), "a tucked form is hidden only inside the phone media query");
  assert.equal(rawCss.split('form[data-tuck="closed"] >').length, 2);
  for (const [name, pattern] of [["tab", /\.admin-body \.app-tab \{[^}]*min-height: (\d+)px/], ["row", /\.admin-body \.app-nav-row \{[^}]*min-height: (\d+)px/], ["back", /\.admin-body \.app-back \{[^}]*min-height: (\d+)px/]] as const) {
    const match = rawCss.match(pattern);
    assert.ok(match && Number(match[1]) >= 44, `${name} target`);
  }
  // The estimator setup screen is tabs and a record view, not one long page.
  const setup = read("app/admin/p5-estimators/page.tsx");
  assert.match(setup, /role="tablist"/);
  assert.match(setup, /className="app-back"/);
  assert.ok(!/style=\{\{/.test(setup), "the screen uses the app blocks, not inline styles");
  // Every long screen is tabs, a change that reaches another system asks in a sheet, and no page uses a browser confirm.
  assert.match(read("app/admin/lead-manager/meta/MetaPanel.tsx"), /role="tablist"/);
  assert.match(read("app/admin/lead-manager/meta/MetaPanel.tsx"), /className="app-sheet"/);
  assert.match(read("app/admin/finance/health/page.tsx"), /<AppTabs base="\/admin\/finance\/health"/);
  assert.match(read("app/admin/AppTabs.tsx"), /aria-current=\{tab\.id === current \? "page" : undefined\}/);
  assert.match(rawCss, /\.admin-body \.app-open-row > summary \{[^}]*min-height: (4[4-9]|[5-9]\d)px/);
  const adminSources = (dir: string): string[] => readdirSync(dir, { withFileTypes: true }).flatMap(entry =>
    entry.isDirectory() ? adminSources(`${dir}/${entry.name}`) : /\.tsx$/.test(entry.name) ? [`${dir}/${entry.name}`] : []);
  for (const file of adminSources(new URL("../app/admin", import.meta.url).pathname)) {
    const shown = readFileSync(file, "utf8").split("\n").filter(line => !/^\s*(\*|\/\/|\/\*|\{\/\*)/.test(line)).join("\n").replace(/\{\/\*[\s\S]*?\*\/\}/g, "").replace(/\/\*[\s\S]*?\*\//g, "");
    assert.ok(!/window\.confirm\(/.test(shown), `${file} uses a browser confirm`);
    assert.ok(!shown.includes("\u2014"), `${file} shows an em dash`);
  }
  // No internal section code in anything a person reads (comments keep theirs).
  for (const page of pages(new URL("../app/admin", import.meta.url).pathname)) {
    const shown = readFileSync(page, "utf8").split("\n").filter(line => !/^\s*(\*|\/\/|\/\*)/.test(line)).join("\n");
    assert.ok(!/\((?:[a-z ,-]*,\s*)?S\d{1,3}[-\/\d, S]*\)/.test(shown), `${page} shows an internal section code`);
  }
});

test("brand sites get every app block the shared estimator screens use", async () => {
  const { appScreensCss, BRAND_FRAME } = await import("../scripts/p5-admin-app-css.mjs");
  const sheet = BRAND_FRAME + appScreensCss();
  for (const file of ["app/admin/p5-estimators/page.tsx", "components/P5OverheadReview.tsx", "components/ProjectServiceDefaultsEditor.tsx", "components/P5CostEditor.tsx"]) {
    const used = new Set([...read(file).matchAll(/\bapp-[a-z0-9-]+/g)].map(m => m[0]));
    for (const name of used) assert.ok(sheet.includes(`.${name}`), `${file} uses ${name}, which the brand stylesheet does not define`);
  }
  for (const token of new Set([...sheet.matchAll(/var\((--[a-z0-9-]+)/g)].map(m => m[1]))) assert.ok(BRAND_FRAME.includes(`${token}:`), `${token} is not set for a brand site`);
});
