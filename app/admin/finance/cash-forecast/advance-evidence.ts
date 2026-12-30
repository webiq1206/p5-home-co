import {z} from "zod";

// Server only. Receipt evidence may explain a paid draw. It never creates a
// cash movement or changes what the customer owes, earned revenue or a hold.
type Account={qbo_id:string;acct_num:string|null;account_type:string;sub_type:string|null;liability:boolean};
type Project={job:number;customer:string;project:string};
type Row={txn_type:string;qbo_id:string;posted:string;total:string;customer_qbo_id:string|null;advance_raw:unknown};
export type AdvanceEvidence={job:number;date:string;amount:number};
const id=z.string().regex(/^[1-9]\d*$/);
const ref=z.object({value:id});
const none=z.array(z.unknown()).length(0).optional();
const party=z.object({Type:z.string().optional(),type:z.string().optional(),
    EntityRef:ref.optional(),value:id.optional()});
const detail=z.object({ProjectRef:ref.optional(),CustomerRef:ref.optional(),LinkedTxn:none});
const line=z.object({
    ProjectRef:ref.optional(),CustomerRef:ref.optional(),
    Id:z.string().regex(/^\d+$/).optional(),Amount:z.number().positive(),DetailType:z.string(),LinkedTxn:none,
    SalesItemLineDetail:detail.extend({ItemRef:ref,ItemAccountRef:ref}).optional(),
    DepositLineDetail:detail.extend({AccountRef:ref,Entity:party.optional()}).optional()
});
const receipt=z.object({
    Id:id,TxnDate:z.iso.date(),TotalAmt:z.number().positive(),LinkedTxn:none,
    TxnStatus:z.string().optional(),status:z.string().optional(),Balance:z.literal(0).optional(),
    CurrencyRef:z.object({value:z.literal("USD")}).optional(),DepositToAccountRef:ref,
    CustomerRef:ref.optional(),ProjectRef:ref.optional(),
    Line:z.array(line).min(1).max(2)
});

export function advanceEvidence(accounts:Account[],rows:Row[],projects:Project[]):AdvanceEvidence[] {
    // These are active chart numbers. Resolve them to QBO IDs every time.
    const banks=accounts.filter(a=>a.acct_num==="1010");
    const holds=accounts.filter(a=>a.acct_num==="2100");
    if(banks.length!==1||banks[0].account_type!=="Bank"||banks[0].sub_type==="UndepositedFunds"||
       holds.length!==1||!holds[0].liability||holds[0].account_type!=="Other Current Liability")return [];
    const matches:AdvanceEvidence[]=[];
    const advances=rows.filter(r=>r.txn_type==="SalesReceipt"||r.txn_type==="Deposit");
    const ids=new Map<string,number>();
    for(const row of advances)ids.set(row.qbo_id,(ids.get(row.qbo_id)??0)+1);
    for(const row of advances) {
        const sale=row.txn_type==="SalesReceipt";
        if(ids.get(row.qbo_id)!==1)continue;
        const r=receipt.safeParse(row.advance_raw).data;
        if(!r||r.Id!==row.qbo_id||r.TxnDate!==row.posted||Number(row.total)!==r.TotalAmt||
           r.DepositToAccountRef.value!==banks[0].qbo_id||
           [r.TxnStatus,r.status].some(t=>t&&/void|delet|cancel|revers/i.test(t)))continue;
        const [item,subtotal]=r.Line;
        // One whole advance only. Exclude split deposits, discounts, transfers,
        // taxes, grouped payments and linked sales. A subtotal adds no money.
        if(!item.Id||item.Amount!==r.TotalAmt||subtotal&&(subtotal.DetailType!=="SubTotalLineDetail"||
           subtotal.Amount!==r.TotalAmt||subtotal.DepositLineDetail||subtotal.SalesItemLineDetail))continue;
        const amount=Math.round(item.Amount*100);
        if(!Number.isSafeInteger(amount)||amount<=0||Math.abs(amount-item.Amount*100)>0.00001)continue;
        const s=item.SalesItemLineDetail,d=item.DepositLineDetail;
        if(sale?(item.DetailType!=="SalesItemLineDetail"||d||s?.ItemAccountRef.value!==holds[0].qbo_id||
                  !r.CustomerRef||!r.ProjectRef||row.customer_qbo_id!==r.CustomerRef.value)
               :(item.DetailType!=="DepositLineDetail"||s||d?.AccountRef.value!==holds[0].qbo_id))continue;
        const entity=d?.Entity;
        if(entity&&(!(entity.Type||entity.type)||[entity.Type,entity.type].some(t=>t!==undefined&&t.toLowerCase()!=="customer")||
           !(entity.value||entity.EntityRef)))continue;
        const customer=sale?r.CustomerRef?.value:d?.CustomerRef?.value??entity?.EntityRef?.value??entity?.value;
        if(!customer||[row.customer_qbo_id,r.CustomerRef?.value,item.CustomerRef?.value,s?.CustomerRef?.value,entity?.value,entity?.EntityRef?.value]
            .some(c=>c!=null&&c!==customer))continue;
        const links=projects.filter(p=>p.customer===customer);
        if(links.length!==1||!links[0].project||projects.filter(p=>p.job===links[0].job).length!==1||
           projects.filter(p=>p.project===links[0].project).length!==1||
           [r.ProjectRef,item.ProjectRef,s?.ProjectRef,d?.ProjectRef].some(p=>p&&p.value!==links[0].project))continue;
        // A same-day or later refund may reverse all or part of this advance.
        // A refund with no customer also needs review before clearing the warning.
        if(rows.some(x=>x.txn_type==="RefundReceipt"&&x.posted>=r.TxnDate&&
            (!x.customer_qbo_id||x.customer_qbo_id===customer)))continue;
        matches.push({job:links[0].job,date:r.TxnDate,amount});
    }
    // Never choose among duplicate IDs, two standalone advances or both
    // representations of the same receipt. Leave the existing warning.
    return matches.filter(m=>matches.filter(x=>x.job===m.job).length===1);
}
