/**
 * Analytics for the family chrome. SHARED FILE (lib/family/manifest.json).
 * All events use P5's consent-aware wrapper; a missing or refused tag never
 * stops a visitor reaching the quote form.
 */
import { track } from "../../app/analytics";

export function trackFamilyEvent(name: string, params: Record<string, unknown>): void {
  if (typeof window === "undefined" || !name) return;
  try {
    const safe: Record<string, string | number | boolean> = {};
    for (const [key, value] of Object.entries(params)) {
      if (typeof value === "string" || typeof value === "number" || typeof value === "boolean") safe[key] = value;
    }
    track(name, safe);
  } catch {
    // Analytics never blocks navigation.
  }
}
