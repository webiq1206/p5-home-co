import assert from "node:assert/strict";
import {test} from "node:test";
import {verifyReserveBalances} from "../app/lib/finance/reporting.ts";

const tax={acct_num:"1030",account_type:"Bank",sub_type:"Savings",current_balance:"0.00"};
const operating={...tax,acct_num:"1040",current_balance:"10.5000"};
const cash={taxReserve:0,operatingReserve:10.50};
test("savings accounts need individual bank balances, including an explicit zero",()=>{
 assert.equal(verifyReserveBalances([tax,operating],cash),true);
 assert.equal(verifyReserveBalances([operating],cash),false);
 assert.equal(verifyReserveBalances([operating,tax,tax],cash),false);
 for(const changed of [{acct_num:"1031"},{current_balance:null},{current_balance:""},{current_balance:"NaN"},
   {account_type:"Credit Card"},{sub_type:"UndepositedFunds"}]){
   assert.equal(verifyReserveBalances([operating,{...tax,...changed}],cash),false);
 }
});
test("combined bank totals cannot obscure swapped or invalid reserve balances",()=>{
 assert.equal(verifyReserveBalances([tax,operating],{taxReserve:10.50,operatingReserve:0}),false);
 for(const current_balance of ["-1.25","10.501","9007199254740992"]){
   assert.equal(verifyReserveBalances([tax,{...operating,current_balance}],{...cash,operatingReserve:Number(current_balance)}),false);
 }
});
