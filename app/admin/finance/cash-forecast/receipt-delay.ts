import {day,type Job,type Move,type Payer} from "./model.ts";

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

// A confirmed payer belongs only to the same job, source, amount and label.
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

// Funding identifies which receipts must be confirmed before dependent work.
// It never supplies an alternative payment date. An explicit payer takes
// precedence over a stage label or a general bank-funded project.
export function lenderReceipt(m:Move,f:{jobs:Job[];events:Move[]},funds:Payer[]=[]){
    if(!clientReceipt(m))return false;
    const verified=receiptPayer(m,f,funds)?.payer;
    if(verified)return verified!=="Client";
    if(m.kind==="Lender draw"||m.progress?.phase==="lender")return true;
    const description=[m.label,m.party,m.progress?.condition,m.progress?.ref].join(" ");
    if(/\b(?:direct (?:from )?(?:the )?(?:client|customer|owner)|(?:client|customer|owner) (?:pays|cash|check|cheque|wire)|(?:cash|wire|check) from (?:the )?(?:client|customer|owner)|(?:customer|client|owner)[ -](?:funded|paid|direct|deposit|portion|down payment)|paid by (?:the )?(?:customer|owner|client)|non[- ]lender)\b/i.test(description))return false;
    return mentionsBank(description)||f.jobs.some(j=>j.id===m.job&&(j.progressBasis==="bank"||
        mentionsBank([j.name,j.guide?.terms,...(j.guide?.notes??[])].join(" "))));
}
