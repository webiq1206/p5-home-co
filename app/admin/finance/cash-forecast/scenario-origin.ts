import {day, month, periodEnd, plan, type Book, type Forecast, type Scenario, type Snapshot} from "./model.ts";

// Older plans saved a named lender timing test alongside ordinary what-ifs.
// Keep the whole book in storage, including original comparisons and edits.
// Filter only the picker and comparison lists, never the operating schedule.
export function visibleScenarios(cases:Scenario[]):Scenario[] {
    return cases.filter(({name,changes})=>{
        if(changes.some(c=>c.date&&!c.skip))return true;
        if(!/\b(?:ICCU|Idaho Central Credit Union)\b/i.test(name))return true;
        const offset=/\+\s*(?:30|60|90)(?:d(?:ays?)?)?\b/i.test(name);
        const duration=/\b(?:30|60|90)\s*-?\s*d(?:ays?)?\b/i.test(name);
        return !offset&&!(duration&&/\b(?:late|delays?|delayed)\b/i.test(name));
    });
}

// Save the original pair of summaries, never a second bank ledger or a second
// payment schedule. These values are for comparison only and never feed plan().
export type OriginalTotals={
    incoming:number; outgoing:number; closing:number;
    low:number; lowDate:string; zero:string; breach:string;
    timing:string; schedule:string;
};
export type ScenarioOrigin={
    start:string; end:string; sync:string; opening:number; provisional:boolean;
    when:"First save"|"Later comparison";
    operating:OriginalTotals; alternative:OriginalTotals;
};

// Compact change indicators, not identifiers, proofs or accounting values.
// All displayed comparisons use the saved integer amounts themselves.
function indicator(input:string) {
    let a=5381,b=2166136261;
    for(let i=0;i<input.length;i++){
        const unit=input.charCodeAt(i);
        a=(Math.imul(a,33)^unit)>>>0;
        b=Math.imul(b^unit,16777619)>>>0;
    }
    return a.toString(16).padStart(8,"0")+b.toString(16).padStart(8,"0");
}
export function originalTotals(f:Forecast):OriginalTotals{
    const rows=[...f.events].sort((a,b)=>a.id<b.id?-1:a.id>b.id?1:0);
    return {
        incoming:f.days.reduce((sum,d)=>sum+d.incoming,0),
        outgoing:f.days.reduce((sum,d)=>sum+d.outgoing,0),
        closing:f.cash,low:f.low,lowDate:f.lowDate,zero:f.zero,breach:f.breach,
        timing:indicator(JSON.stringify(rows.map(m=>[m.id,m.date]))),
        schedule:indicator(JSON.stringify([rows.map(m=>[m.id,m.date,m.amount]),f.days.map(d=>d.goal)]))
    };
}
export function validOrigin(o:ScenarioOrigin){
    if(!Number.isFinite(Date.parse(o.start+"T00:00:00Z"))||(o.end!==periodEnd(o.start)&&o.end!==day(month(o.start,24),-1))||!Number.isSafeInteger(o.opening))return false;
    const inRange=(date:string)=>date>=o.start&&date<=o.end;
    return [o.operating,o.alternative].every(r=>
        [r.incoming,r.outgoing,r.closing,r.low].every(Number.isSafeInteger)&&
        r.incoming>=0&&r.outgoing>=0&&Number.isSafeInteger(o.opening+r.incoming)&&
        o.opening+r.incoming-r.outgoing===r.closing&&
        r.low<=Math.min(o.opening,r.closing)&&r.low>=o.opening-r.outgoing&&inRange(r.lowDate)&&
        (r.low<=0?inRange(r.zero)&&r.zero<=r.lowDate:r.zero==="")&&
        (!r.breach||inRange(r.breach)));
}
function unreliable(f:Forecast){
    return !!(f.issues.length||f.pending.length||f.errors.length||f.incompleteReceipts||f.conditionalReceipts||f.exceptions.length);
}
function complete(f:Forecast,opening:number){
    let balance=opening;
    if(f.days.length!==Math.round((Date.parse(f.end)-Date.parse(f.start))/86400000)+1)return false;
    return f.days.every((r,i)=>{
        if(r.date!==day(f.start,i)||r.opening!==balance||r.low!==balance-r.outgoing||r.cash!==r.low+r.incoming)return false;
        balance=r.cash;
        return true;
    })&&balance===f.cash;
}

