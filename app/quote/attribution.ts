"use client";

import {
  captureAttribution as captureSharedAttribution,
  inferLeadSource,
  mergeAttribution,
  storedAttribution as readSharedAttribution,
  type Attribution,
} from "../../lib/p5/browserAttribution.ts";
import { hasOptionalTrackingConsent } from "../lib/optionalTrackingConsent.ts";

const KEYS = new Set([
  "gclid", "gbraid", "wbraid", "fbclid",
  "utm_source", "utm_medium", "utm_campaign", "utm_term", "utm_content",
  "landing_page", "referrer",
]);

function safeValue(key: string, value: unknown): string | null {
  if (typeof value !== "string" || value.length > 500) return null;
  if (key === "landing_page") {
    try {
      const parsed = new URL(value, "https://p5homeco.com");
      const query = new URLSearchParams();
      for (const campaign of KEYS) {
        if (!campaign.startsWith("utm_") && !["gclid", "gbraid", "wbraid", "fbclid"].includes(campaign)) continue;
        const candidate = parsed.searchParams.get(campaign);
        if (candidate && candidate.length <= 300 && /^[A-Za-z0-9._~:-]+$/.test(candidate)) query.set(campaign, candidate);
      }
      return `${parsed.pathname}${query.size ? `?${query.toString()}` : ""}`;
    } catch {
      return null;
    }
  }
  if (key === "referrer") {
    try {
      const parsed = new URL(value);
      return /^https?:$/.test(parsed.protocol) ? parsed.origin : null;
    } catch {
      return null;
    }
  }
  const name = key.startsWith("first_") ? key.slice(6) : key;
  if (!KEYS.has(name) || /[@\r\n]/.test(value) || /^\+?[\d\s().-]{7,}$/.test(value)) return null;
  return /^[A-Za-z0-9._~:-]{1,300}$/.test(value) ? value : null;
}

function sanitize(value: Attribution): Attribution {
  const result: Attribution = {};
  for (const [key, raw] of Object.entries(value)) {
    const clean = safeValue(key, raw);
    if (clean !== null) result[key] = clean;
  }
  return result;
}

export function captureAttribution(): Attribution {
  if (!hasOptionalTrackingConsent()) return {};
  const safe = sanitize(captureSharedAttribution());
  try {
    sessionStorage.setItem("p5.quote-attribution.v1", JSON.stringify(safe));
  } catch {
    // Consent and attribution storage are optional; they never block an inquiry.
  }
  return safe;
}

export function storedAttribution(): Attribution {
  if (!hasOptionalTrackingConsent()) return {};
  return sanitize(readSharedAttribution());
}

export { inferLeadSource, mergeAttribution, type Attribution };
