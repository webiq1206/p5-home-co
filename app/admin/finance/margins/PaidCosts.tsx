import type { ProjectView } from "../../../lib/finance/dashboard.ts";
import {query} from "../../../lib/db.ts";
import {boiseDate,dollars,type Window} from "./model.ts";
import {paidLedger,type Evidence} from "./paid-ledger.ts";
import "./paid.css";

type Job=ReturnType<typeof paidLedger>[number];

function PaymentRows({lines,review=false}:{lines:Job["paid"];review?:boolean}){
  return <table><thead><tr>
    <th scope="col">{review?"Posted":"Paid"}</th><th scope="col">Source</th>
    <th scope="col">Scope / service</th><th scope="col">{review?"Check":"Method"}</th>
    <th scope="col">{review?"Excluded":"Amount"}</th>
  </tr></thead><tbody>
    {lines.map(({cost:c,date,method,amount,issue},i)=><tr key={c.key+":"+i}>
      <th scope="row">{date||c.date||"Undated"}</th>
      <td data-title="Source">{c.vendor||"Vendor unspecified"}<small>{c.txnType} #{c.docNumber||c.qboId} · line {c.lineNo}</small></td>
      <td data-title="Scope">{c.itemName||c.accountName||"No product assigned"}
        {c.description&&<small>{c.description}</small>}
        {!review&&!c.itemName&&<small>Check product or service assignment.</small>}
      </td>
      <td data-title={review?"Check":"Method"}>{issue||method}</td>
      <td data-title={review?"Excluded":"Amount"}>{dollars(amount)}</td>
    </tr>)}
  </tbody></table>
}

export async function PaidCosts({projects,selected,range}:{projects:ProjectView[];selected:number[];range:Window}){
  let jobs:Job[];
  const today=boiseDate(new Date());
  try{
    const ids=[...new Set(projects.flatMap(p=>p.costs.filter(c=>["Purchase","Bill"].includes(c.txnType)).map(c=>c.qboId)))];
    const [docs,links,accounts]=await Promise.all([
      query<Evidence>(`SELECT txn_type,qbo_id,txn_date::text,vendor_qbo_id,total,balance,raw FROM qbo_txn
        WHERE (txn_type IN ('Purchase','Bill') AND qbo_id=ANY($1::text[]))
          OR (txn_type='BillPayment' AND EXISTS (
            SELECT 1 FROM jsonb_array_elements(CASE WHEN jsonb_typeof(raw->'Line')='array' THEN raw->'Line' ELSE '[]'::jsonb END) l,
              LATERAL jsonb_array_elements(CASE WHEN jsonb_typeof(l->'LinkedTxn')='array' THEN l->'LinkedTxn' ELSE '[]'::jsonb END) link
            WHERE link->>'TxnType'='Bill' AND link->>'TxnId'=ANY($1::text[])))`,[ids]),
      query<{id:string}>(`SELECT p.id::text FROM p5_project p JOIN qbo_customer c ON c.qbo_id=p.qbo_customer_id
        WHERE (c.is_project OR c.parent_qbo_id IS NOT NULL)
        AND NOT EXISTS(SELECT 1 FROM qbo_customer child WHERE child.parent_qbo_id=c.qbo_id)
        AND NOT EXISTS(SELECT 1 FROM p5_project other WHERE other.qbo_customer_id=c.qbo_id AND other.id<>p.id)`),
      query<{qbo_id:string;account_type:string}>("SELECT qbo_id,account_type FROM qbo_account")
    ]);
    jobs=paidLedger(projects,docs,new Map(accounts.map(a=>[a.qbo_id,a.account_type])),today,new Set(links.map(l=>Number(l.id))));
  }catch{
    return <p className="pm-note" role="status">Paid cost records unavailable. Refresh QuickBooks before reviewing payments.</p>
  }
  const picked=new Set(selected);
  const through=range.end&&range.end<today?range.end:today;
  const covers=(s:string)=>s>=range.start&&s<=through;
  const byId=new Map(projects.map(p=>[p.head.id,p]));
  jobs=jobs.filter(j=>picked.has(j.id)).map(j=>{
    const paid=j.paid.filter(l=>covers(l.date));
    const review=j.review.filter(l=>!l.cost.date||covers(l.cost.date));
    return {...j,paid,review,sum:paid.reduce((total,l)=>total+l.amount,0)};
  });
  const reviewCount=jobs.reduce((n,j)=>n+j.review.length,0);
  const total=jobs.reduce((n,j)=>n+j.sum,0),count=jobs.reduce((n,j)=>n+j.paid.length,0);
  const excluded=jobs.reduce((n,j)=>n+j.review.reduce((s,l)=>s+l.amount,0),0);
  return <details className="pm-paid">
    <summary>Paid costs &amp; estimate checks · {jobs.length} projects · {range.start?range.start+" to "+range.end:"through "+today}{reviewCount?" · Review "+reviewCount:""}</summary>
    <p className="pm-paid-summary"><strong>{count&&Number.isSafeInteger(total)?dollars(total):"N/A"}</strong> · {count} recorded lines across {jobs.length} projects</p>
    {(reviewCount>0||jobs.some(j=>j.issue))&&<p className="pm-note">Partial subtotal · {reviewCount} excluded lines ({dollars(excluded)} net). Check owner payments, journals and other exceptions before comparing to total costs.</p>}
    <p>Gross subtotal of linked bill payments and direct purchases, including card charges. Payment dates reflect QuickBooks records. Bank clearance is unverified. Credits and unresolved amounts are listed separately. The date filter uses the final payment date for fully settled bills, purchase date for direct purchases and posting date for exclusions. Estimates below cover the whole job.</p>
    <table><thead><tr><th scope="col">Job</th><th scope="col">Matched payments</th><th scope="col">Review separately</th><th scope="col">Priced lines with estimate cost</th></tr></thead>
      <tbody>{jobs.map(job=>{
        const docs=byId.get(job.id)?.books?.estimates??[];
        return <tr key={job.id}>
          <th scope="row">{job.name}</th>
          <td data-title="Matched payments">{job.issue?"N/A":dollars(job.sum)}</td>
          <td data-title="Review separately">{job.issue?"N/A":dollars(job.review.reduce((s,l)=>s+l.amount,0))}</td>
          <td data-title="Estimate cost coverage">{job.issue?"Check link":docs.length?docs.map(d=>"#"+d.doc+" · "+d.covered+" of "+d.count).join(", "):"No accepted estimate"}</td>
        </tr>
      })}</tbody>
    </table>
    <p>Coverage counts priced lines with a cost in the sales feed. Compare the QuickBooks export for budget lines supplied separately. A job without an independent budget has no meaningful cost variance.</p>
    {jobs.map(job=><details key={job.id} className="pm-paid-job">
      <summary>{job.name} · {job.paid.length?dollars(job.sum):"No confirmed lines"}{job.review.length?" · Review "+job.review.length:""}</summary>
      {job.issue&&<p role="status">{job.issue}</p>}
      <EstimateCheck project={byId.get(job.id)!}/>
      {job.paid.length>0&&<PaymentRows lines={job.paid}/>}
      {job.review.length>0&&<details className="pm-paid-review"><summary>Excluded lines ({job.review.length})</summary>
        <PaymentRows lines={job.review} review/>
      </details>}
      <a href={"/admin/finance/projects/"+job.id+"?tab=costs"}>Open project costs</a>
    </details>)}
  </details>
}

