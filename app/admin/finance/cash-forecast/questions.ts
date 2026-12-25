import type {Decision,WindowName} from "./advisor.ts";
import {day} from "./model.ts";

export const intents=["priorities","hire","delay","marketing","overhead","spend","distribute","reserve","vendors","revenue","profit","clarify"] as const;
export type Intent=typeof intents[number];
export type Interpretation={kind:Intent;followUp:boolean};
export type AnswerInput={decision:Decision}|{clarify:string};
// Language-model output may classify intent, but cannot choose amounts,
// banks, horizons, project identities or payment dates.
export function questionWindow(q:string):WindowName|undefined{
 const text=q.toLowerCase();
 if(/\b(?:next|over|for|within|in) (?:the )?30[ -]days?\b/.test(text))return "30 days";
 if(/\b(?:next|over|for|within|in) (?:the )?(?:90[ -]days?|quarter)\b/.test(text))return "90 days";
 if(/\b(?:next|over|for|within|in) (?:the )?(?:365[ -]days?|year|12[ -]months?)\b/.test(text))return "365 days";
 if(/\b(?:next|over|for|within|in) (?:the )?(?:24[ -]months?|2[ -]years?)\b/.test(text))return "24 months";
}
export function localIntent(question:string):Interpretation{
 const q=question.toLowerCase();
 const rules:[Intent,RegExp][]=[
   ["delay",/\biccu\s*\+|delay|\blate\b|slip|push back|slow pay|behind schedule/],
   ["vendors",/supplier|vendor|subcontract|pay (our |the )?subs|bills? due/],
   ["hire",/hire|hiring|employee|annual salary|new staff/],
   ["marketing",/market(ing)?|ad budget|\bads?\b|advertis/],
   ["distribute",/distribut|draw from|take out|owner draw/],
   ["reserve",/reserve|cushion|set aside|safety buffer/],
   ["revenue",/revenue|sales|need to sell|break.?even|cover .*overhead|support .*overhead|new work/],
   ["profit",/profit|net margin|reduce|save money|cut cost/],
   ["overhead",/overhead|recurring|rent|lease|subscription|a month|monthly|per month|\/mo\b/],
   ["spend",/spend|afford|equipment|truck|purchase|buy|invest/],
   ["priorities",/pay ourselves|pay us|owner pay|owner compensation|paycheck|payday|payroll|priorit|what (would|should)|manag|risk|plan|cash|focus|outlook|shortage/]
 ];
 const followUp=/^(and\b|instead\b|what if (it|we wait|that)|what about|how about|try\b|make (it|that)|now\b|with\b|\$?\d)/i.test(q.trim());
 return {kind:rules.find(([,rule])=>rule.test(q))?.[0]??"clarify",followUp};
}

