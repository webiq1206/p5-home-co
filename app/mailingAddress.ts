/** Correspondence only. Enable after Davinci confirms activation and the delivery line.
 * Keep this separate from the service-area profile, map and business schema. */
export const MAILING_ADDRESS_ACTIVE = false;
export const MAILING_STREET = MAILING_ADDRESS_ACTIVE ? "800 W Main Street, Suite 1460" : "";
