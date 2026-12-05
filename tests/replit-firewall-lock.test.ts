import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { resolve } from "node:path";
import test from "node:test";

/**
 * Replit's package firewall blocks npm install when the lockfile resolves a
 * package Socket marks as known malware. yocto-queue 0.1.0 (the queue inside
 * p-limit 3) is refused as "Easter Egg for Russian Users", so publish dies
 * before the app builds. p-limit 2.3.0 is the last CommonJS release: same
 * pLimit(n) function, no yocto-queue. It is pinned under the only two
 * packages that ask for p-limit 3, @google-cloud/storage and p-locate.
 *
 * The other names are protestware Socket has flagged (install-time messages
 * or the Russian-user payload). None are installed today. This fails if one
 * comes back, including styled-components 5.3.5, the release that added a
 * protestware install script.
 */

const LOCKFILES = ["package-lock.json", "services/document-service/package-lock.json"];

/** Packages that must not be installed at any version. */
const BLOCKED_NAMES = ["es5-ext", "event-source-polyfill", "node-ipc", "peacenotwar"] as const;

/** Versions Socket has flagged. Any other version of these names is left alone. */
const BLOCKED_VERSIONS: Readonly<Record<string, readonly string[]>> = {
  "yocto-queue": ["0.1.0"],
  "styled-components": ["5.3.5"],
};

const BLOCKED_TARBALLS = ["yocto-queue-0.1.0.tgz", "styled-components-5.3.5.tgz"];

type LockPackage = {
  version?: string;
  resolved?: string;
  dependencies?: Record<string, string>;
  optionalDependencies?: Record<string, string>;
};

function installedName(path: string): string | null {
  const marker = "node_modules/";
  const at = path.lastIndexOf(marker);
  if (at === -1) return null;
  return path.slice(at + marker.length);
}

function problemsIn(lockText: string, label: string): string[] {
  const lock = JSON.parse(lockText) as { packages?: Record<string, LockPackage> };
  const problems: string[] = [];
  if (lockText.includes("yocto-queue")) problems.push(`${label} still mentions yocto-queue`);
  for (const tarball of BLOCKED_TARBALLS) {
    if (lockText.includes(tarball)) problems.push(`${label} resolves ${tarball}`);
  }
  for (const [path, meta] of Object.entries(lock.packages ?? {})) {
    const name = installedName(path);
    if (name && (BLOCKED_NAMES as readonly string[]).includes(name)) {
      problems.push(`${label}: ${path} is ${name}@${meta.version ?? "?"}`);
    }
    if (name && meta.version && BLOCKED_VERSIONS[name]?.includes(meta.version)) {
      problems.push(`${label}: ${path} is blocked ${name}@${meta.version}`);
    }
    for (const field of ["dependencies", "optionalDependencies"] as const) {
      for (const dep of Object.keys(meta[field] ?? {})) {
        if ((BLOCKED_NAMES as readonly string[]).includes(dep)) {
          problems.push(`${label}: ${path} depends on ${dep}`);
        }
        if (dep === "yocto-queue") problems.push(`${label}: ${path} depends on yocto-queue`);
      }
    }
  }
  return problems;
}

test("lockfiles do not resolve Socket-blocked packages", () => {
  const problems = LOCKFILES.flatMap((file) => problemsIn(readFileSync(file, "utf8"), file));
  assert.deepEqual(problems, []);
});

test("p-limit stays on the CommonJS 2.3.0 release for the packages that need it", () => {
  const pkg = JSON.parse(readFileSync("package.json", "utf8")) as {
    overrides?: Record<string, unknown>;
  };
  assert.deepEqual(pkg.overrides?.["@google-cloud/storage"], { "p-limit": "2.3.0" });
  assert.deepEqual(pkg.overrides?.["p-locate"], { "p-limit": "2.3.0" });

  const lock = JSON.parse(readFileSync("package-lock.json", "utf8")) as {
    packages?: Record<string, LockPackage>;
  };
  const limits = Object.entries(lock.packages ?? {}).filter(([path]) => installedName(path) === "p-limit");
  assert.deepEqual(
    limits.map(([path]) => path).sort(),
    [
      "node_modules/@google-cloud/storage/node_modules/p-limit",
      "node_modules/p-locate/node_modules/p-limit",
    ],
  );
  for (const [path, meta] of limits) {
    assert.equal(meta.version, "2.3.0", path);
    assert.equal(meta.resolved, "https://registry.npmjs.org/p-limit/-/p-limit-2.3.0.tgz", path);
    assert.equal(meta.dependencies?.["yocto-queue"], undefined, path);
    assert.equal(meta.dependencies?.["p-try"], "^2.0.0", path);
  }
  assert.equal(lock.packages?.["node_modules/p-try"]?.version, "2.2.0");
  assert.equal(lock.packages?.["node_modules/yocto-queue"], undefined);
});

test("storage and p-locate require() the overridden p-limit", async () => {
  const requireStorage = createRequire(resolve("node_modules/@google-cloud/storage/package.json"));
  const loaded = requireStorage("p-limit") as { __esModule?: boolean; default?: (concurrency: number) => Limit };
  // Same wrapper the CommonJS build of @google-cloud/storage emits.
  const imported = loaded.__esModule ? loaded : { default: loaded };
  const pLimit = imported.default;
  assert.equal(typeof pLimit, "function");
  const limit = pLimit(2);
  assert.equal(typeof limit.clearQueue, "function");
  let active = 0;
  let peak = 0;
  const results = await Promise.all(
    [0, 1, 2, 3].map((n) =>
      limit(async () => {
        active += 1;
        peak = Math.max(peak, active);
        await new Promise((done) => setTimeout(done, 20));
        active -= 1;
        return n;
      }),
    ),
  );
  assert.deepEqual(results, [0, 1, 2, 3]);
  assert.equal(peak, 2);

  const storage = requireStorage("@google-cloud/storage") as { Storage?: unknown };
  assert.equal(typeof storage.Storage, "function");

  const requireLocate = createRequire(resolve("node_modules/p-locate/package.json"));
  const pLocate = requireLocate("p-locate") as (
    items: string[],
    accept: (item: string) => Promise<boolean>,
  ) => Promise<string | undefined>;
  assert.equal(await pLocate(["a", "b", "c"], async (item) => item === "b"), "b");
});

type Limit = ((fn: () => Promise<unknown>, ...args: unknown[]) => Promise<unknown>) & {
  clearQueue: () => void;
};
