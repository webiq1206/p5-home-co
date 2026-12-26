import type {Decision,WindowName,DrawTarget} from "./advisor.ts";
import {day,maxTimingDays,periodEnd} from "./model.ts";
import {drawReminder} from "../../guided-tasks.ts";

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
 if(/\b(?:next|over|for|within|in) (?:the )?(?:36[ -]months?|(?:3|three)[ -]years?)\b/.test(text))return "36 months";
}
export function localIntent(question:string):Interpretation{
 const q=question.toLowerCase();
 const rules:[Intent,RegExp][]=[
   ["delay",/delay|\blate\b|slip|push back|slow pay|behind schedule/],
   ["vendors",/supplier|vendor|subcontract|pay (our |the )?subs|bills? due/],
   ["hire",/hire|hiring|employee|annual salary|new staff/],
   ["marketing",/market(ing)?|ad budget|\bads?\b|advertis/],
   ["distribute",/distribut|draw from|take out|owner draw/],
   ["reserve",/reserve|cushion|set aside|safety buffer|savings/],
   ["revenue",/revenue|sales|need to sell|break.?even|cover .*overhead|support .*overhead|new work/],
   ["profit",/profit|net margin|reduce|save money|cut cost/],
   ["overhead",/overhead|recurring|rent|lease|subscription|a month|monthly|per month|\/mo\b/],
   ["spend",/spend|afford|equipment|truck|purchase|buy|invest/],
   ["priorities",/exposure|missing|double count|tight|counted twice|pay ourselves|pay us|owner pay|owner compensation|paycheck|payday|payroll|priorit|what (would|should)|manag|risk|plan|cash|focus|outlook|shortage/]
 ];
 const followUp=/^(and\b|instead\b|what if (it|we wait|that)|what about|how about|try\b|make (it|that)|now\b|with\b|\$?\d)/i.test(q.trim());
 return {kind:rules.find(([,rule])=>rule.test(q))?.[0]??"clarify",followUp};
}

// Only vocabulary from a closed list may cross the optional AI boundary.
// Do not transmit free text, numeric fields, IDs or customer/vendor data.
const allow=new Set(("afford budget cash manager owner pay income salary employees hire payroll benefits tax " +
  "hiring job additional ads spending delay late slow client customer invoice sales profit margin cover " +
  "reserves reserve monthly annual annualized month week year paid payment shortfall risk priorities " +
  "costs overhead overheads advertising marketing revenue vendors subcontractor subscription recurring " +
  "new purchase buy equipment truck extra distribution savings plan instead followup").split(" "));
export function intentKeywords(input:string){
  return (input.toLowerCase().replace(/\S+@\S+|https?:\/\/\S+/g," ").match(/\b[a-z]+\b/g)??[])
    .filter(word=>allow.has(word)).join(" ");
}

