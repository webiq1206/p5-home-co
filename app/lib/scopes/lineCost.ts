import type { EstimateLine } from "./types.ts";

/**
 * How an internal line's margin is labeled.
 * Project management, administration and accounting carry what an owner hour costs
 * (owner, 8 December 2026), so they show a figure like any other line. An estimate priced
 * before that kept them at $0 because the salary sat in overhead: that is not a 100% margin,
 * and it still reads "in overhead". A null cost is unknown, never zero.
 */
export function internalMarginLabel(line: Pick<EstimateLine, "basis" | "cost" | "price">): "in overhead" | "unknown" | "-" | "figure" {
  if (line.basis === "project-service" && !((line.cost ?? 0) > 0)) return "in overhead";
  if (line.cost === null) return "unknown";
  if (line.price <= 0) return "-";
  return "figure";
}
