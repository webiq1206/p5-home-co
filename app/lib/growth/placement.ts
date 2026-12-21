import { normalizePlacementCode } from "../leads/growthAttribution.ts";
export { normalizePlacementCode };

export const PLACEMENT_SOURCES = [
  "jobsite", "truck", "trailer", "usps", "north_end",
  "showroom", "agent", "hoa", "partner", "event", "flyer",
] as const;
export const PLACEMENT_SLUGS = [
  "", "kitchen-remodel", "bathroom-remodel", "home-addition",
  "custom-home", "adu", "custom-cabinets", "handyman",
] as const;

export function isPlacementSource(value: unknown): value is typeof PLACEMENT_SOURCES[number] {
  return PLACEMENT_SOURCES.some(source => source === value);
}
export function isPlacementSlug(value: unknown): value is typeof PLACEMENT_SLUGS[number] {
  return PLACEMENT_SLUGS.some(slug => slug === value);
}

/** Keep the channel consistent with printed artwork and first-touch reporting. */
export function validPair(code: string, source: string): boolean {
  const id = normalizePlacementCode(code);
  if (!id || !isPlacementSource(source)) return false;
  if (/^ys\d+$/.test(id)) return source === "jobsite";
  if (/^tr\d+$/.test(id)) return source === "truck";
  if (/^tl\d+$/.test(id)) return source === "trailer";
  if (id === "m01") return source === "usps";
  if (id === "n01") return source === "north_end";
  if (id === "f01") return source === "showroom";
  if (id === "f02") return source === "agent";
  return true;
}
