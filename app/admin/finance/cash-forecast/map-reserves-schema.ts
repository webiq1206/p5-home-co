import {z} from "zod";

const amount=z.number().int().nonnegative().max(100_000_000_000);
const cap=z.strictObject({
  date:z.iso.date(), end:z.iso.date(), tax:amount.optional(), operating:amount.optional()
}).refine(c=>c.end>=c.date && (c.tax!==undefined||c.operating!==undefined));

export const reservePlanSchema=z.strictObject({
  minimum:amount.optional(), lookAhead:z.number().int().min(1).max(365),
  priority:z.enum(["Tax","Operating"]), caps:z.array(cap).max(300)
});
