import {validDay} from "../margins/model.ts";

type Link={TxnId?:string;TxnType?:string};
type Payment={
    txn_type:string;qbo_id:string;posted:string;customer_qbo_id:string|null;label:string|null;
    total:string|null;unapplied:string|null;credit:boolean|null;links:Link[]|null;payment_lines:unknown;payment_links?:unknown;
};
type Invoice={
    txn_type:string;qbo_id:string;customer:string|null;header_customer:string|null;party:string|null;
    split:boolean;total:string|null;balance:string|null;due:string|null;posted:string|null;invoice_links:unknown;
};
export type CollectionHistory={
    from:string;through:string;used:number;excluded:number;
    customers:{
        customer:string;count:number;late:number;medianDaysLate:number|null;lastPayment:string|null;excluded:number;
    }[];
};

function money(value:unknown){
    if(typeof value!=="number"&&typeof value!=="string")return null;
    const match=/^(\d+)(?:\.(\d{1,2}))?$/.exec(String(value));
    if(!match)return null;
    const cents=Number(match[1])*100+Number((match[2]??"").padEnd(2,"0"));
    return Number.isSafeInteger(cents)?cents:null;
}

function timing(p:Payment,i:Invoice):number|null{
    const total=money(p.total);
    if(!total||total!==money(i.total)||money(i.balance)!==0||money(p.unapplied)!==0||p.credit||
        i.split!==false||!p.customer_qbo_id||p.customer_qbo_id!==i.customer||i.header_customer!==i.customer||
        !i.posted||!i.due||!validDay(i.posted)||!validDay(i.due)||!validDay(p.posted)||
        i.posted>i.due||i.posted>p.posted)return null;
    if(p.payment_links!=null){
        if(!Array.isArray(p.payment_links))return null;
        for(const link of p.payment_links){
            if(link?.TxnType==="Deposit")continue;
            if(link?.TxnType!=="Invoice"||link.TxnId!==i.qbo_id)return null;
        }
    }
    if(i.invoice_links!=null){
        if(!Array.isArray(i.invoice_links))return null;
        for(const link of i.invoice_links){
            if(link?.TxnType==="Estimate")continue;
            if(link?.TxnType!=="Payment"||link.TxnId!==p.qbo_id)return null;
        }
    }
    // Check each allocation, not only the payment total. Unlinked adjustments,
    // credits and cross-invoice payments cannot establish an invoice's timing.
    if(!Array.isArray(p.payment_lines)||!p.payment_lines.length)return null;
    let allocated=0;
    for(const row of p.payment_lines){
        const amount=money(row?.Amount);
        const links=row?.LinkedTxn;
        if(!amount||!Array.isArray(links)||links.length!==1||
           links[0]?.TxnType!=="Invoice"||links[0]?.TxnId!==i.qbo_id)return null;
        allocated+=amount;
    }
    if(allocated!==total)return null;
    // Calendar dates from the ledger, independent of DST or bank settlement.
    return Math.max(0,(Date.parse(p.posted)-Date.parse(i.due))/86400000);
}

// Describes recorded behavior only. Never retime receipts or use this metric
// to change the cash plan. Keep raw QBO documents and line details server-side.
export function collectionHistory(rows:Payment[],documents:Invoice[],from:string,through:string):CollectionHistory{
    const invoices=new Map<string,Invoice>();
    const repeated=new Set<string>();
    const groups=new Map<string,{name:string;days:number[];excluded:number;last:string|null}>();
    function group(id:string,name:string|null){
        let g=groups.get(id);
        if(!g){g={name:name?.trim()||"Customer #"+id,days:[],excluded:0,last:null};groups.set(id,g)}
        return g;
    }
    for(const i of documents){
        if(i.txn_type!=="Invoice"||!i.qbo_id)continue;
        if(invoices.has(i.qbo_id))repeated.add(i.qbo_id);
        invoices.set(i.qbo_id,i);
        if(i.header_customer&&(money(i.balance)??0)>0)group(i.header_customer,i.party);
    }
    const payments=new Map<string,Payment>(),conflicting=new Set<string>();
    const uses=new Map<string,Set<string>>();
    let excluded=0,used=0;
    for(const p of rows){
        if(p.txn_type!=="Payment"||p.posted<from||p.posted>through)continue;
        if(!p.qbo_id){excluded++;continue}
        const prior=payments.get(p.qbo_id);
        if(prior&&JSON.stringify(prior)!==JSON.stringify(p))conflicting.add(p.qbo_id);
        payments.set(p.qbo_id,p);
        for(const link of p.links??[]){
            if(link?.TxnType!=="Invoice"||!link.TxnId)continue;
            const ids=uses.get(link.TxnId)??new Set<string>();
            ids.add(p.qbo_id);
            uses.set(link.TxnId,ids);
        }
    }
    for(const p of payments.values()){
        const links=p.links??[];
        const id=links[0]?.TxnId;
        const target=id&&links.every(l=>l?.TxnType==="Invoice"&&l.TxnId===id)&&
            !repeated.has(id)&&uses.get(id)?.size===1&&!conflicting.has(p.qbo_id)?invoices.get(id):undefined;
        const g=p.customer_qbo_id?group(p.customer_qbo_id,p.label):null;
        const days=target?timing(p,target):null;
        if(days==null||!g){excluded++;if(g)g.excluded++;continue}
        g.days.push(days);
        g.last=g.last&&g.last>p.posted?g.last:p.posted;
        used++;
    }
    const labels=new Set<string>(),duplicates=new Set<string>();
    for(const g of groups.values()){
        if(labels.has(g.name))duplicates.add(g.name);
        labels.add(g.name);
    }
    const customers=[...groups].map(([id,g])=>{
        const days=g.days.sort((a,b)=>a-b),count=days.length;
        const medianDaysLate=count?(days[Math.floor((count-1)/2)]+days[Math.floor(count/2)])/2:null;
        const customer=duplicates.has(g.name)?g.name+" (#"+id+")":g.name;
        return {customer,count,late:days.filter(n=>n>0).length,medianDaysLate,lastPayment:g.last,excluded:g.excluded};
    }).sort((a,b)=>(b.medianDaysLate??-1)-(a.medianDaysLate??-1)||a.customer.localeCompare(b.customer));
    return {from,through,used,excluded,customers};
}
