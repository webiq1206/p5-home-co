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
