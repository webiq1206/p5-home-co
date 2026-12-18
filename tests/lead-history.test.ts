import test from "node:test";
import assert from "node:assert/strict";
import {createHash} from "node:crypto";
import {leadDatabase} from "./fixtures/lead-db.ts";
import {recordHistory, readSnapshot, snapshot, findInquiries} from "../app/lib/leads/history.ts";
import {POST} from "../app/api/leads/history-transfer/route.ts";

const history = ["1","2"].map(id=>({id,full_name:"Sample",phone:"5550100",lead_source:id==="1"?"facebook":"boisecabinet.co",created_at:"2026-12-03T17:00:00",notes:[{content:"Only in history"}],tasks:[{completed:false}]}));
const payload=JSON.stringify(history);
const pin={digest:createHash("sha256").update(payload).digest("hex"),bytes:Buffer.byteLength(payload),rows:2};
const post=(body:string,size=pin.bytes)=>new Request("https://example.invalid/api/leads/history-transfer",{method:"POST",headers:{"Content-Type":"application/octet-stream","Content-Length":String(size)},body});

test("Only the exact, bounded snapshot may cross. The production route is closed off-host.",async()=>{
  assert.deepEqual(await readSnapshot(post(payload),pin),history);
  for(const altered of [payload+"x",payload.slice(1),payload.replace("Only","Test")])
    assert.equal(await readSnapshot(post(altered),pin),null);
  assert.equal(await readSnapshot(post(payload),snapshot),null);
  assert.equal(await readSnapshot(post(payload),{...pin,rows:3}),null);
  assert.equal((await POST(post(payload))).status,404);
});
test("One admin search, immutable history, no synthetic leads, no contact-based merges",async()=>{
  const db=await leadDatabase();
  try {
    for(const role of ["sales_rep","manager","project_manager","lead_coordinator",""]) assert.equal(await findInquiries(role),null);
    await recordHistory(history);
    await recordHistory(history);
    await assert.rejects(recordHistory([history[0],history[0]]));
    await assert.rejects(recordHistory([{...history[0],id:"3"},{...history[0],full_name:"Changed"}]));
    const rows=await findInquiries("administrator");
    assert.equal(rows?.length,2);
    assert.deepEqual(rows?.map(r=>r.brand).sort(),["Boise Cabinet Co","Facebook"]);
    assert.equal(rows?.[0].history.notes[0].content,"Only in history");
    assert.equal(rows?.[0].history.tasks[0].completed,false);
    assert.equal((await db.rows("SELECT * FROM deal")).length,0);
    assert.equal((await db.rows("SELECT * FROM contact")).length,0);
  } finally { await db.close(); }
});
