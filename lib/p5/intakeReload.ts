import type {IntakeReceipt} from './intakeContract.ts';

/** A saved intake receipt is the confirmation screen.
 * Local step, a dirty device copy, and the review form do not reopen it. */
export function intakeReloadScreen(receipt:Pick<IntakeReceipt,'revision'>|null|undefined):'confirmation'|'draft'{
 return receipt&&Number.isInteger(receipt.revision)&&receipt.revision>=1?'confirmation':'draft';
}

/** Keep the submitted request on screen after a reload. Dirty local edits are not a new request. */
export function applyIntakeReload<T extends {step:number;dirty?:boolean}>(local:T,receipt:Pick<IntakeReceipt,'revision'>|null|undefined):T{
 if(intakeReloadScreen(receipt)!=='confirmation')return local;
 return {...local,step:3,dirty:false};
}
