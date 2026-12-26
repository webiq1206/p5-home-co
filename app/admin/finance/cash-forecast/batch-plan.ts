import {blank, cadences, day, kinds, money, periodEnd, plan, recurring, type Book, type Change, type Entry, type Forecast, type Move, type Scenario, type Snapshot, type TrialJob} from "./model.ts";
import {contractReceipt, protectedMove} from "./matching.ts";

export type BatchRow = Pick<Entry, "id"|"label"|"date"|"job"|"kind"|"repeat"|"end"> & {dollars:string};
export type BatchJob = Omit<TrialJob,"revenue"|"cost"|"office"> & {revenue:string;cost:string;office:string};
export type BatchEdit = {id:string;date:string; category?:string; dollars?:string; split?:{id:string;date:string;dollars:string}};
export type Batch = {
    target:"new"|"current"|"adopt"; id:string; name:string;
    rows:BatchRow[]; jobs:BatchJob[]; edits:BatchEdit[]; overrun:string; adopt:string[];
};
export const emptyBatch = (current?:Scenario):Batch => ({
    target:current?"current":"new", id:"", name:"", rows:[], jobs:[], edits:[], overrun:"", adopt:[]
});
export const incoming = (kind:string) => ["Financing","Client payment","Other income"].includes(kind);

function check(condition:unknown,message:string):asserts condition {
    if(!condition)throw new Error(message);
}
export function parseAmount(raw:string,zero=false) {
    const text=raw.trim().replace(/^\$/,"");
    check(/^(?:\d+|\d{1,3}(?:,\d{3})+)(?:\.\d{1,2})?$/.test(text),"Enter dollars and cents. Choose the category for money in or out.");
    const [whole,part=""]=text.replaceAll(",","").split(".");
    const n=Number(whole)*100+Number(part.padEnd(2,"0"));
    check(Number.isSafeInteger(n)&&n<=100_000_000_000&&(zero||n>0),"Check the amount. Payments must be greater than zero.");
    return n;
}
export function pasteBatch(text:string,uid:()=>string):BatchRow[] {
    const input=text.trim().split(/\r?\n/);
    check(input.length<=300,"Paste up to 300 lines.");
    return input.map((line,i)=>{
        const cells=line.split("\t").map(x=>x.trim());
        const [date,label,amount]=cells;
        check(cells.length===3&&label&&amount,"Line "+(i+1)+" needs three columns. Copy date, name and signed dollars.");
        const value=amount.replace(/^[-+]/,"");
        parseAmount(value);
        return {id:uid(),label,date,job:0,dollars:value,kind:amount.startsWith("-")?"Other expense":"Other income",repeat:"Once",end:""};
    });
}
export function canMove(m:Move) {
    return !m.issuedOn && !m.splitOf && !["Owner draw","Issued payment","Reserve hold","Scenario job","Actual"].includes(m.source);
}
export function canResize(m:Move) {
    return canMove(m) && m.estimated && !protectedMove(m) && !contractReceipt(m);
}
export function canDivide(d:Snapshot,m:Move) {
    return canMove(m)&&m.source==="Progress plan"&&!protectedMove(m)&&!m.simulation&&
        d.jobs.some(j=>j.id===m.job&&j.progressOriginals?.some(p=>p.id===m.id&&p.amount===m.amount));
}
const owns=(e:Entry,id:string)=>id===e.id||id.startsWith(e.id+"@");
export function editableSeries(s:Scenario,f:Forecast,m:Move) {
    const entry=s.entries.find(e=>owns(e,m.id));
    if(!entry||entry.included||entry.principalOnly||!entry.estimated||entry.date<f.start||!canResize(m)||
        entry.kind==="Client payment"||f.matches.some(x=>owns(entry,x.planned.id))||
        f.pending.some(x=>owns(entry,x.id))||f.removed.some(x=>owns(entry,x.id)))return;
    return entry;
}
export function seriesOf(m:Move,rows:Move[],forward:boolean){
    const mark=m.id.lastIndexOf("@");
    if(mark<0||!m.repeat||m.repeat==="Once")return [m];
    const prefix=m.id.slice(0,mark+1);
    return rows.filter(x=>x.id.startsWith(prefix)&&(!forward||x.date>=m.date));
}
const changed=(s:Scenario,cs:Change[])=>Array.from(new Map([...s.changes,...cs].map(c=>[c.id,c])).values());
const key=(m:Move|Entry)=>JSON.stringify([m.date,m.job,m.amount,m.label.trim().toLowerCase().replace(/\s+/g," ")]);
const display=(m:Move|Entry)=>m.label+" · "+m.date+" · "+money(m.amount);

