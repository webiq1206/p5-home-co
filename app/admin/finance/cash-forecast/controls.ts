import {between,day,month,type Snapshot,type Book,type Move,type Cadence} from "./model.ts";
import {bankingDay} from "./receipt-delay.ts";

export function reconciliations(d:Snapshot,b:Book){
    return (d.reconciliation??[]).map(a=>{
        const match=b.verified?.find(v=>v.id===a.id);
        const variance=!match||a.balance==null?null:match.external+match.add-match.subtract-a.balance;
        const reason=a.balance===null?"Missing QuickBooks balance":!match?"Compare this account":
            match.balance!==a.balance?"Balance changed":match.asOf!==d.today?"Check today’s balance":
            variance!==0?"Difference to explain":match.add||match.subtract?"Check uncleared amounts":"";
        return {...a,match,variance,reason};
    });
}

export function renewals(d:Snapshot,b:Book){
    const groups=new Map<string,Move[]>();
    for(const m of d.actuals){
        if(!m.party||!["Purchase","Card charge"].includes(m.kind)||m.amount>=0||m.date>d.today||m.job)continue;
        const key=m.party.toLowerCase().trim().replace(/\s+/g," ");
        if(!key)continue;
        const items=groups.get(key)??[];
        items.push(m);groups.set(key,items);
    }
    const result:(Move&{key:string;cycle:Cadence;next:string})[]=[];
    for(const [merchant,all] of groups){
        all.sort((a,b)=>b.date.localeCompare(a.date));
        const last=all[0];
        const series=all.filter(m=>Math.abs(m.amount-last.amount)<=Math.abs(last.amount)*.25);
        const cycle=([1,3,12] as const).find(n=>[1,2].every(i=>series.some(row=>Math.abs(between(month(last.date,-i*n),row.date))<=7)));
        if(!cycle)continue;
        const next=month(last.date,cycle),key=merchant.slice(0,350)+":"+cycle;
        if(next<day(d.today,-31)||next>day(d.today,100))continue;
        if(b.renewals?.some(r=>r.key===key&&r.until>=d.today&&r.last===last.id))continue;
        if([...d.moves,...b.base.entries.filter(e=>e.included)].some(e=>e.amount<0&&
            e.label.toLowerCase().includes(merchant)&&e.date<=day(next,10)&&(!e.end||e.end>=next)&&
            (e.date>=day(d.today,-7)||e.repeat&&e.repeat!=="Once")))continue;
        result.push({...last,key,cycle:cycle===1?"Monthly":cycle===3?"Quarterly":"Annual",next});
    }
    return result.sort((a,b)=>a.next.localeCompare(b.next));
}

// Work backwards from a before-deposits trough. Allow a full prior open
// banking day for clearance. Never move a signed milestone or vendor due date.
export function workingBack(date:string,days:number){
    let value=date;
    for(let i=0;i<days;i++){
        do{value=day(value,-1)}while(bankingDay(value)!==value);
    }
    return value;
}
type CashDay={date:string;bankLow:number;low:number;ownRoom:number};
export function fundingSteps(rows:CashDay[],minimum:number,lead:number,delay:number){
    let worst=0;
    return rows.flatMap(r=>{
        const needed=Math.max(0,-r.bankLow,minimum-r.low);
        if(needed<=worst)return [];
        const prior=worst;
        worst=needed;
        const clear=workingBack(r.date,1);
        const beforeDelay=day(clear,-delay);
        const invoice=workingBack(bankingDay(beforeDelay)===beforeDelay?beforeDelay:workingBack(beforeDelay,1),lead);
        return [{date:r.date,clear,invoice,needed,extra:needed-prior,bankOnly:Math.max(0,-r.bankLow),goal:Math.max(0,-r.ownRoom)}];
    });
}