// No inferred dollar amount from a language model may enter a projection.
export function questionToDecision(text:string,route:Interpretation,asOf:string,previous?:Decision):AnswerInput{
 const q=text.trim().toLowerCase();
 const bank=/\b(?:iccu|idaho central credit union)\b/.test(q);
 const lender=/\b(?:lenders?|bank draws?|loan draws?|bank payments?)\b/.test(q);
 const prev=route.followUp?previous:undefined;
 let kind=route.kind;
 if(prev&&(kind==="clarify"||(/^(and|what about|how about|with|try|instead|make it|\$?\d)/.test(q)&&!/(employee|hire|salary|vendor|bills?|advert|marketing|overhead|profit|spend|distribut|reserve|revenue|equipment)/.test(q))))kind=prev.kind;
 if(/\b(?:tax deduction|tax liability|tax return|tax advice|depreciation|deductible|tax credit|section 179|irs)\b/.test(q))
   return {clarify:"I can test cash costs and savings. Ask your accountant to verify tax treatment before relying on any deduction."};
 if(/\b(?:delay|late|slip|push back)\b/.test(q)&&/\b(?:vendor|supplier|subcontractor|subs?|bills?|payroll|wages?)\b/.test(q)&&!bank&&!lender)
   return {clarify:"Vendor and payroll dates stay in place. Ask when bills are due, or use a what-if plan to test terms agreed with the vendor."};
 if((bank||lender)&&localIntent(q).kind==="delay")kind="delay";
 if(/(new|another|sign|additional).*(contract|job|project)/.test(q)&&kind!=="hire")return {clarify:"Use Run a what-if and choose Model another job. Enter the client price, direct cost, work dates and collection date. A contract amount alone does not show when you can spend the money."};
 if(kind==="clarify")return {clarify:"Which decision should I check? Try a hire, payment delay, monthly expense, reserve, or one-time purchase."};
 if(/(?:\bpay\b|\bsend\b|\btransfer\b).*(?:right now|immediately)/.test(q))return {clarify:"I can model a payment or review deadlines. I cannot send payments."};
 const same=kind===prev?.kind?prev:undefined;
 const decision:Decision={...same,kind};
 const date=q.match(/\b\d{4}-\d\d-\d\d\b/)?.[0];
 if(date){
   try{if(day(date)!==date||date<asOf||date>day(asOf,729))throw Error()}
   catch{return {clarify:"Use a valid start date in the forecast window, in YYYY-MM-DD format."}}
   decision.start=date;
 }else if(/\b(jan(uary)?|feb(ruary)?|march|apr(il)?|may|june?|july?|aug(ust)?|sept?(ember)?|oct(ober)?|nov(ember)?|dec(ember)?|next month|tomorrow)\b/.test(q)&&/start|from|on |begin|tomorrow|next month/.test(q))
   return {clarify:"Please include the exact start date as YYYY-MM-DD so I can place the expense correctly."};
 const timing=q.match(/\b(\d{1,3})[ -]?(day|week|d)s?\b/)??(bank?q.match(/\+\s*(\d{1,3})\b/):null);
 if(kind==="delay"&&(q.match(/\b\d{1,3}[ -]?(?:day|week|d)s?\b/g)?.length??0)>1)
   return {clarify:"Give one delay in days, then choose a comparison period below."};
 if(timing&&["delay","reserve"].includes(kind))decision.days=Number(timing[1])*(timing[2]==="week"?7:1);
 if(decision.days!==undefined&&(decision.days<1||decision.days>730))return {clarify:"Choose between 1 and 730 days."};
 const pct=q.match(/\b(\d+(?:\.\d+)?)\s*%/);
 if(pct&&kind==="hire"){
   if(+pct[1]>100)return {clarify:"Check the employer cost percentage. Use 0 to 100%."};
   decision.burden=+pct[1];
 }else if(pct)return {clarify:"Use a dollar amount for this question. For a percentage overrun, open a scenario and select Test overruns and overhead."};
 if(/-\s*\$|\$\s*-|\$\s*[\d,]+\.\d{3}/.test(q))return {clarify:"Enter a positive amount with no more than two decimals."};
 const stripped=q.replace(/\b(?:next|over|for|within|in) (?:the )?(?:365[ -]days?|12[ -]months?|24[ -]months?|2[ -]years?)\b/,"").replace(date??"","").replace(timing?.[0]??"","").replace(pct?.[0]??"","");
 const dollars=[...stripped.matchAll(/(\$\s*|\b)(\d[\d,]*(?:\.\d{1,2})?)\s*(k|m|million|thousand)?\b/g)].filter(v=>v[1]||v[3]||+v[2].replaceAll(",","")>=100);
 if(dollars.length>1)return {clarify:"Please model one dollar amount at a time. For marketing, give the new monthly total."};
 if(dollars.length){
   const [, ,raw,scale]=dollars[0];
   if(raw.includes(",")&&!/^\d{1,3}(,\d{3})+(\.\d{1,2})?$/.test(raw))return {clarify:"Check the commas in the dollar amount."};
   let amount=Math.round(Number(raw.replaceAll(",",""))*(scale==="k"||scale==="thousand"?1000:scale?1e6:1)*100);
   if(kind==="hire"&&/\bmonth|\/mo\b/.test(q))amount*=12;
   if(kind==="hire"&&/week|hour/.test(q))return {clarify:"Please enter annual salary, plus the employer cost percentage if known."};
   if(kind==="marketing"&&/\bby\b|\badd\b|extra/.test(q))return {clarify:"What total monthly marketing budget should I test, including your current spend?"};
   if(["marketing","overhead"].includes(kind)&&/year|annual|week/.test(q))return {clarify:"Please give the monthly amount for that expense."};
   if(!Number.isSafeInteger(amount)||amount<=0||amount>100_000_000_000)return {clarify:"Check the dollar amount, then try again."};
   decision.amount=amount;
 }
 if(kind==="spend"&&/per month|a month|monthly|\/mo\b/.test(q))decision.kind="overhead";
 if(decision.kind==="spend"&&/week|per year|annual/.test(q))return {clarify:"Give a one-time cost or a monthly amount to test."};
 if(decision.kind==="spend"&&!decision.amount&&/\b(?:buy|truck|purchase|equipment|vehicle)\b/.test(q))
    return {clarify:"Give the one-time price or monthly payment to test. Include operating costs for a vehicle or equipment."};
 if(kind==="reserve"&&timing&&!dollars.length)delete decision.amount;
 if(kind==="reserve"&&dollars.length&&!timing)delete decision.days;
 if(kind==="delay"){
   if(bank)decision.scope="iccu";
   else if(lender)decision.scope="lender";
   else if(/\b(?:all|every) (?:client|customer|payments?|deposits?|receipts?)\b/.test(q))delete decision.scope;
   decision.nextOnly=/\b(?:next|first|single|one payment)\b/.test(q)||(!/\b(?:all|every)\b/.test(q)&&same?.nextOnly===true);
   if(!decision.scope&&!decision.nextOnly&&!decision.amount&&!/\b(?:all|every)\b/.test(q))
     return {clarify:"Which payment should move? Say the next client payment, all customer payments, ICCU draws or the exact amount."};
 }
 if(kind==="delay"&&!decision.days)return {clarify:"How many days late should I test? Include the receipt amount to narrow the selection."};
 if(["hire","marketing","overhead"].includes(decision.kind)&&!decision.amount)return {clarify:kind==="hire"?"What annual salary should I use? Include employer costs as a percentage if known.":"What monthly dollar amount should I use?"};

 return {decision};
}