// No inferred dollar amount from a language model may enter a projection.
export function questionToDecision(text:string,route:Interpretation,asOf:string,previous?:Decision,draws:DrawTarget[]=[],selectedDrawId="",bills:DrawTarget[]=[],selectedBillId=""):AnswerInput{
 let q=text.trim().toLowerCase().replace(/\b(one|two|three|four|five|six) (weeks?|days?)\b/g,
    (_,value,unit)=>["","one","two","three","four","five","six"].indexOf(value)+" "+unit);
 const earlier=q.match(/ and (?:an? |the )?(?:subcontractor|vendor|supplier|bill|sub)\b.*?\b(a|\d{1,4}) (week|day)s? (?:earlier|sooner|early)\??$/);
 if(earlier)q=q.slice(0,earlier.index);
 const lender=/\b(?:i[.\s]*c[.\s]*c[.\s]*u|credit union|idaho central|lenders?|banks?|loans?|draws?|funding)\b/.test(q);
 const prev=route.followUp||localIntent(q).followUp?previous:undefined;
 const explicitIccu=/\b(?:i[.\s]*c[.\s]*c[.\s]*u|idaho central)\b/.test(q);
 const draw=explicitIccu&&(/delay|\blate\b|slip|push back|\+\s*\d/.test(q)||route.kind==="delay");
 let kind=route.kind;
 if(prev&&(kind==="clarify"||(/^(and|what about|how about|with|try|instead|make it|\$?\d)/.test(q)&&!/(employee|hire|salary|vendor|bills?|advert|marketing|overhead|profit|spend|distribut|reserve|revenue|equipment)/.test(q))))kind=prev.kind;
 if(/\b(?:tax deduction|tax liability|tax return|tax advice|depreciation|deductible|tax credit|section 179|irs)\b/.test(q))
   return {clarify:"I can test cash costs and savings. Ask your accountant to verify tax treatment before relying on any deduction."};
 if(draw)kind="delay";
 if(draw&&!draws.length)return {clarify:"Select an upcoming payment with ICCU confirmed as the payer. "+drawReminder};
 if(!draw&&lender&&(kind==="delay"||localIntent(q).kind==="delay"||/\+\s*\d|\b(?:missing|missed|unpaid|overdue|not received|doesn.t arrive|never arrives|hasn.t arrived)\b/.test(q)))
   return {clarify:drawReminder};
 if(kind==="delay"&&/\b(?:vendors?|suppliers?|subcontractors?|subs?|bills?|payroll|wages?)\b/.test(q))
   return {clarify:"Vendor and payroll dates stay in place. Ask when bills are due, or use a what-if plan to test terms agreed with the vendor."};
 if(/(new|another|sign|additional).*(contract|job|project)/.test(q)&&kind!=="hire")return {clarify:"Use Run a what-if and choose Model another job. Enter the client price, direct cost, work dates and collection date. A contract amount alone does not show when you can spend the money."};
 if(kind==="clarify")return {clarify:"Which decision should I check? Try a hire, monthly expense, reserve, or one-time purchase."};
 if(/(?:\bpay\b|\bsend\b|\btransfer\b).*(?:right now|immediately)/.test(q))return {clarify:"I can model a payment or review deadlines. I cannot send payments."};
 const same=kind===prev?.kind?prev:undefined;
 const decision:Decision={...same,kind};
 if(kind==="priorities"){
    const match=q.match(/\b(january|february|march|april|may|june|july|august|september|october|november|december)\b(?: (20\d{2}))?/);
    if(match&&(match[1]!=="may"||/\b(?:does|in|for|during|about) may\b|may 20\d{2}/.test(q))){
      const mo=String("january february march april may june july august september october november december".split(" ").indexOf(match[1])+1).padStart(2,"0");
      const year=match[2]??String(Number(asOf.slice(0,4))+(mo<asOf.slice(5,7)?1:0));
      const key=year+"-"+mo;
      if(key<asOf.slice(0,7)||key>periodEnd(asOf).slice(0,7))return {clarify:"Select a month within the current forecast."};
      decision.month=key;
      q=q.replace(match[0],"");
    }
 }
 if(earlier){
    const candidates=selectedBillId?bills.filter(b=>b.id===selectedBillId):bills;
    if(!draw||candidates.length!==1)return {clarify:"Select one upcoming bill under the ICCU test. Enter both timing changes together."};
    const days=(earlier[1]==="a"?1:Number(earlier[1]))*(earlier[2]==="week"?7:1);
    if(!days||days>maxTimingDays||day(candidates[0].date,-days)<asOf)
       return {clarify:"The earlier bill date must be today or later."};
    decision.earlyBill={...candidates[0],days};
 }else if(draw||/draw only|without the bill/.test(q))delete decision.earlyBill;
 if(/pay ourselves|owner pay|pay us|paycheck|payday/.test(q)){
    if(/\b15th\b/.test(q))decision.payDay=15;
    if(/\b1st\b/.test(q))decision.payDay=1;
 }
 if(draw){
    const candidates=selectedDrawId?draws.filter(d=>d.id===selectedDrawId):draws;
    if(candidates.length!==1)return {clarify:"Select one verified ICCU draw, then repeat the question. No payments have moved."};
    decision.iccu=candidates[0];
 }else if(decision.iccu&&/direct|customer|client/.test(q)){
    delete decision.iccu;delete decision.earlyBill;
 }
 const date=q.match(/\b\d{4}-\d\d-\d\d\b/)?.[0];
 if(date){
   try{if(day(date)!==date||date<asOf||date>periodEnd(asOf))throw Error()}
   catch{return {clarify:"Use a valid start date in the forecast window, in YYYY-MM-DD format."}}
   decision.start=date;
 }else if(/\b(jan(uary)?|feb(ruary)?|march|apr(il)?|may|june?|july?|aug(ust)?|sept?(ember)?|oct(ober)?|nov(ember)?|dec(ember)?|next month|tomorrow)\b/.test(q)&&/start|from|on |begin|tomorrow|next month/.test(q))
   return {clarify:"Please include the exact start date as YYYY-MM-DD so I can place the expense correctly."};
 const timing=q.match(/\b(\d{1,4})[ -]?(day|week|d)s?\b/)??(draw?q.match(/\+\s*(\d{1,4})\b/):null);
 if(kind==="delay"&&(q.match(/\b\d{1,4}[ -]?(?:day|week|d)s?\b/g)?.length??0)>1)
   return {clarify:"Give one delay in days, then choose a comparison period below."};
 if(timing&&same&&/\bwait\b/.test(q)&&["spend","hire","overhead","marketing","distribute"].includes(kind)){
    const offset=Number(timing[1])*(timing[2]==="week"?7:1);
    const date=day(same.start??asOf,offset);
    if(offset<=0||date>periodEnd(asOf))return {clarify:"Choose a start date within the forecast."};
    decision.start=date;
 }
 if(timing&&kind==="reserve"&&/\b(?:pause|wait|skip)\b/.test(q)){
    decision.pauseDays=Number(timing[1])*(timing[2]==="week"?7:1);
    if(!decision.pauseDays||decision.pauseDays>maxTimingDays)return {clarify:"Choose a pause within the forecast."};
    delete decision.days;
 }else if(timing&&["delay","reserve"].includes(kind))decision.days=Number(timing[1])*(timing[2]==="week"?7:1);
 if(decision.days!==undefined&&(decision.days<1||decision.days>maxTimingDays))return {clarify:"Choose between 1 and "+maxTimingDays+" days."};
 const pct=q.match(/\b(\d+(?:\.\d+)?)\s*%/);
 if(pct&&kind==="hire"){
   if(+pct[1]>100)return {clarify:"Check the employer cost percentage. Use 0 to 100%."};
   decision.burden=+pct[1];
 }else if(pct)return {clarify:"Use a dollar amount for this question. For a percentage overrun, open a scenario and select Test overruns and overhead."};
 if(/-\s*\$|\$\s*-|\$\s*[\d,]+\.\d{3}/.test(q))return {clarify:"Enter a positive amount with no more than two decimals."};
 const stripped=q.replace(/\b(?:next|over|for|within|in) (?:the )?(?:365[ -]days?|12[ -]months?|24[ -]months?|36[ -]months?|[23][ -]years?)\b/,"").replace(date??"","").replace(timing?.[0]??"","").replace(pct?.[0]??"","");
 const dollars=[...stripped.matchAll(/(\$\s*|\b)(\d[\d,]*(?:\.\d{1,2})?)\s*(k|m|million|thousand)?\b/g)].filter(v=>v[1]||v[3]||+v[2].replaceAll(",","")>=100);
 if(dollars.length>1)return {clarify:"Please model one dollar amount at a time. For marketing, give the new monthly total."};
 if(dollars.length){
   const [, ,raw,scale]=dollars[0];
   if(raw.includes(",")&&!/^\d{1,3}(,\d{3})+(\.\d{1,2})?$/.test(raw))return {clarify:"Check the commas in the dollar amount."};
   let amount=Math.round(Number(raw.replaceAll(",",""))*(scale==="k"||scale==="thousand"?1000:scale?1e6:1)*100);
   if(kind==="hire"&&/\bmonth|\/mo\b/.test(q))amount*=12;
   if(kind==="hire"&&/week|hour/.test(q))return {clarify:"Please enter annual salary, plus the employer cost percentage if known."};
   if(kind==="marketing"&&/\badditional\b/.test(q))decision.additional=true;
   else if(kind==="marketing"&&/\bby\b|\badd\b|extra/.test(q))return {clarify:"What total monthly marketing budget should I test, including your current spend?"};
   if(["marketing","overhead"].includes(kind)&&/year|annual|week/.test(q))return {clarify:"Please give the monthly amount for that expense."};
   if(!Number.isSafeInteger(amount)||amount<=0||amount>100_000_000_000)return {clarify:"Check the dollar amount, then try again."};
   decision.amount=amount;
 }
 if(kind==="spend"&&/per month|a month|monthly|\/mo\b/.test(q))decision.kind="overhead";
 if(decision.kind==="spend"&&/week|per year|annual/.test(stripped))return {clarify:"Give a one-time cost or a monthly amount to test."};
 if(decision.kind==="spend"&&!decision.amount&&/\b(?:buy|truck|purchase|equipment|vehicle)\b/.test(q))
    return {clarify:"Give the one-time price or monthly payment to test. Include operating costs for a vehicle or equipment."};
 if(kind==="reserve"&&timing&&!dollars.length)delete decision.amount;
 if(kind==="reserve"&&dollars.length&&!timing)delete decision.days;
 if(kind==="delay"){
   if("scope" in decision&&decision.scope!=="all")return {clarify:drawReminder};
   decision.nextOnly=/\b(?:next|first|single|one payment)\b/.test(q)||(!/\b(?:all|every)\b/.test(q)&&same?.nextOnly===true);
   if(decision.iccu&&(decision.amount&&decision.amount!==decision.iccu.amount||/\b(?:all|every)\b/.test(q)))
     return {clarify:"Check the selected ICCU draw. Test one confirmed amount at a time."};
   if(!decision.iccu&&!decision.nextOnly&&!decision.amount&&!/\b(?:all|every)\b/.test(q))
     return {clarify:"Which direct customer payment should move? Specify the next one, all of them or the exact amount."};
 }
 if(kind==="delay"&&!decision.days)return {clarify:"How many days late should I test? Include the receipt amount to narrow the selection."};
 if(["hire","marketing","overhead"].includes(decision.kind)&&!decision.amount)return {clarify:kind==="hire"?"What annual salary should I use? Include employer costs as a percentage if known.":"What monthly dollar amount should I use?"};

 return {decision};
}
