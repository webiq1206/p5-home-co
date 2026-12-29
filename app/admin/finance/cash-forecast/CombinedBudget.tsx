import {money,type Job} from "./model.ts";
import "./combined-budget.css";

export function CombinedBudget({job,selected}:{job?:Job;selected:string[]}){
 const plan=job?.constructionPlan;
 if(!plan)return null;
 const {number,price,cost,labor,scheduled,credit,source,quotePrice}=plan;
 const received=plan.received;
 const remaining=scheduled-credit;
 const unused=received!==undefined&&quotePrice!==undefined?quotePrice-received-remaining:0;
 const garage=selected.includes("garage"),house=selected.includes("house");
 const part=garage!==house?job?.phasePlans?.find(p=>p.phase===(garage?"garage":"house")):undefined;
 const shownPrice=part?.revenue??price;
 const shownCost=part?part.direct+part.office:cost;
 const shownLabor=part?.office??labor;
 const profit=shownPrice-shownCost;
 const margin=shownPrice>0?(profit/shownPrice).toLocaleString("en-US",{style:"percent",maximumFractionDigits:2}):null;
 const scope=part?(garage?"Garage only":"House only"):"Garage and house";
 return <section className="combined-budget" aria-label="Garage and house estimate">
  <b>{scope} · {garage||house?"In forecast":"Off"}</b>
  <small>Pending estimate #{number} · {garage||house?"Estimates before edits.":"Reference amounts only."} {received!==undefined?"We assume the price covers planning and both builds.":"Check whether the quote includes preconstruction."}</small>
  {received!==undefined&&quotePrice!==undefined&&<>
    <b>Full project estimate</b>
    <dl>
      <div><dt>{plan.sheetCosts!==undefined?"Sheet price":"QuickBooks price"}</dt><dd>{money(quotePrice)}</dd></div>
      <div><dt>Advance already paid</dt><dd>{money(received)}</dd></div>
      <div><dt>Future deposits for both builds</dt><dd>{money(remaining)}</dd></div>
    </dl>
    {unused>0&&<small className="combined-gap">{money(unused)} has no payment date and stays out of the forecast.</small>}
    <small>{money(credit)} of the advance reduces the build payments. This credit is already reflected in future deposits.</small>
    <b>{scope} · Estimated costs and profit</b>
  </>}
  <dl>
   <div><dt>Build price before credit</dt><dd>{money(shownPrice)}</dd></div>
   <div><dt>Outside costs</dt><dd>{money(shownCost-shownLabor)}</dd></div>
   <div><dt>P5 labor</dt><dd>{money(shownLabor)}</dd></div>
   <div><dt>Total cost</dt><dd>{money(shownCost)}</dd></div>
   <div><dt>Gross profit{margin&&" · "+margin}</dt><dd>{money(profit)}</dd></div>
  </dl>
  {price>scheduled&&<small className="combined-gap">Across both phases, {money(price-scheduled)} has no payment date and stays out of projected deposits.</small>}
  <details className="combined-breakdown">
   <summary>Both phases and advance credit</summary>
   <div>
    <small>{plan.sheetCosts?"Each phase uses its own budget, client price and labor from the project sheet.":source==="guide"?"QuickBooks has a price only. Costs and labor come from the saved phase plan. Confirm the scope and costs before relying on the margin.":"QuickBooks supplies the combined cost estimate."}</small>
    <small>The {money(cost)} budget includes {money(cost-labor)} for outside costs and {money(labor)} for P5 labor. The labor allowance is provisional.</small>
    {!plan.sheetCosts&&source==="qbo"&&<small>Each phase uses its share of the original price and outside costs. The garage gets 25% of the labor allowance and the house gets 75%.</small>}
    <small>Both builds total {money(scheduled)} before credit. After applying {money(credit)} from the advance, scheduled deposits total {money(remaining)}.</small>
   </div>
  </details>
 </section>;
}
