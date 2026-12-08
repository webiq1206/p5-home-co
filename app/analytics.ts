"use client";

import { googleAdsDestinationId, googleAdsLeadLabel } from "./site.ts";
import { hasOptionalTrackingConsent } from "./lib/optionalTrackingConsent.ts";
import { isPrivatePath } from "./lib/privacy.ts";

// Thin wrapper so components never touch gtag directly and nothing breaks
// when the tag is absent, which is the case in development.
type GtagParams = Record<string, string | number | boolean>;

declare global {
  interface Window {
    gtag?: (...args: unknown[]) => void;
    dataLayer?: unknown[][];
    fbq?: (...args: unknown[]) => void;
  }
}

export function track(event: string, params?: GtagParams) {
  if (typeof window === "undefined") return;
  if (!hasOptionalTrackingConsent() || isPrivatePath(window.location.pathname || "/")) return;
  const safeParams = params ? { ...params } : undefined;
  if (typeof window.gtag !== "function") {
    window.dataLayer = window.dataLayer || [];
    window.gtag = (...args) => {
      window.dataLayer!.push(args);
    };
  }
  const referrer = (() => {
    try {
      return document.referrer ? new URL(document.referrer).origin : "";
    } catch {
      return "";
    }
  })();
  window.gtag("set", {
    page_location: `${window.location.origin}${window.location.pathname || "/"}`,
    page_referrer: referrer,
  });
  window.gtag("event", event, safeParams);
}

/**
 * Meta pixel event. A no-op unless app/MetaPixel.tsx has started the pixel,
 * which it never does without NEXT_PUBLIC_META_PIXEL_ID, outside production,
 * on a private path or in the framed estimator. Params are a category at most:
 * never a name, email, phone number or address.
 */
export function trackMetaEvent(event: "Lead" | "PageView", params?: { content_category: string }) {
  if (typeof window === "undefined" || !hasOptionalTrackingConsent() || isPrivatePath(window.location.pathname || "/") || typeof window.fbq !== "function") return;
  try {
    if (params) window.fbq("track", event, params);
    else window.fbq("track", event);
  } catch {
    // Analytics must never break the page that called it.
  }
}

/**
 * The one accepted-lead signal, called only after the API created a lead:
 * GA4 generate_lead, the native Google Ads conversion and the Meta Lead event.
 * This is the only place a Meta Lead is sent.
 */
const leadEventsSent = new Set<string>();

function claimAcceptedLead(key: string): boolean {
  if (leadEventsSent.has(key)) return false;
  try {
    const storageKey = `p5_accepted_lead:${key}`;
    if (window.localStorage.getItem(storageKey) === "1") {
      leadEventsSent.add(key);
      return false;
    }
    window.localStorage.setItem(storageKey, "1");
  } catch {
    // Per-page deduplication remains active.
  }
  leadEventsSent.add(key);
  return true;
}

export function trackAcceptedInquiry(
  form: "quote_landing_page" | "instant_estimator" = "quote_landing_page",
  dedupeKey?: string,
) {
  if (!hasOptionalTrackingConsent()) return false;
  if (dedupeKey && !claimAcceptedLead(dedupeKey)) return false;
  track("generate_lead", { form });
  track("conversion", { send_to: `${googleAdsDestinationId}/${googleAdsLeadLabel}` });
  trackMetaEvent("Lead", { content_category: form });
  return true;
}
