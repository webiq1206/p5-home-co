import test from "node:test";
import assert from "node:assert/strict";
import { cabinetFragment, readCabinets } from "../app/lib/estimator/cabinetChoices.ts";
import { finishes } from "../app/lib/estimator/cabinetFinishes.ts";
import { SCHEDULE_URL, PHONE_URL, HUBSPOT_CALENDAR } from "../app/lib/leads/scheduleLink.ts";

test("approved catalog profiles round trip, including hardware and counter", () => {
  assert.equal(Object.keys(finishes).length, 299);
  for (const [slug,[name,three]] of Object.entries(finishes)) {
    for (const style of ["slab","three-piece","modern-shaker","thin-shaker","alpha-shaker","beta-shaker"]) {
      const code = [slug,style,"Nickel","Butcher block"].join("~");
      const result = readCabinets(code);
      if (!three && style === "three-piece") { assert.deepEqual(result, []); continue; }
      assert.ok(result[0].label.includes(name));
      assert.match(result[0].label,/Nickel pulls · Butcher block counter/);
      assert.equal(new URL(result[0].href).searchParams.get("style"),style);
      assert.equal(new URLSearchParams(cabinetFragment(code).slice(1)).get("cabinet"),code);
    }
  }
});
test("drop unknown, invalid and excessive choices including untrusted text", () => {
  const code="matte-beige-arizona~slab~~";
  assert.equal(readCabinets(code+"|"+code).length,1);
  for(const candidate of [null,123,{},Array(4).fill(code).join("|"),"x".repeat(651),code+"price",code+"~email",
    "__proto__~slab~~","matte-beige-arizona~constructor~~","matte-beige-arizona~three-piece~~",
    "matte-beige-arizona~slab~<img>~","matte-beige-arizona~slab~Brass~0"]) {
    assert.deepEqual(readCabinets(candidate),[]);
  }
});
test("appointment destinations keep intent separate on one hosted calendar", () => {
  assert.equal(PHONE_URL,"https://p5homeco.com/schedule/phone");
  assert.equal(SCHEDULE_URL,"https://p5homeco.com/schedule/walkthrough");
  assert.equal(HUBSPOT_CALENDAR,"https://meetings-na2.hubspot.com/client3");
});

test("studio keeps matching and contrasting islands, pull types and interiors on return", () => {
  const prefix = "matte-beige-arizona~slab~Nickel~Quartz~";
  const three = ["match~bar~standard","woodgrain-canyon-oak~cup~drawer","match~knob~coffee"].map(end=>prefix+end);
  const result=readCabinets(three.join("|"));
  assert.equal(result.length,3);
  assert.match(result[1].label,/Canyon Oak island .*Nickel cup pulls.*Drawer organizer/i);
  for (const item of result) assert.equal(new URLSearchParams(new URL(item.href).hash.slice(1)).get("studio"),item.code);
  for (const bad of ["match~bar","match~bar~","constructor~bar~coffee","match~__proto__~drawer","match~knob~private","match~bar~pantry~extra"])
    assert.deepEqual(readCabinets(prefix+bad),[]);
  assert.deepEqual(readCabinets("woodgrain-canyon-oak~three-piece~Nickel~Quartz~matte-beige-arizona~cup~drawer"),[]);
});

test("material-specific colors and cleared preferences survive without quoting placeholders", () => {
  const kitchen = "matte-beige-arizona~slab~Nickel~Quartz~match~bar~drawer";
  const codes=[kitchen+"~Midnight", kitchen+"~Linen~hm", kitchen+"~~dfihmcs"];
  const looks=readCabinets(codes.join("|"));
  assert.deepEqual(looks.map(x=>x.code), codes);
  assert.match(looks[0].label,/Midnight Quartz counter/);
  assert.doesNotMatch(looks[1].label,/Nickel|pulls/);
  assert.equal(looks[2].label,"Remaining details undecided");
  for (const item of looks) assert.equal(new URLSearchParams(new URL(item.href).hash.slice(1)).get("studio"),item.code);
  for(const bad of ["~","~Linen~","~Walnut","~Pearl~c","~~dd","~~name","~Linen~df~other","~__proto__"])
    assert.deepEqual(readCabinets(kitchen+bad),[]);
});

test("mixed hardware and every nonempty storage subset stay together in one design", () => {
  const ids=["standard","coffee","drawer","pantry"];
  const names=["Standard shelving","Coffee station","Drawer organizer","Pull-out pantry"];
  const prefix="matte-snow-white~modern-shaker~Black~Quartz~woodgrain-canyon-oak~";
  for (const fitting of ["bar","knob","cup","bar.cup","bar.knob","knob.bar","bar.none","knob.none","none.bar","none.knob","none.cup"]) {
    for(let mask=1;mask<16;mask++) {
      const set=ids.filter((_,i)=>mask&(1<<i)).join(".");
      const code=prefix+fitting+"~"+set+"~Pearl";
      const result=readCabinets(code);
      assert.equal(result.length,1);
      names.forEach((name,i)=>assert.equal(result[0].label.includes(name),!!(mask&(1<<i))));
      assert.equal(new URLSearchParams(cabinetFragment(code).slice(1)).get("cabinet"),code);
      assert.equal(new URLSearchParams(new URL(result[0].href).hash.slice(1)).get("studio"),code);
      if(fitting==="knob.bar")assert.match(result[0].label,/knobs on doors and bar pulls on drawers/);
    }
  }
  const studio=prefix+"knob.bar~standard.coffee.drawer.pantry";
  assert.equal(readCabinets([studio,studio+"~Mist",studio+"~Graphite"].join("|")).length,3);
  assert.doesNotMatch(readCabinets(studio+"~~hs")[0].label,/pulls|knobs|station|organizer|pantry|shelving/i);
  for(const value of ["bar~coffee.coffee","bar~drawer.coffee","bar~standard.","bar~.drawer","bar~coffee.__proto__","none.none~coffee","cup.bar~pantry","bar~drawer.other","bar~coffee..drawer"]) {
    assert.deepEqual(readCabinets(prefix+value),[]);
  }
});

test("a finish by itself does not imply a hardware type", () => {
  const [item]=readCabinets("matte-snow-white~modern-shaker~Brass~Quartz~match~bar~coffee.drawer~~h");
  assert.match(item.label,/Brass finish/);
  assert.doesNotMatch(item.label,/pulls|knobs/);
});
