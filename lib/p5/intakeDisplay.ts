export const intakeServiceLabel=(value:string)=>({kitchen:'Kitchen remodel',bathroom:'Bathroom remodel',remodel:'Interior remodel','whole-home':'Whole-home remodel',addition:'Home addition','new-construction':'New home','cabinet-product':'Cabinets, supply only','cabinet-install':'Cabinet installation',handyman:'Home repairs',re10:'Inspection repairs',adu:'ADU : team to confirm','change-order':'Change to an existing project',rush:'Urgent work : team to confirm'}[value]||value);
/** How long the request page keeps asking for the real delivery result. */
export const INTAKE_STATUS_POLL_MS=60_000;
const INTAKE_SENT=new Set(['accepted','received','confirmed']);
const INTAKE_SENDING=new Set(['pending','sending','retry']);
/** Customer wording for one delivery channel. No reply-speed promise. */
export function intakeCustomerStatus(status:string):string{
 if(status==='suppressed')return 'Test delivery suppressed';
 if(INTAKE_SENT.has(status))return 'Sent';
 if(status==='not-requested')return 'No email requested';
 if(INTAKE_SENDING.has(status))return 'Sending';
 return 'We will follow up';
}
/** True when another poll will not change what the customer should read. */
export function intakeDeliverySettled(delivery:{customer:string;team:string}):boolean{
 return [delivery.customer,delivery.team].every(status=>!INTAKE_SENDING.has(status));
}
export const intakeContactLabel=(value:string)=>({either:'Email or phone',email:'Email',phone:'Phone'}[value]||value);
const choiceLabels:Record<string,string>={refresh:'Essential','mid-range':'Signature','high-end':'Premium',luxury:'Luxury',standard:'Standard',priority:'Priority',emergency:'Emergency',complex:'Complex',yes:'Yes',no:'No'};
export const intakeChoiceLabel=(field:string,value:string)=>field==='service'?intakeServiceLabel(value):choiceLabels[value]||value.replaceAll('-',' ');
export function intakeSavedAt(value:string):string {
 const date=new Date(value);if(!Number.isFinite(date.getTime()))return value;
 return new Intl.DateTimeFormat('en-US',{timeZone:'UTC',year:'numeric',month:'long',day:'numeric',hour:'numeric',minute:'2-digit',second:'2-digit',fractionalSecondDigits:3,hour12:true}).format(date)+' UTC';
}
