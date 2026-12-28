import { z } from "zod";

const date=z.iso.date().refine(v=>v>="2000-01-01"&&v<="2100-12-31");
const id=z.string().min(1).max(250);
const cents=z.number().int().nonnegative().max(100_000_000_000);
const range={from:date,to:date.optional()};
const ordered=(v:{from:string;to?:string})=>!v.to||v.to>=v.from;

const allocation=z.strictObject({
  job:z.number().int().positive(), phase:z.enum(["base","garage","house","change","planning"]),
  price:cents.positive(),margin:z.number().min(-1000).max(100),labor:cents,
  sourceBudget:z.strictObject({budget:cents,live:z.boolean(),outside:cents.nullable(),labor:cents}).optional(),
  fixed:cents.optional(),start:date.optional(),finish:date.optional(),
  hours:z.number().nonnegative().max(100000).optional(),rate:cents.optional()
}).refine(a=>
  ((a.start===undefined&&a.finish===undefined)||!!a.start&&!!a.finish&&a.finish>=a.start)&&
  ((a.hours===undefined&&a.rate===undefined)||a.hours!==undefined&&a.rate!==undefined&&Math.round(a.hours*a.rate)===a.labor)&&
  (a.fixed!==undefined||a.price-Math.round(a.price*a.margin/100)-a.labor>=0)
);
const paySplit=z.strictObject({...range,first:cents,second:cents,firstAnnual:cents.optional(),secondAnnual:cents.optional()})
  .refine(v=>ordered(v)&&v.first+v.second<=100_000_000_000&&(v.firstAnnual===undefined)===(v.secondAnnual===undefined));
const expense=z.strictObject({...range,id,amount:cents}).refine(ordered);
const draw=z.strictObject({id,ready:date,submitted:date,reason:z.string().trim().min(1).max(180)})
  .refine(v=>v.ready<=v.submitted);

export const planningSchema={
  allocations:z.array(allocation).max(250).refine(rows=>new Set(rows.map(r=>r.job+":"+r.phase)).size===rows.length).optional(),
  paySplits:z.array(paySplit).max(500).optional(),
  expenses:z.array(expense).max(1000).optional(),
  drawDates:z.array(draw).max(500).refine(rows=>new Set(rows.map(r=>r.id)).size===rows.length).optional()
};
export type Allocation=z.infer<typeof allocation>;
export type PaySplit=z.infer<typeof paySplit>;
export type ExpenseChange=z.infer<typeof expense>;
export type DrawDates=z.infer<typeof draw>;
export type Planning={allocations?:Allocation[];paySplits?:PaySplit[];expenses?:ExpenseChange[];drawDates?:DrawDates[]};
