import assert from "node:assert/strict";
import test from "node:test";

import nextConfig from "../next.config.ts";

test("/instant-estimate redirects with HTTP 301 to /estimator and adds no query string", async () => {
  assert.equal(typeof nextConfig.redirects, "function");
  const redirects = await nextConfig.redirects();
  const matches = redirects.filter((entry) => entry.source === "/instant-estimate");
  assert.equal(matches.length, 1);
  const rule = matches[0];
  assert.ok(rule);
  assert.equal(rule.destination, "/estimator");
  assert.equal(rule.statusCode, 301);
  assert.equal(rule.destination.includes("?"), false);
  assert.equal(new URL(rule.destination, "https://p5homeco.com").search, "");
});
