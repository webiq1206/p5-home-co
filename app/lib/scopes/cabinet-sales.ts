/**
 * QuickBooks sales classification only. A product and its included freight
 * remain one line. Never infer a dealer discount, cost or rate from the item.
 */
export type CabinetSale = "Cabinet Product" | "Cabinet Installation" | "Cabinet Freight and Delivery";

export function cabinetSale(service: string, division: string, title: string, supplier = false): CabinetSale | null {
  if (service !== "cabinet-product" && service !== "cabinet-install") return null;
  const group = division.trim().toLowerCase().replace(/\s*[&+]\s*/g, " and ");
  const description = title.trim().replace(/^[^:]{1,60}:\s*/, "");
  // Match a dedicated freight line, never "cabinets including delivery".
  if (/^(?:cabinet )?(?:freight|shipping|delivery)(?: and delivery)?$/.test(group) ||
      /^(?:cabinet )?(?:freight|shipping|delivery)(?: and delivery)?(?: (?:fee|charge|only|to site))?[.]?$/i.test(description)) {
    return "Cabinet Freight and Delivery";
  }
  if (/^(?:cabinet )?install(?:ation)?$/.test(group)) return "Cabinet Installation";
  if (/^(?:(?:cabinet|cabinets) )?product(?: only)?$/.test(group)) return "Cabinet Product";
  if (!/^(?:12|cabinets?|cabinetry|casework)$/.test(group) &&
      !(/^other project work$/.test(group) && /\b(?:cabinetry|cabinets?|vanit(?:y|ies))\b/i.test(description))) return null;
  const work = description.replace(/\b(?:no|without|excludes?) (?:cabinet )?install(?:ation)?\b/gi, "");
  if (/\binstall(?:ed|ing|ation|s)?\b/i.test(work)) return "Cabinet Installation";
  if (service === "cabinet-product" || supplier || /\b(?:supply|product|material[s]?) only\b/i.test(work)) return "Cabinet Product";
  return "Cabinet Installation";
}
