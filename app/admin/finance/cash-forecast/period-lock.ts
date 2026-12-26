import type {Book, Scenario} from "./model.ts";
import {day} from "./model.ts";

// No server imports. Both the draft warning and the transactional guard use
// the same comparison. Compare old AND new dates to catch deletions, shifts
// across the boundary and edits submitted through restore or batch actions.
type Row = { [field:string]: unknown };
type Check = {value:string; dates:string[]; through?:string};
function protectedInputs(book: Book, first: string) {
  const inputs = new Map<string,Check>();
  function record(key:string, row:Row, starts:(string|undefined)[], through?:string){
    const dates = starts.filter((x):x is string=>!!x&&x<first);
    if (!dates.length) return;
    const value = JSON.stringify(Object.fromEntries(
      Object.entries(row).filter(([,x])=>x!==undefined).sort(([a],[b])=>a.localeCompare(b))
    ));
    inputs.set(key,{value,dates,through});
  }
  function scenario(s:Scenario) {
    const prefix=s.id+"/";
    const entries=new Map([...book.base.entries,...s.entries].map(e=>[e.id,e.date]));
    const until=(value?:string)=>!value||value>=first?day(first,-1):value;
    for(const e of s.entries){
      // A new end in the open period changes only the future occurrences.
      const end=e.repeat==="Once"?e.date:until(e.end);
      record(prefix+"entry/"+e.id,{...e,end},[e.date],end);
    }
    for(const c of s.changes){
      const scheduled=c.id.match(/(?:^|[@:])(\d{4}-\d{2}-\d{2})$/)?.[1]??entries.get(c.id);
      record(prefix+"override/"+c.id,{...c},[c.date,scheduled]);
    }
    // A future finish can change without rewriting a closed start date.
    function phase(id:string,start?:string,finish?:string){
      record(prefix+id+"/start",{start},[start]);
      record(prefix+id+"/finish",{finish},[finish]);
    }
    for(const a of s.dates??[]) phase("dates/"+a.job,a.start,a.finish);
    for(const t of s.trialJobs??[]) record(prefix+"trial/"+t.id,{...t},[t.start,t.finish,t.collect]);
    for(const d of s.drawDates??[]) record(prefix+"draw/"+d.id,{...d},[d.ready,d.submitted]);
    for(const a of s.allocations??[]) {
      // Rates change the remaining budget only. The previous allocation is
      // captured at close. Backdating a phase still needs a reopen.
      phase("phase/"+a.job+"/"+a.phase,a.start,a.finish);
    }
    for (const [kind,rows] of [["expenses",s.expenses],["pay",s.paySplits],["caps",s.reservePlan?.caps]] as const){
      const counts=new Map<string,number>();
      for(const row of rows??[]){
        const start="from" in row?row.from:row.date;
        // The most recent matching rule wins. Changing the relative order
        // of overlapping overrides can otherwise rewrite a closed period.
        if(start>=first)continue;
        const key=prefix+kind+"/"+("id" in row?row.id:"");
        const count=(counts.get(key)??0)+1;
        counts.set(key,count);
        if("from" in row){
          const to=until(row.to);
          record(key+"/"+count,{...row,to},[start],to);
        } else {
          const end=until(row.end);
          record(key+"/"+count,{...row,end},[start],end);
        }
      }
    }
  }
  scenario(book.base);
  for(const s of book.cases)scenario(s);
  for(const t of book.taxLinks??[])record("tax/"+t.id,{...t},[t.date]);
  const b=book.budget;
  if(b){
    record("budget",{start:b.start,monthly:b.monthly.map(r=>[r.kind,r.amount]),annualFuel:b.annualFuel},[b.start],day(first,-1));
    record("payday",{date:b.payday,rate:b.annual,year:b.payYear,frequency:b.payFrequency},[b.payday],day(first,-1));
    record("advertising",{date:b.advertising},[b.advertising]);
  }
  return inputs;
}

export function lockedChange(before:Book,after:Book,currentMonth:string,reopened:ReadonlySet<string>=new Set()){
  const first=currentMonth.slice(0,7)+"-01";
  const old=protectedInputs(before,first), next=protectedInputs(after,first);
  for(const [a,b] of [[old,next],[next,old]] as const){
    for(const [key,row] of a){
      if(b.get(key)?.value===row.value)continue;
      for(const date of row.dates){
        // A retroactive change to a series may affect several closed months.
        let y=Number(date.slice(0,4)), m=Number(date.slice(5,7));
        for(;;){
          const value=String(y).padStart(4,"0")+"-"+String(m).padStart(2,"0");
          if(value>(row.through??date).slice(0,7)||value>=first.slice(0,7))break;
          if(!reopened.has(value))return value+" is closed. Start a new rule this month or have an administrator reopen the affected period in Month history.";
          if(++m>12){m=1;y++}
        }
      }
    }
  }
}
