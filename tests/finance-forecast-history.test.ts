import test from "node:test";
import assert from "node:assert/strict";
import {compareHistory,historySample} from "../app/lib/finance/forecast-history.ts";

const source={today:"2028-02-25",sync:"2028-02-25T17:00:00Z",fresh:true,connected:true,bank:101,accounts:[{balance:51},{balance:50}]};
const days=[{date:"2028-02-25",opening:101},{date:"2028-03-03",opening:0},{date:"2028-03-24",opening:-125},{date:"2028-05-26",opening:998}];
test("capture exact opening dates across leap day and daylight saving time",()=>{
    const sample=historySample(source,days)!;
    assert.deepEqual(sample.points,[
        {days:7,date:"2028-03-03",expected:0},
        {days:28,date:"2028-03-24",expected:-125},
        {days:91,date:"2028-05-26",expected:998}
    ]);
    assert.equal(sample.opening,101);
    assert.deepEqual(historySample(source,days.slice(0,2))?.points,sample.points.slice(0,1));
});
test("stale, incomplete and prior-day balances do not become observations",()=>{
    for(const patch of [{fresh:false},{connected:false},{accounts:[]},{accounts:[{balance:99}]},{bank:103},{sync:"2028-02-25T01:00:00Z"},{sync:"bad"}])
        assert.equal(historySample({...source,...patch},days),undefined);
    assert.equal(historySample(source,days.slice(1)),undefined);
    assert.equal(historySample(source,[{...days[0],opening:0}]),undefined);
});
test("first valid daily checks win, no interpolation or replacement of a real zero",()=>{
    const sample=historySample(source,days)!;
    const rows=compareHistory([sample,{...sample,points:sample.points.map(p=>({...p,expected:999999}))},
        {asOf:"2028-03-03",opening:0,points:[]},
        {asOf:"2028-03-03",opening:18999,points:[]},
        {asOf:"2028-03-25",opening:999,points:[]},
        {asOf:"2028-05-26",opening:-99,points:[]}]);
    assert.deepEqual(rows.map(r=>[r.days,r.expected,r.observed]),[[7,0,0],[28,-125,null],[91,998,-99]]);
});
test("ignore unsupported, duplicate and malformed history points",()=>{
    const sample=historySample(source,days)!;
    const [a,b,c]=sample.points;
    assert.deepEqual(compareHistory([{...sample,points:[a,a,{...b,days:27},{...c,date:b.date}]}]),[]);
    assert.deepEqual(compareHistory([]),[]);
});
