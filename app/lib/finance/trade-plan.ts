import {roundMoney} from "./engines.ts";

export type PlanningLine={code:string; title:string; sale:number|null; cost:number|null; note:string};
export type TradePlan={version:number; purpose:string; lines:PlanningLine[]};

// Draft only. A blank is unknown, including when every other row is priced.
// No planning row can create a bill, commitment, payment or budget assignment.
function dollars(raw:string,credit:boolean) {
  const s=raw.trim();
  if(!s)return null;
  if(!/^-?\d{1,10}(?:\.\d{1,2})?$/.test(s) || (!credit&&Number(s)<0))
    throw new Error("Use a numeric dollar amount with up to two decimal places or leave it blank.");
  return Number(s);
}
export function parseTradePlan(source:string,purpose:string,version:number):TradePlan {
  const rows=source.split(/\r?\n/).map(r=>r.trim()).filter(Boolean);
  if(source.length>40000 || !rows.length || rows.length>160 || !purpose.trim() ||
     purpose.length>500 || !Number.isSafeInteger(version) || version<=0)throw new Error("Check the worksheet and its purpose.");
  const lines=rows.map((row,i)=>{
    const items=row.split("|").map(c=>c.trim());
    const [code,title,sale,cost,note=""]=items;
    if(items.length<4 || items.length>5 || !/^[a-z0-9.-]{1,16}$/i.test(code) ||
       !title || title.length>180 || note.length>500)throw new Error("Check worksheet row "+(i+1)+".");
    return {code,title,sale:dollars(sale,true),cost:dollars(cost,false),note};
  });
  return {version,purpose:purpose.trim(),lines};
}
export function tradeText(plan:TradePlan) {
  return plan.lines.map(l=>[l.code,l.title,l.sale??"",l.cost??"",l.note].join(" | ")).join("\n");
}
export function readTradePlan(raw:string|null|undefined):TradePlan|null {
  if(!raw)return null;
  try{
    const p:TradePlan=JSON.parse(raw);
    return parseTradePlan(tradeText(p),p.purpose,p.version);
  }catch{return null;}
}
export function tradeReview(p:TradePlan) {
  const missing=p.lines.filter(l=>l.cost===null).length;
  const known=roundMoney(p.lines.reduce((s,l)=>s+(l.cost??0),0));
  return {missing,known,total:missing?null:known};
}
