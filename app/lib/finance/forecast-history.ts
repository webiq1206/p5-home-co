/** Cash in integer cents. A point compares the same Boise calendar boundary
 * on both sides. The bank is the QuickBooks book balance observed by the
 * first fresh scan that day, not the cleared balance from a bank statement. */
export const horizons=[7,28,91] as const;
export type HistoryPoint={days:number;date:string;expected:number};
export type HistorySample={asOf:string;opening:number;points:HistoryPoint[]};
export type ForecastComparison=HistoryPoint & {asOf:string;observed:number|null};
type Source={today:string;connected:boolean;fresh:boolean;sync:string;bank:number;accounts:{balance:number}[]};
type Opening={date:string;opening:number};
const civilDay=(s:string,n:number)=>{
    const stamp=Date.parse(s+"T00:00:00Z");
    return Number.isFinite(stamp)?new Date(stamp+n*86_400_000).toISOString().slice(0,10):"";
};
const valid=(s:string)=>/^\d{4}-\d{2}-\d{2}$/.test(s)&&civilDay(s,0)===s;

export function historySample(source:Source,days:Opening[]):HistorySample|undefined {
    const asOf=source.today;
    if(!source.connected||!source.fresh||!source.accounts.length||!valid(asOf)||
        !Number.isSafeInteger(source.bank)||source.bank!==days[0]?.opening||asOf!==days[0]?.date||
        source.accounts.some(a=>!Number.isSafeInteger(a.balance))||
        source.accounts.reduce((n,a)=>n+a.balance,0)!==source.bank)return;
    // A still-fresh sync from the previous evening must never be counted
    // again as a second observed day just after midnight.
    if(!Number.isFinite(Date.parse(source.sync)))return;
    const synced=new Intl.DateTimeFormat("en-CA",{timeZone:"America/Boise",year:"numeric",month:"2-digit",day:"2-digit"}).format(new Date(source.sync));
    if(synced!==asOf)return;
    const byDate=new Map(days.map(row=>[row.date,row.opening]));
    const points:HistoryPoint[]=[];
    for(const n of horizons){
        const date=civilDay(asOf,n),expected=byDate.get(date);
        if(expected!==undefined&&Number.isSafeInteger(expected))points.push({days:n,date,expected});
    }
    return {asOf,opening:source.bank,points};
}

/** Input is in audit order, oldest first. Freeze the first fresh observation
 * and original projection each day even if someone reruns a sync later.
 * Never approximate a missing day with an adjacent day's book balance. */
export function compareHistory(samples:HistorySample[]):ForecastComparison[]{
    const first=new Map<string,HistorySample>();
    for(const s of samples){
        if(valid(s.asOf)&&Number.isSafeInteger(s.opening)&&!first.has(s.asOf))first.set(s.asOf,s);
    }
    const rows:ForecastComparison[]=[];
    for(const {asOf,points} of first.values()){
        for(const n of horizons){
            const date=civilDay(asOf,n);
            const matching=points.filter(p=>p.days===n&&p.date===date);
            if(matching.length!==1||!Number.isSafeInteger(matching[0].expected))continue;
            rows.push({asOf,days:n,date,expected:matching[0].expected,observed:first.get(date)?.opening??null});
        }
    }
    return rows.sort((a,b)=>b.asOf.localeCompare(a.asOf)||a.days-b.days);
}
