import {day,type Job,type Move,type Payer} from "./model.ts";

export type ReceiptScope="all"|"lender"|"iccu";
export const clientReceipt=(m:Move)=>m.amount>0&&["Client payment","Lender draw","Invoice"].includes(m.kind);
const mentionsBank=(value:string)=>/\b(?:iccu|idaho central credit union)\b/i.test(value);
const weekday=(date:string)=>new Date(date+"T12:00:00Z").getUTCDay();

// Planning dates for standard FedACH closures, not a promise of availability.
// https://www.frbservices.org/about/holiday-schedules/
export function bankingDay(date:string):string {
    const fixed=["01-01","06-19","07-04","11-11","12-25"];
    // Keep date arithmetic out of the loop increment. The production
    // bundler can lose the imported function binding in that position.
    const closed=(date:string)=>{
        const dow=weekday(date),md=date.slice(5),m=+md.slice(0,2),n=+md.slice(3);
        if(dow===0||dow===6||fixed.includes(md))return true;
        if(dow===1&&(fixed.includes(day(date,-1).slice(5))||
            ((m===1||m===2)&&n>=15&&n<=21)||(m===5&&n>=25)||
            (m===9&&n<=7)||(m===10&&n>=8&&n<=14)))return true;
        if(dow===4&&m===11&&n>=22&&n<=28)return true;
        return false;
    };
    const cursor = new Date(date+"T12:00:00Z");
    while(closed(date)){
        cursor.setUTCDate(cursor.getUTCDate()+1);
        date=cursor.toISOString().slice(0,10);
    }
    return date;
}