export function adoptable(s:Scenario,active:Forecast,base:Forecast) {
    // Only transfer self-contained, visible edits. Splits, simulated contracts,
    // project selection, overrun assumptions and inactive edits stay in the test.
    const options:{key:string;label:string;entry?:Entry;edit?:Change}[]=[];
    const split=new Set(active.events.concat(active.pending,active.removed).flatMap(m=>m.splitOf?[m.splitOf]:[]));
    for(const e of s.entries) {
        if(e.date<base.start||!e.estimated||e.included||e.job&&!base.selected.has(e.job)||e.job&&e.amount>0)continue;
        if(s.changes.some(c=>owns(e,c.id))||!active.events.some(m=>owns(e,m.id)&&!m.splitOf&&m.source==="What-if"))continue;
        options.push({key:"entry:"+e.id,label:display(e)+" · "+e.repeat,entry:e});
    }
    const live=new Map(base.events.map(m=>[m.id,m]));
    const simulated=new Map(active.events.map(m=>[m.id,m]));
    for(const c of s.changes) {
        const m=live.get(c.id),test=simulated.get(c.id);
        if(!m||!test||split.has(m.id)||!canMove(m)||c.skip||c.date&&c.date<base.start)continue;
        if(c.amount!==undefined&&(!canResize(m)||Math.sign(m.amount)!==Math.sign(c.amount)))continue;
        if(!c.date&&c.amount===undefined)continue;
        const date=c.date||m.date, amount=c.amount??m.amount;
        if(date===m.date&&amount===m.amount)continue;
        options.push({key:"edit:"+c.id,label:display(m)+" to "+date+" · "+money(amount),edit:{id:c.id,date,skip:false,amount}});
    }
    return options;
}

