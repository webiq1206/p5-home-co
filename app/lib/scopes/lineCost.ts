import type { EstimateLine } from "./types.ts";

/**
 * How an internal line's margin is labeled.
 * Project management, administration and accounting stay at $0 direct cost
 * because that salary sits in overhead. That is not a 100% margin.
 * A null cost is unknown, never zero.
 */
export function internalMarginLabel(line: Pick<EstimateLine, "basis" | "cost" | "price">): "in overhead" | "unknown" | "-" | "figure" {
  if (line.basis === "project-service") return "in overhead";
  if (line.cost === null) return "unknown";
  if (line.price <= 0) return "-";
  return "figure";
}
