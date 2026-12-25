// Node/ESBuild tests can pass even when the release bundler leaves a
// free variable in a client chunk. Verify the actual shipping code too.
import {readdirSync,readFileSync} from "node:fs";
import {join} from "node:path";
import assert from "node:assert/strict";

const root=".next/static/chunks";
let found=0;
for(const path of readdirSync(root,{recursive:true})){
  if(!path.endsWith(".js"))continue;
  const source=readFileSync(join(root,path),"utf8");
  if(!source.includes("No dated draw is linked to ICCU"))continue;
  found++;
  assert.ok(!/(?:^|[^\w$.])day\s*\(/.test(source),
    "An uncompiled day() call remains in the shipped lender calculation in "+path);
}
assert.ok(found,"Expected a production client chunk with the lender test");
console.log("Verified the production lender date calculation in",found,"client chunk(s).");
