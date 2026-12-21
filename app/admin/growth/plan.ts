import { REPORT_CHANNELS } from "../../lib/leads/growthAttribution.ts";
import { LEAD_SOURCES } from "../../lib/leads/types.ts";

export const tasks = [
  { key:"agents", label:"Ask agents for introductions", target:5, owner:"Jared", day:1,
    help:"Offer to price three pre-listing repairs from photos. Count individual introductions, not messages sent." },
  { key:"contractors", label:"Connect with contractors", target:5, owner:"Jared", day:2,
    help:"Ask which small jobs they pass on. Offer cabinet installation or repairs. Get permission before a customer introduction." },
  { key:"neighborhoods", label:"Ask about neighborhood access", target:5, owner:"Jared", day:2,
    help:"Try an HOA newsletter, a community event or a pantry planning guide. Log approved placements separately." },
  { key:"showrooms", label:"Meet suppliers and designers", target:3, owner:"Jared", day:3,
    help:"Ask an appliance showroom about a cabinet-fit Q&A. Include a builder, property manager or designer." },
  { key:"local", label:"Answer community requests", target:10, owner:"Jared", day:4,
    help:"Check Nextdoor, Facebook groups and Reddit where business replies are welcome. Disclose P5. Skip unsolicited messages and service listings on Marketplace." },
  { key:"posts", label:"Verify three original posts", target:3, owner:"Jared", day:4,
    help:"Check the existing social schedule. Count each idea once after Facebook and Instagram are both confirmed. Avoid duplicate posts." },
  { key:"proof", label:"Share one approved project", target:1, owner:"Nick", day:4,
    help:"Request an honest review at closeout. With permission, add a project photo to the business profile or website. No private details." },
  { key:"review", label:"Decide what to repeat", target:1, owner:"Both", day:4,
    help:"Compare held visits, wins and projected profit. Check production capacity. Record a decision, owner and date." },
] as const;
export const owners = ["Nick","Jared","Both"] as const;
export const choices = [
  ["m01","usps","kitchen-remodel","Kitchen mailer"],
  ["n01","north_end","kitchen-remodel","North End News"],
  ["f01","showroom","custom-cabinets","Showroom checklist"],
  ["f02","agent","handyman","Agent checklist"],
  ["ys001","jobsite","","Jobsite sign 1"],
  ["tr001","truck","","Truck 1"], ["tr002","truck","","Truck 2"], ["tl001","trailer","","Trailer 1"],
] as const;
export const names: Record<string,string> = {
  usps:"USPS", north_end:"North End News", showroom:"Showroom", agent:"Agent", jobsite:"Jobsite",
  truck:"Truck", trailer:"Trailer", partner:"Partner", event:"Event", hoa:"HOA", flyer:"Flyer",
};
export const channels = [...new Set([...REPORT_CHANNELS, ...LEAD_SOURCES, ...Object.values(names), "Unknown","Print"])];
export function dayPlus(iso:string, delta:number) {
  const d = new Date(iso + "T12:00:00Z");
  d.setUTCDate(d.getUTCDate()+delta);
  return d.toISOString().slice(0,10);
}
export function isDate(value:string){
  return /^20\d\d-\d{2}-\d{2}$/.test(value) && Number.isFinite(Date.parse(value)) && dayPlus(value,0)===value;
}
export function mondayOf(iso:string){return dayPlus(iso,-((new Date(iso).getUTCDay()+6)%7));}
export function countedCost(spendCents:number,minutes:number,rateCents:number) {
  return spendCents + Math.round(minutes*rateCents/60);
}
export function unitCost(totalCents:number|null,count:number){
  return totalCents===null || !count ? null : totalCents / (count*100);
}
export function price(v:string,max=1000000){
  if(!/^\d{1,7}(?:\.\d{1,2})?$/.test(v)||Number(v)>max) return null;
  return Math.round(Number(v)*100);
}
export function whole(v:string,max:number){
  return /^\d+$/.test(v)&&Number(v)<=max ? Number(v) : null;
}
export type WeekEntry={ item:string; progress:number; owner_name:string; note:string; revision:number };
export type Effort={channel:string;code:string;spend_cents:number;minutes:number;rate_cents:number;revision:number};
export type Placement={code:string; source:string; slug:string; label:string; owner_name:string; active:boolean; started:string|null; review_on:string; revision:number; opens:number};
export const keyOf=(channel:string,code:string|null)=> JSON.stringify([channel,code||null]);
export const destinations:Record<string,string>={"":"All services","kitchen-remodel":"Kitchen","bathroom-remodel":"Bathroom","home-addition":"Addition","custom-home":"New home","adu":"ADU","custom-cabinets":"Cabinets","handyman":"Repairs"};
