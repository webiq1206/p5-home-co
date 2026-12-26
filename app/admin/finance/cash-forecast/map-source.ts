// This read-only adapter never creates a customer, changes a plan or posts a
// transaction. Only dated planning rows and the inputs for comparison leave it.
export type MoneyMapSource={
  readAt:string;
  months:{date:string;opening:number;incoming:number;outgoing:number;closing:number;low:number}[];
  reserve:{minimum:number;lookAhead:number;goal:number;tax:number;operating:number};
  jobs:{name:string;key:string;start:string;price:number;margin:number|null;labor:number;fixed:number|null}[];
  expenses:{label:string;amount:number;from:string;to:string;day:number|null;category:string;job:string}[];
  entries:{date:string;job:string;category:string;label:string;key:string;incoming:number;outgoing:number}[];
};

export const sourceRanges=[
  "'Money Map'!A2:G45","'Reserve Plan'!A2:F3","'Projects'!B6:U115",
  "'Expenses'!A6:G66","'Entries'!B6:N4760"
] as const;

const blank=(v:unknown)=>v==null||v==="";
function check(ok:unknown):asserts ok {if(!ok)throw Error("Check the Money Map structure.")}
function text(v:unknown){
  if(blank(v))return "";
  check(typeof v==="string"||typeof v==="number");
  const s=String(v).trim();
  check(s.length<=500&&!/^#(REF!|N\/A|VALUE!|DIV\/0!|NAME\?|NUM!|ERROR!)/.test(s));
  return s;
}
function number(v:unknown){
  check(typeof v==="number"&&Number.isFinite(v));
  return v;
}
function cents(v:unknown){
  const amount=Math.round(number(v)*100);
  check(Number.isSafeInteger(amount));
  return amount;
}
function date(v:unknown){
  if(blank(v))return "";
  const day=number(v);
  check(Number.isInteger(day)&&day>=36526&&day<73416);
  return new Date(Date.UTC(1899,11,30)+day*86400000).toISOString().slice(0,10);
}
function header(row:unknown[],labels:Record<number,string>){
  for(const [i,label] of Object.entries(labels))check(text(row[Number(i)]).toLowerCase()===label);
}

export function parseMoneyMap(ranges:unknown[][][],readAt:string):MoneyMapSource{
  check(ranges.length===sourceRanges.length&&ranges.every(r=>Array.isArray(r)&&r.every(Array.isArray)));
  const [cash,settings,projects,costs,events]=ranges;
  header(cash[0],{0:"period",1:"opening cash",2:"money in",3:"low outside reserves",4:"money out",6:"closing cash"});
  header(settings[0],{0:"cash minimum",2:"look ahead",4:"savings goal"});
  header(settings[1],{0:"tax savings at start",2:"operating savings at start"});
  header(projects[0],{0:"job or phase",1:"start / first draw",2:"full job price",3:"profit margin",4:"p5 labor income",5:"fixed cost override",19:"quickbooks / p5 id"});
  header(costs[0],{0:"recurring expense",1:"monthly $",2:"first month",3:"last month",4:"bill day",5:"category",6:"job (optional)"});
  header(events[0],{0:"date",1:"job or company",2:"category",3:"description",5:"include",6:"cash in",7:"cash out",8:"entry check",10:"quickbooks key",12:"closed month"});
  const reserve={minimum:cents(settings[0][1]),lookAhead:number(settings[0][3]),goal:cents(settings[0][5]),
    tax:cents(settings[1][1]),operating:cents(settings[1][3])};
  check(Number.isInteger(reserve.lookAhead)&&reserve.lookAhead>0&&Object.values(reserve).every(n=>n>=0));
  const result:MoneyMapSource={readAt,months:[],jobs:[],entries:[],expenses:[],reserve};
  for(const r of cash.slice(4)){
    if(blank(r[0])||typeof r[0]==="string"&&/^\d{4} total$/i.test(r[0].trim()))continue;
    const next={date:date(r[0]),opening:cents(r[1]),incoming:cents(r[2]),low:cents(r[3]),outgoing:Math.abs(cents(r[4])),closing:cents(r[6])};
    check(next.incoming>=0&&Math.abs(next.opening+next.incoming-next.outgoing-next.closing)<=1);
    const prior=result.months.at(-1);
    if(prior){
      const start=new Date(prior.date.slice(0,7)+"-01T00:00:00Z");
      start.setUTCMonth(start.getUTCMonth()+1);
      check(start.toISOString().slice(0,10)===next.date&&Math.abs(next.opening-prior.closing)<=1);
    }
    result.months.push(next);
  }
  check(result.months.length===(result.months[0]?.date.endsWith("-01")?36:37));
  for(const r of projects.slice(1)){
    if(blank(r[0])||blank(r[2]))continue;
    const margin=blank(r[3])?null:Math.round(number(r[3])*10000000000)/100000000;
    result.jobs.push({name:text(r[0]),start:r[1]==="Paid earlier"?"":date(r[1]),price:cents(r[2]),margin,labor:cents(r[4]),
      fixed:blank(r[5])?null:cents(r[5]),key:text(r[19])});
  }
  for(const r of costs.slice(1)){
    if(blank(r[0])||blank(r[1]))continue;
    const day=blank(r[4])?null:number(r[4]);
    check(day===null||Number.isInteger(day)&&day>=1&&day<=31);
    result.expenses.push({label:text(r[0]),amount:cents(r[1]),from:date(r[2]),to:date(r[3]),
      day,category:text(r[5]),job:text(r[6])});
  }
  for(const r of events.slice(1)){
    // Daily totals are calculated in the workbook. Never add the budget,
    // override or linked amount a second time, or include a closed actual.
    if(blank(r[0])||!/^yes$/i.test(text(r[5]))||!/^in plan$/i.test(text(r[8])))continue;
    if(!blank(r[12])&&r[12]!==false&&r[12]!==0&&!/^(no|open)$/i.test(text(r[12])))continue;
    if(/\b(posted|superseded)\b/i.test(text(r[11])))continue;
    const incoming=blank(r[6])?0:cents(r[6]),outgoing=blank(r[7])?0:Math.abs(cents(r[7]));
    check(incoming>=0&&!(incoming&&outgoing));
    if(incoming||outgoing)result.entries.push({date:date(r[0]),job:text(r[1]),category:text(r[2]),label:text(r[3]),key:text(r[10]),incoming,outgoing});
  }
  return result;
}
