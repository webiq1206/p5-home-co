import test from "node:test";
import assert from "node:assert/strict";
import {reviewGroups,rowKey,jobShortcuts,needsOwner} from "../app/admin/finance/cash-forecast/review-groups.ts";

type Row=Parameters<typeof reviewGroups>[0][number];
const base:Row={kind:"Purchase",id:"1",version:"2",line:"1",date:"2031-01-02",
  title:"Example supply",label:"Supplies",amount:500,job:"",account:"1",jobName:"No job assigned",
  cat:"Materials",allowed:true,flag:"Which job was this for?",item:false,shared:"",shareToken:"a",link:""};
const row=(id:number,change:Partial<Row>={}):Row=>({...base,id:String(id),shareToken:"line"+id,...change});
test("grouped decisions include only distinct unassigned costs at the same merchant and in the same category",()=>{
 const entries=[base,row(2),base,row(3,{job:"7"}),row(4,{cat:"Other"}),row(5,{shared:"note"}),
    row(6,{kind:"Deposit"}),row(7,{flag:""}),row(8,{title:"Other"}),row(9,{shareToken:""}),
    row(10,{amount:0}),row(11,{kind:"Bill"}),row(12,{account:"b"})];
 assert.deepEqual(reviewGroups(entries),[[base,row(2)]]);
 assert.notEqual(rowKey(base),rowKey({...base,version:"3"}));
 assert.notEqual(rowKey(base),rowKey({...base,line:"2"}));
});
test("large groups only offer twelve shown lines at a time",()=>{
 const entries=Array.from({length:15},(_,i)=>row(i));
 const first=reviewGroups(entries)[0];
 assert.equal(first.length,12);
 const outstanding=entries.filter(r=>!first.includes(r));
 assert.deepEqual(reviewGroups(outstanding),[outstanding]);
});

test("Finance takes uncertain or repeated charges, keeping the owner's questions short",()=>{
 const list=[row(2,{answer:"job"}),row(3,{answer:"unsure"}),row(4,{possibleRepeat:true}),row(5,{blocked:true})];
 assert.deepEqual(list.filter(needsOwner),[]);
 assert.deepEqual(reviewGroups(list),[]);
 assert.deepEqual([base,row(6,{answer:"changed"})].filter(needsOwner).length,2);
});
test("job shortcuts distinguish similar names and never choose between two matching jobs",()=>{
 const jobs=["Nelson, Oak Lane","Nielsen, North Road","Stillman Garage","Stillman House"].map((name,i)=>({id:String(i),name,type:"job"}));
 assert.deepEqual(jobShortcuts(jobs).map(j=>[j.title,j.name]),[["Nelson","Nelson, Oak Lane"],["Nielsen","Nielsen, North Road"]]);
});