// A copy has its own starting comparison. A revision restore bypasses this
// function so earlier references and legacy plans are not silently rewritten.
export function markNewScenarios(previous:Book,draft:Book):Book{
    const existing=new Set(previous.cases.map(c=>c.id));
    if(draft.cases.every(c=>existing.has(c.id)))return draft;
    return {...draft,cases:draft.cases.map(c=>existing.has(c.id)?c:{...c,origin:undefined,keepOrigin:true})};
}

export type OriginSave={ok:true;book:Book}|{ok:false;error:string};
export function prepareOrigins(data:Snapshot,previous:Book,draft:Book):OriginSave{
    if(!draft.cases.some(s=>"keepOrigin" in s))return {ok:true,book:draft};
    const selected=draft.cases.some(c=>c.keepOrigin&&!c.origin);
    const unavailable="Could not keep a reliable copy. Refresh the data or turn off the comparison before saving.";
    if(selected&&(!data.connected||!data.fresh||!data.sync||!Number.isFinite(Date.parse(data.sync))))
        return {ok:false,error:unavailable};
    const base=selected?plan(data,draft,"Expected"):null;
    if(base&&!complete(base,data.bank))return {ok:false,error:unavailable};
    const cases:Scenario[]=[];
    for(const scenario of draft.cases){
        const {keepOrigin,...copy}=scenario;
        if(keepOrigin&&!scenario.origin&&base){
            const alt=plan(data,draft,"Expected",scenario);
            if(!complete(alt,data.bank))return {ok:false,error:unavailable};
            const origin:ScenarioOrigin={start:data.today,end:base.end,opening:data.bank,sync:new Date(data.sync).toISOString(),
                when:previous.cases.some(s=>s.id===scenario.id)?"Later comparison":"First save",
                provisional:!!(data.integrityChecks?.length||data.warnings.length||unreliable(base)||unreliable(alt)),
                operating:originalTotals(base),alternative:originalTotals(alt)};
            if(!validOrigin(origin))return {ok:false,error:unavailable};
            copy.origin=origin;
        }
        cases.push(copy);
    }
    const book={...draft,cases};
    if(JSON.stringify(book).length>350000)return {ok:false,error:"This plan is too large. Turn off new comparison copies or remove unused scenarios."};
    return {ok:true,book};
}

export function comparisonChanges(origin:ScenarioOrigin,operating:Forecast,alternative:Forecast,sync:string,preview:boolean){
    const notes:string[]=[];
    if(origin.sync!==sync)notes.push("QuickBooks sync changed. The live view uses the latest records.");
    if(operating.start!==origin.start||operating.end!==origin.end||alternative.start!==origin.start||alternative.end!==origin.end){
        notes.push("The forecast dates moved. Compare each pair within its own dates.");
        return notes;
    }
    if(preview){
        notes.push("The live view uses temporary settings. Return to Expected with planned dates and proposed work off to compare.");
        return notes;
    }
    const check=(old:OriginalTotals,f:Forecast)=>{
        const current=originalTotals(f);
        return {
            timing:old.timing!==current.timing,
            changed:old.schedule!==current.schedule||old.closing!==current.closing||old.incoming!==current.incoming||
                old.outgoing!==current.outgoing||old.low!==current.low||old.lowDate!==current.lowDate||
                old.breach!==current.breach||old.zero!==current.zero||f.days[0]?.opening!==origin.opening
        };
    };
    const base=check(origin.operating,operating),test=check(origin.alternative,alternative);
    if(base.timing)notes.push("The operating plan has different payment dates or items.");
    else if(base.changed)notes.push("The operating plan changed.");
    if(test.timing)notes.push("The scenario has different payment dates or items.");
    else if(test.changed)notes.push("The live scenario figures changed.");
    return notes;
}