export function previewBatch(d:Snapshot,book:Book,current:Scenario|undefined,draft:Batch) {
    const base=plan(d,book,"Expected");
    const active=current?plan(d,book,"Expected",current):base;
    const adopting=draft.target==="adopt",creating=draft.target==="new";
    const before=adopting||creating?base:active;
    const start=d.today,end=periodEnd(start);
    const date=(x:string)=>{
        check(/^\d{4}-\d\d-\d\d$/.test(x)&&x>=start&&x<=end&&Number.isFinite(Date.parse(x))&&day(x)===x,
            "Choose a real date from "+start+" through "+end+".");
        return x;
    };
    const name=(x:string)=>{
        check(x.trim()&&x.trim().length<=120,"Use a name between 1 and 120 characters.");
        return x.trim();
    };
    check(!current||book.cases.includes(current),"This scenario has changed. Open it again.");
    if(creating) {
        check(book.cases.length<24,"Remove an unused scenario before adding another.");
        check(!book.cases.some(s=>s.name.trim().toLowerCase()===draft.name.trim().toLowerCase()),"Choose a different scenario name.");
    }
    const target=adopting?book.base:creating?blank(name(draft.name),draft.id):current??book.base;
    const scenario=target.id!=="base";
    check(!creating||scenario,"Use a unique scenario ID.");
    const rows:Entry[]=[], edits:Change[]=[], jobs:TrialJob[]=[], summary:string[]=[];
    const categories=new Map<string,string>();
    const originals=new Map(before.events.map(m=>[m.id,m]));
    const seen=new Set(before.events.map(key));
    const splitIds=new Map<string,string>();
    let cases=book.cases, overrun=target.overrun;
    if(adopting) {
        check(current&&draft.adopt.length,"Pick a scenario change to keep.");
        check(!draft.rows.length&&!draft.edits.length&&!draft.jobs.length&&!draft.overrun,"Review changes separately from adoption.");
        const options=adoptable(current,active,base).filter(o=>draft.adopt.includes(o.key));
        check(options.length===draft.adopt.length,"Some selected changes are no longer available. Check the current plan.");
        for(const option of options) {
            if(option.entry)rows.push(option.entry);
            if(option.edit) {
                const old=book.base.changes.find(c=>c.id===option.edit?.id);
                const saved=current.changes.find(c=>c.id===option.edit?.id)!;
                edits.push({id:saved.id,date:saved.date||old?.date||"",skip:false,...(saved.amount!==undefined?{amount:saved.amount}:old?.amount!==undefined?{amount:old.amount}:{})});
            }
            summary.push(option.label);
        }
        cases=cases.map(s=>s===current?{...s,entries:s.entries.filter(e=>!rows.includes(e)),changes:s.changes.filter(c=>!edits.some(x=>x.id===c.id))}:s);
    } else {
        check(scenario||!draft.jobs.length&&!draft.overrun,"Test new work or overruns in a scenario.");
        if(draft.overrun) {
            check(/^\d{1,3}(\.\d{1,2})?$/.test(draft.overrun)&&Number(draft.overrun)<=100,"Use a cost increase between 0% and 100%.");
            overrun=Number(draft.overrun);
            if(overrun!==(target.overrun??0))summary.push("Estimated project costs · "+(target.overrun??0)+"% to "+overrun+"% extra");
        }
        for(const r of draft.rows) {
            check(kinds.some(k=>k===r.kind)&&cadences.includes(r.repeat),"Select a category and frequency.");
            check(!r.job||before.selected.has(r.job),"Choose an active job or Company.");
            check(!r.job||r.kind!=="Client payment"||scenario,"Move an existing draw instead of adding a second contract payment.");
            const entry:Entry={id:r.id,label:name(r.label),date:date(r.date),amount:parseAmount(r.dollars)*(incoming(r.kind)?1:-1),kind:r.kind,
                job:r.job,repeat:r.repeat,end:r.repeat==="Once"||!r.end?"":date(r.end),estimated:true,included:false};
            check(!entry.end||entry.end>=entry.date,"The last date must be on or after the first.");
            rows.push(entry);
            summary.push(display(entry)+" · "+entry.kind+" · "+entry.repeat+(entry.end?" through "+entry.end:"")+(entry.job?" · "+before.jobs.find(j=>j.id===entry.job)?.name:" · Company"));
        }
        for(const j of draft.jobs) {
            const job:TrialJob={id:j.id,name:name(j.name),start:date(j.start),finish:date(j.finish),collect:date(j.collect),revenue:parseAmount(j.revenue),cost:parseAmount(j.cost,true),office:parseAmount(j.office,true)};
            check(job.finish>=job.start&&job.office<=job.cost,"Check the phase dates. P5 labor must fit inside total cost.");
            check(![...target.trialJobs??[],...jobs].some(t=>t.name.toLowerCase()===job.name.toLowerCase()&&t.start===job.start&&t.collect===job.collect&&t.revenue===job.revenue),"This phase looks duplicated. Give each draw a distinct name.");
            jobs.push(job);
            summary.push(job.name+" · "+money(job.revenue)+" on "+job.collect+" · "+money(job.cost-job.office)+" paid out from "+job.start+" through "+job.finish+" before overruns · "+money(job.office)+" P5 labor inside cost");
        }
        const prior=new Map([...book.base.changes,...target.changes].map(c=>[c.id,c]));
        for(const item of draft.edits) {
            const m=originals.get(item.id);
            check(m&&canMove(m)&&!before.events.some(x=>x.splitOf===item.id),"Select a future payment that is still editable.");
            check(!edits.some(c=>c.id===item.id),"Choose each payment only once.");
            if(item.category&&item.category!==m.kind) {
                const entry=editableSeries(target,before,m);
                check(entry&&kinds.some(k=>k===item.category)&&item.category!=="Client payment"&&incoming(item.category)===incoming(entry.kind),
                    "Only an editable forecast entry may change category without changing payment direction.");
                check(!categories.has(entry.id)||categories.get(entry.id)===item.category,"Select one category for the entire series.");
                if(!categories.has(entry.id))summary.push(entry.label+" · "+entry.kind+" to "+item.category+" · "+entry.repeat+" (entire series)");
                categories.set(entry.id,item.category);
            }
            const change:Change={...prior.get(m.id),id:m.id,date:date(item.date),skip:false};
            if(item.split) {
                check(!item.dollars&&scenario&&canDivide(d,m),"Only an unchanged progress payment can be split in a scenario.");
                const part=parseAmount(item.split.dollars)*Math.sign(m.amount);
                check(Math.abs(part)<Math.abs(m.amount),"The first payment must be smaller than the full payment.");
                change.amount=part;
                const tail:Entry={id:item.split.id,label:(m.label.slice(0,104)+" (balance)"),job:m.job,date:date(item.split.date),amount:m.amount-part,kind:m.amount>0?"Client payment":"Project cost",estimated:true,included:false,repeat:"Once",end:""};
                check(tail.date>change.date,"Choose a later date for the second payment.");
                rows.push(tail);
                splitIds.set(tail.id,m.id);
                summary.push(display(tail));
            } else if(item.dollars) {
                check(canResize(m),"A fixed amount cannot be changed. Move its estimated date instead.");
                change.amount=parseAmount(item.dollars)*Math.sign(m.amount);
            }
            if(change.date===m.date&&!item.split&&(change.amount===undefined||change.amount===m.amount))continue;
            edits.push(change);
            summary.push(display(m)+" to "+change.date+" · "+money(change.amount??m.amount));
        }
    }
    check(summary.length,"Add an item or choose a change to preview.");
    const updated:Scenario={...target,entries:[...target.entries.map(e=>categories.has(e.id)?{...e,kind:categories.get(e.id)!}:e),...rows],changes:changed(target,edits),
        ...(jobs.length?{trialJobs:[...target.trialJobs??[],...jobs]}:{}),...(overrun===undefined?{}:{overrun})};
    check(updated.entries.length<=300&&updated.changes.length<=500&&(updated.trialJobs?.length??0)<=40,"This would exceed the plan limit. Reduce the selection.");
    const next:Book=scenario?{...book,cases:creating?[...cases,updated]:cases.map(s=>s===target?updated:s)}:{...book,base:updated,cases};
    const ids=[next.base,...next.cases].flatMap(s=>[s.id,...s.entries.map(e=>e.id),...s.trialJobs?.map(j=>j.id)??[]]);
    check(ids.every(id=>/^[a-zA-Z0-9:-]{1,80}$/.test(id))&&new Set(ids).size===ids.length,"Duplicate identifier. Start this group again.");
    check(edits.every(c=>c.id.length<=140)&&JSON.stringify(next).length<=350000,"This selection is too large for the plan.");
    const after=plan(d,next,"Expected",scenario?updated:undefined);
    const result=new Map(after.events.map(m=>[m.id,m]));
    for(const e of rows) {
        const occurrences=recurring({...e,source:"Batch"},start,end);
        check(occurrences.length,"No payment falls inside the selected dates for "+e.label+".");
        for(const payment of occurrences) {
            check(!seen.has(key(payment)),"This looks like a duplicate. Check "+display(payment)+".");
            seen.add(key(payment));
            const posted=result.get(payment.id);
            check(posted&&posted.date===payment.date&&posted.splitOf===splitIds.get(e.id),
                e.label+" could not be added separately. Check existing payments, matches and contract limits.");
        }
    }
    for(const edit of edits) {
        const actual=result.get(edit.id);
        check(actual&&(!edit.date||actual.date===edit.date)&&(edit.amount===undefined||actual.amount===edit.amount),"One change did not reach the forecast. Check payment matches and project limits.");
    }
    check(before.events.every(m=>result.has(m.id)),"A payment would disappear. Review the matching or contract balance before applying.");
    check(!after.matches.some(x=>rows.some(r=>owns(r,x.planned.id))),"A new payment already matches a QuickBooks record. Review the payment first.");
    return {next,id:updated.id,name:updated.name,base,before,after,summary};
}
