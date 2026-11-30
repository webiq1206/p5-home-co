/**
 * /instant-estimate is the public address the brand sites publish. This site's
 * estimator is /estimator, so the old path redirects there for good and keeps
 * whatever query string the visitor arrived with.
 */
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

test("/instant-estimate redirects permanently to /estimator and keeps the query string", () => {
  const source = readFileSync("next.config.ts", "utf8");
  const at = source.indexOf('source: "/instant-estimate"');
  assert.ok(at > 0, "next.config.ts declares the /instant-estimate redirect");
  const block = source.slice(at, at + 280);
  assert.match(block, /destination:\s*"\/estimator"/);
  assert.match(block, /statusCode:\s*301/);
  // A destination with its own query would replace the incoming one. This one has none.
  assert.doesNotMatch(block, /destination:\s*"\/estimator\?/);
  assert.doesNotMatch(block, /\/instant-estimate\/:path\*/);
});
