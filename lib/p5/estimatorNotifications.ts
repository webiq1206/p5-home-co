/** A [QA] or SYNTHETIC QA name marks a test. It is not a spam classifier. */
export const SYNTHETIC_QA_NAME=/^(?:\[QA\](?:\s|$)|SYNTHETIC\s+QA\b)/i;
export function isSyntheticQaName(value:unknown):boolean{
 return typeof value==='string'&&SYNTHETIC_QA_NAME.test(value.trim());
}
/** Reserved test mailbox. A customer confirmation to this domain is not sent.
 * Any other address, including a [QA] name at a real mailbox, is sent. */
export function reservedTestEmail(email:unknown):boolean{
 return typeof email==='string'&&email.trim().toLowerCase().endsWith('@example.invalid');
}
/** True for a [QA] or SYNTHETIC QA name on a priced estimate.
 * The operator harness (qaOperationContext) and forwardEstimateToP5 still use it
 * to send nothing. A live [QA] request does not: the team email and the HubSpot
 * lead go out, and only a @example.invalid customer confirmation is skipped.
 * This is not a spam or lead-quality classifier, and never reclassifies an already sent receipt. */
export function suppressSyntheticEstimateNotifications(record:any):boolean{
 return [record?.contact?.name,record?.customer?.issue?.projectName,record?.scope?.answers?.projectName]
  .some(isSyntheticQaName);
}