function EstimateCheck({project}:{project:ProjectView}){
  const books=project.books;
  if(!books?.connected)return <p>QuickBooks estimate detail unavailable.</p>;
  const unassigned=project.costs.filter(c=>!c.itemId&&c.txnType!=="TimeActivity"&&c.txnType!=="PurchaseOrder");
  return <div>
    {!books.estimates.length&&<p>No accepted QuickBooks estimate found. {books.quotes.length>0?"Review pending quotes separately.":""}</p>}
    {books.estimates.map(e=>{
      const lines=books.lines.filter(l=>l.key.startsWith("Estimate:")&&l.docId===e.id);
      return <details key={e.id}>
        <summary>Estimate #{e.doc} · {e.covered} of {e.count} priced lines show cost in the QuickBooks estimate feed{e.conflict?" · Check totals":""}</summary>
        <p>Some costs only appear in the project budget or the Estimates vs. actuals export. Missing feed values are unknown. Do not replace an original estimate with payments.</p>
        <table><thead><tr><th>Service</th><th>Scope</th><th>Sales amount</th><th>Estimate cost</th></tr></thead>
          <tbody>{lines.map(l=><tr key={l.key}>
            <th scope="row">{l.itemName||"Unspecified"}</th><td data-title="Scope">{l.label}</td>
            <td data-title="Sales amount">{dollars(l.price)}</td>
            <td data-title="Estimate cost">{l.costCheck?"Check line":dollars(l.estimateCost)}</td>
          </tr>)}</tbody>
        </table>
      </details>
    })}
    {unassigned.length>0&&<p className="pm-note">{unassigned.length} posted lines have no product or service code across this job. Review the “Not specified” row in QuickBooks.</p>}
  </div>;
}
