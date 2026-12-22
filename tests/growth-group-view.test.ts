import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { boiseDay, dayKey, safeLink, trackerView } from "../app/admin/growth/group-view.ts";

const groups = ["Facebook group","Membership","How to participate","Purpose and rules","Page access",
  "Privacy","Members","Posts today","Posts last month","Last checked","Feed review","Promotion limits","Group URL","Other source"];
const activity = ["Facebook group","Boise date","Type","Status","Context or result","P5 wording",
  "Post URL","Replies","Reactions","Lead","HubSpot URL","Owner","Follow-up","Next action"];
const readAt = "2026-12-22T03:25:00Z";
const payload = {readAt, groups:[groups], activity:[activity]};
const row = (status:string,lead="None",due="",crm="") =>
  ["Sample","12/21/2026","Comment",status,"","Example","","","",lead,crm,"",due];

test("the private growth view loads independently of weekly reports, with no publish action", () => {
  const page = readFileSync(new URL("../app/admin/growth/page.tsx",import.meta.url),"utf8");
  const branch=page.indexOf('if(tab==="groups")');
  assert.ok(branch>0 && branch<page.indexOf("await Promise.all("));
  for (const check of ["getSessionUser()", "view_reports","view_all_leads","canSeeFinance(user.role)"]) {
    assert.ok(page.slice(0,branch).includes(check));
  }
  const ui=readFileSync(new URL("../app/admin/growth/GroupTracker.tsx",import.meta.url),"utf8");
  assert.match(ui,/setInterval\(load,60000\)/);
  assert.match(ui,/visibilitychange/);
  assert.match(ui,/cache:"no-store"/);
  assert.doesNotMatch(ui,/localStorage|sessionStorage|method:|dangerouslySetInnerHTML/);
});

test("dates respect Boise midnight and reject impossible dates", () => {
  assert.equal(boiseDay(readAt),"2026-12-21");
  assert.equal(boiseDay("2026-07-12T06:01:00Z"),"2026-07-12");
  assert.equal(dayKey("2/29/2028"),"2028-02-29");
  assert.equal(dayKey("2026-02-29"),"");
  assert.equal(dayKey("Pending"),"");
});

test("participation holds stay joined but do not hide membership requests or uncovered feeds", () => {
  const view=trackerView({...payload,groups:[groups,
    ["A","Joined","","","Allowed","","","","","","12/21/2026","Participation pending. No posts."],
    ["B","Joined","","","Allowed","","","","","","12/20/2026"],
    ["C","Pending"],["D","Hold","","","Profile only"]]});
  assert.deepEqual([view.joined,view.waiting,view.restricted,view.reviewedToday,view.groups.length],[2,1,1,1,4]);
  assert.equal(view.lastReview,"2026-12-21");
  assert.equal(trackerView(payload).lastReview,undefined);
});

test("owner review, Facebook moderation, due work and CRM exceptions stay distinct", () => {
  const view=trackerView({...payload,activity:[activity,row("Draft"),row("Pending","Possible","12/22/2026"),
    row("Reviewed","Qualified","","https://example.org"),row("Published","None","12/21/2026"),
    row("Reviewed","Qualified","","https://app.hubspot.com/contacts/247066159/record/0-3/1"),row("Reviewed")]});
  assert.deepEqual([view.drafts,view.published,view.possible,view.qualified,view.due,view.follow.length],[1,1,1,2,1,4]);
  assert.equal(view.follow[0].draft,true);
  assert.equal(view.follow.find(r=>r.status==="Pending")?.draft,false);
  assert.ok(view.follow.some(r=>r.lead==="Qualified" && !r.crm));
});

test("external links are restricted to HTTPS Facebook group and P5 HubSpot destinations", () => {
  const thread="https://www.facebook.com/groups/sample/posts/1234/";
  assert.equal(safeLink(thread),thread);
  for (const url of ["javascript:alert(1)","https://facebook.com.evil.test/groups/a/",
    "https://someone@facebook.com/groups/a/","https://facebook.com/login","http://facebook.com/groups/a/"]) {
    assert.equal(safeLink(url),undefined);
  }
  assert.equal(safeLink("https://app.hubspot.com/contacts/123/record/0-3/5","hubspot"),undefined);
});

test("missing, unrecognized or misaligned data never looks like an empty live dashboard", () => {
  for (const input of [null,{}, {...payload,groups:[]},{...payload,groups:[activity]},
    {...payload,activity:[activity,["Test",1]]}, {...payload,readAt:""}]) {
    assert.throws(()=>trackerView(input));
  }
});
