/**
 * This site's own additions to the shared estimator emails.
 *
 * The shared email builders (estimateEmail.ts, intakeEmail.ts) are the same file on every
 * site. What one site adds to a customer email lives here, in a file each site owns
 * (BRAND_OWNED in scripts/p5-sync.mjs), so a sync never removes it and never spreads one
 * site's wording to another. Every member is optional: leave one out and the shared email
 * is sent as it stands.
 *
 * P5 Home Co adds nothing to these two emails.
 */
export interface BrandEmailBlock {html:string;text:string}
export interface BrandEmail {
  /** The opening line of the customer estimate email, for a known first name. */
  greeting?:(firstName:string)=>string;
  /** Replaces the "View or update your estimate online" button, and usually carries it as its second action. */
  estimateAction?:(input:{link:string;accent:string})=>BrandEmailBlock|null;
  /** The closing paragraph of the customer estimate email. */
  estimatePostscript?:(input:{color:string})=>BrandEmailBlock|null;
  /** Sits under "What happens next" in the customer's copy of a project request. Never in the team's copy. */
  requestSchedule?:(input:{accent:string})=>BrandEmailBlock|null;
}
export const BRAND_EMAIL:BrandEmail={};