// No lender ID is stored on some imported milestones. Only a unique bank plan
// can be used as a provisional fallback. Never silently pick among lenders.
export function payerFor(m:Move,funds:Payer[]=[]){
    return funds.find(x=>x.id===m.id&&x.job===m.job&&x.amount===m.amount&&x.label===m.label);
}
// A saved split preserves the original payer only when the complete family
// is still present and balances to the documented amount. A partial invoice
// may inherit a stage payer only through its verified link to the same draw.
export function receiptPayer(m:Move,f:{jobs:Job[];events:Move[]},funds:Payer[]=[]){
    const exact=payerFor(m,funds);
    if(exact||!funds.length||funds.some(x=>x.id===m.id&&(x.job!==m.job||m.source==="QuickBooks")))return exact;
    const parent=m.splitOf??m.id;
    const root=f.events.find(e=>e.id===parent&&e.job===m.job&&clientReceipt(e));
    const family=f.events.filter(e=>e.job===m.job&&(e.id===parent||e.splitOf===parent)&&clientReceipt(e));
    if(root&&family.length>1){
        const original=family.reduce((n,e)=>n+e.amount,0);
        const payer=payerFor({...root,amount:original},funds);
        if(payer&&root.baseAmount===original&&family.every(e=>!e.splitOf||e.progress?.ref===root.progress?.ref))return payer;
    }
    if(m.source!=="QuickBooks"||m.kind!=="Invoice"||!m.progress?.ref)return;
    const job=f.jobs.find(j=>j.id===m.job);
    const draws=job?.drawLedger?.stages.filter(s=>s.ref===m.progress!.ref&&
        s.invoices.some(i=>i.id===m.id&&i.face===m.faceAmount&&i.open===m.amount))??[];
    if(draws.length!==1||job?.drawLedger?.unlinked||job?.drawLedger?.original!==job?.contract)return;
    const draw=draws[0];
    const id="stage:"+m.job+":"+draw.ref.split("!").at(-1)!;
    return funds.find(x=>x.id===id&&x.job===m.job&&x.label===draw.label&&x.amount===draw.cash);
}
export function receiptDelay(f:{jobs:Job[];events:Move[];end:string},scope:ReceiptScope="iccu",days=30,scenarioName="",funds:Payer[]=[]){
    const warnings:string[]=[];
    const bankJobs=new Set(f.jobs.filter(j=>j.progressBasis==="bank").map(j=>j.id));
    const linked=new Set(f.jobs.filter(j=>mentionsBank([j.name,j.guide?.terms,...(j.guide?.notes??[])].join(" "))).map(j=>j.id));
    const receipts=f.events.filter(clientReceipt);
    const namesBank=(m:Move)=>mentionsBank([m.label,m.party,m.progress?.condition,m.progress?.ref].join(" "));
    const payers=new Map(receipts.map(m=>[m.id,receiptPayer(m,f,funds)?.payer]));
    const source=(m:Move)=>payers.get(m.id);
    const direct=(m:Move)=>/\b(?:direct (?:from )?(?:the )?(?:client|customer|owner)|(?:client|customer|owner) (?:pays|cash|check|cheque|wire)\b|(?:cash|wire|check) from (?:the )?(?:client|customer|owner)|(?:customer|client|owner)[ -](?:funded|paid|direct|deposit|portion|down payment)|paid by (?:the )?(?:customer|owner|client)|non[- ]lender)\b/i.test([m.label,m.party,m.progress?.condition].join(" "));
    const lender=(m:Move)=>source(m)?source(m)!=="Client":!direct(m)&&
      (m.kind==="Lender draw"||m.progress?.phase==="lender"||bankJobs.has(m.job)||namesBank(m));
    if(receipts.some(m=>!source(m)&&funds.some(x=>x.id===m.id)))warnings.push("A draw changed. Check the payer again before relying on the delay test.");
    const candidates=receipts.filter(lender);
    for(const m of candidates)if(m.job&&namesBank(m)&&bankJobs.has(m.job))linked.add(m.job);
    let moves=scope==="all"?receipts:candidates;
    if(scope==="iccu"){
        moves=candidates.filter(m=>source(m)?source(m)==="ICCU":namesBank(m)||(!m.party&&linked.has(m.job)&&!/other lender|\b[a-z]+ bank\b|credit union/i.test(m.label)));
        if(!moves.length&&bankJobs.size===1&&candidates.length&&
            candidates.every(m=>!source(m)&&bankJobs.has(m.job)&&!m.party&&
                !/\b(?:[a-z]+ bank|credit union|other lender)\b/i.test(m.label))){
            moves=candidates;
            warnings.push("ICCU is not identified on these payments. This test assumes the only bank-funded job uses ICCU. Confirm the lender.");
        }
        if(candidates.some(m=>!source(m)&&bankJobs.has(m.job)&&!namesBank(m)))warnings.push("Some bank job payments have no confirmed payer. Choose the payer for each draw. Unverified bank dates are estimates.");
        if(!moves.length)warnings.push("No dated draw is linked to ICCU. Verify the lender and draw schedule before using this test.");
    }
    // Explicit date history beats a scenario label. Some legacy cases supply
    // replacement installments with the delay already in the supplied date.
    const legacy=(s:string)=>mentionsBank(s)&&/(?:\+\s*30\b|\b30[ -]?(?:days?|d)\b)/i.test(s);
    const selected=new Set(moves.map(m=>m.id));
    const dates=new Map<string,string>();
    let presumed=false;
    for(const m of moves){
        const original=m.retimed&&!legacy(scenarioName)&&!legacy(m.label)?m.date:m.original||m.date;
        const tagged=!source(m)&&scope!=="all"&&original===m.date&&
            (legacy(m.label)||(legacy(scenarioName)&&(m.simulation||m.source==="What-if")));
        if(tagged)presumed=true;
        const raw=day(original,Math.max(0,days-(tagged?30:0)));
        const target=scope==="all"?raw:bankingDay(raw);
        dates.set(m.id,target>m.date?target:m.date);
    }
    if(presumed)warnings.push("This plan labels some ICCU dates as already 30 days late. Check the original schedule. Those 30 days are counted once.");
    const arrival=(m:Move)=>dates.get(m.id)??m.date;
    const changed=moves.filter(m=>arrival(m)!==m.date);
    const events=f.events.map(m=>selected.has(m.id)&&arrival(m)!==m.date?{...m,date:arrival(m),original:m.original||m.date}:m)
        .filter(m=>m.date<=f.end).sort((a,b)=>a.date.localeCompare(b.date)||a.amount-b.amount);
    return {events,moves,changed,warnings,arrival};
}
