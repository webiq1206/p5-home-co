"use client";
/**
 * Company costs, as one phone screen: the rate in force, the three answers
 * that let a scope read "ready" (interest, company taxes, where the figures
 * come from), then the overhead budget behind a tap. The fields and what they
 * save are unchanged; only the order and the words are.
 */
type Props={configuration:string;onChange:(value:string)=>void;onSave:()=>void;busy:boolean;rate:number;warnings:{message:string}[]};
export function P5OverheadReview({configuration,onChange,onSave,busy,rate,warnings}:Props){
  let parsed:any;try{parsed=JSON.parse(configuration);}catch{return <p className="app-banner app-banner-bad" role="alert">The saved settings cannot be read. Open More, then Advanced settings, and correct them.</p>;}
  const finance=parsed.finance??{};
  const update=(key:string,value:unknown)=>onChange(JSON.stringify({...parsed,finance:{...finance,[key]:value}},null,2));
  const percent=(value:unknown)=>value==null?"":Number((Number(value)*100).toFixed(4));
  const confirmed=finance.interestRate!=null&&finance.companyTaxRate!=null&&Boolean(String(finance.netCostSource??"").trim());
  return <section aria-label="Company costs" className="app-stack">
    <div className="app-card">
      <div className="app-row"><h2>Overhead on every job</h2><span className={`app-badge ${confirmed?"app-badge-good":"app-badge-wait"}`}>{confirmed?"Confirmed":"Needs confirming"}</span></div>
      <p className="app-hero">{(rate*100).toFixed(2)}%</p>
      <p className="app-muted">of each contract covers owner pay, advertising, insurance, software and the rest of the office. It is already inside every price. Owner pay is counted once: our project management, administration and accounting hours carry it as a cost on each job, so the overhead taken off that job afterwards leaves it out.</p>
    </div>
    <fieldset disabled={busy} className="app-fieldset app-stack" data-clarity-mask="true">
      <div className="app-card">
        <h2>Confirm for every job</h2>
        {!confirmed&&<p className="app-muted">Answer these three and save. Until then no scope reads ready.</p>}
        <label className="app-label">Interest, as a percent of sales
          <input className="app-input" type="number" inputMode="decimal" min="0" step="0.01" placeholder="0" value={percent(finance.interestRate)} onChange={e=>update("interestRate",e.target.value===""?null:Number(e.target.value)/100)}/></label>
        <label className="app-label">Company taxes, as a percent of sales
          <input className="app-input" type="number" inputMode="decimal" min="0" step="0.01" placeholder="0" value={percent(finance.companyTaxRate)} onChange={e=>update("companyTaxRate",e.target.value===""?null:Number(e.target.value)/100)}/></label>
        <label className="app-label">Where these figures come from, and the date
          <input className="app-input" placeholder="QuickBooks profit and loss, reviewed 4 December" value={finance.netCostSource??""} onChange={e=>update("netCostSource",e.target.value)}/></label>
        <p className="app-muted">Enter 0 when the overhead budget already covers it. Leave out owner distributions and personal income tax.</p>
      </div>
      {warnings.map((w,i)=><p key={i} className="app-banner app-banner-info">{w.message}</p>)}
      <details className="app-details app-details-card">
        <summary>Overhead budget</summary>
        <div className="app-details-body">
          <label className="app-label">Overhead for the year ($)
            <input className="app-input" type="number" inputMode="numeric" min="420000" step="1" value={finance.annualOverhead??""} onChange={e=>update("annualOverhead",e.target.value===""?null:Number(e.target.value))}/></label>
          <label className="app-label">Sales we expect to earn this year ($), optional
            <input className="app-input" type="number" inputMode="numeric" min="1" step="1" value={finance.annualRevenue??""} onChange={e=>update("annualRevenue",e.target.value===""?null:Number(e.target.value))}/></label>
          <label className="app-label">Where the forecast comes from, and the period
            <input className="app-input" value={finance.forecastSource||""} onChange={e=>update("forecastSource",e.target.value)}/></label>
          <p className="app-muted">The standard is 20% of sales. At the $2.4 million goal the budget needs 17.5%; a forecast under $2.1 million raises the rate by itself. Going under 20% needs earned sales and overhead results on record. Both owners&rsquo; pay is in the budget, so never enter it again as job labor.</p>
        </div>
      </details>
      <div className="app-savebar"><button type="button" className="app-btn app-btn-primary" onClick={onSave}>{busy?"Saving":"Save company costs"}</button></div>
    </fieldset>
  </section>;
}
