"use client";

/**
 * Privacy-safe campaign context kept for the duration of a visit. Only known
 * acquisition parameters are retained; form fields, arbitrary query strings,
 * and fragments never enter analytics or the intake payload.
 */
export type Attribution = Record<string, string>;

const STORAGE_KEY = "p5.quote-attribution.v1";
const KEYS = ["gclid", "gbraid", "wbraid", "fbclid", "utm_source", "utm_medium", "utm_campaign", "utm_term", "utm_content"] as const;

/** All five sites use the same estimator. A missing choice never grants advertising storage. */
export function campaignStorageAllowed(): boolean {
  if (typeof window === "undefined") return false;
  const nav = typeof navigator === "undefined" ? undefined : navigator as Navigator & {globalPrivacyControl?: boolean};
  if (nav?.globalPrivacyControl || nav?.webdriver || nav?.doNotTrack === "1") return false;
  const w = window as unknown as {
    p5Consent?: {ad_storage?:string; ad_user_data?:string; gpc?:boolean};
    p5ConsentResolved?: boolean; __BRC_TRACKING_TEST_MODE__?: boolean;
    __BRC_TRACKING_CONSENT__?: {advertising?:boolean};
  };
  if (w.__BRC_TRACKING_TEST_MODE__ || w.p5ConsentResolved === false || w.p5Consent?.gpc) return false;
  try { if (window.sessionStorage?.getItem("p5_analytics_disabled") === "1") return false; } catch {}
  if (w.__BRC_TRACKING_CONSENT__) return w.__BRC_TRACKING_CONSENT__.advertising === true;
  if (w.p5Consent) return w.p5Consent.ad_storage === "granted" && w.p5Consent.ad_user_data === "granted";
  try {
    const choice = window.localStorage.getItem("p5_optional_tracking_v1");
    if (choice !== null) return choice === "v1.1";
  } catch {}
  try { return document.cookie.split(";").some(c => c.trim() === "p5_optional_tracking=v1.1"); } catch { return false; }
}

function clean(value: string | null): string | null {
  const text = value?.trim().slice(0, 300) ?? "";
  return text && /^[A-Za-z0-9._~:+ -]+$/.test(text) ? text : null;
}

function campaignValues(search: URLSearchParams): Attribution {
  const values: Attribution = {};
  for (const key of KEYS) {
    const value = clean(search.get(key));
    if (value) values[key] = value;
  }
  return values;
}

function landingPath(location: Location, search: URLSearchParams): string {
  const safe = new URLSearchParams();
  for (const key of KEYS) {
    const value = clean(search.get(key));
    if (value) safe.set(key, value);
  }
  const query = safe.toString();
  const path = /@|\d{7,}/.test(location.pathname) ? "/" : location.pathname;
  return `${path}${query ? `?${query}` : ""}`;
}

function externalReferrer(referrer: string, location: Location): string | null {
  try {
    const url = new URL(referrer);
    return url.origin === location.origin ? null : url.origin;
  } catch {
    return null;
  }
}

export function inferLeadSource(context: Attribution): string {
  if (context.fbclid || /^(facebook|fb|instagram|ig|meta|tiktok|linkedin)$/i.test(context.utm_source ?? "") ||
      context.utm_medium?.toLowerCase().includes("social")) return "Social Media";
  if (context.gclid || context.gbraid || context.wbraid ||
      context.first_gclid || context.first_gbraid || context.first_wbraid ||
      ["cpc", "ppc", "paidsearch", "paid_search"].includes(context.utm_medium?.toLowerCase() ?? "")) {
    return "Paid Search";
  }
  return "Organic Website";
}

/** Merge a new meaningful touch while preserving the first acquisition touch. */
export function mergeAttribution(
  previous: Attribution,
  current: Attribution,
): Attribution {
  const first = Object.fromEntries(
    Object.entries(current).filter(([key]) => key.startsWith("first_")),
  ) as Attribution;
  const latest = Object.fromEntries(
    Object.entries(current).filter(([key]) => !key.startsWith("first_")),
  ) as Attribution;
  const hasCampaign = KEYS.some((key) => key in current) || Object.keys(previous).length === 0;
  if (hasCampaign) {
    const preservedFirst = Object.fromEntries(
      Object.entries(previous).filter(([key]) => key.startsWith("first_")),
    ) as Attribution;
    return { ...preservedFirst, ...latest, ...first };
  }
  return {
    ...previous,
    ...first,
  };
}

export function captureAttribution(): Attribution {
  if (!campaignStorageAllowed()) return {};
  const search = new URLSearchParams(window.location.search);
  const currentCampaign = campaignValues(search);
  const current: Attribution = {
    ...currentCampaign,
    landing_page: landingPath(window.location, search),
  };
  const referrer = externalReferrer(document.referrer, window.location);
  if (referrer) current.referrer = referrer;

  const stored = (() => {
    try {
      const quoteStored = JSON.parse(sessionStorage.getItem(STORAGE_KEY) ?? "{}") as Attribution;
      // An ad may land on / or a service page before the prospect opens /quote.
      // The shared live-host bootstrap remembers those earlier campaign details.
      const first = JSON.parse(sessionStorage.getItem("p5_attribution_first_v1") ?? "{}") as Attribution;
      const latest = JSON.parse(sessionStorage.getItem("p5_attribution_latest_v1") ?? "{}") as Attribution;
      const firstFields = Object.fromEntries(
        Object.entries(first).filter(([k, v]) => /^(gclid|gbraid|wbraid|fbclid|utm_|landing_page|referrer)/.test(k) && typeof v === "string")
          .map(([k, v]) => ["first_" + k, v]),
      );
      return { ...latest, ...quoteStored, ...firstFields };
    } catch {
      return {};
    }
  })();
  const first = Object.keys(stored).length
    ? {}
    : Object.fromEntries(Object.entries(current).map(([key, value]) => [`first_${key}`, value]));
  const merged = mergeAttribution(stored, { ...current, ...first });
  try {
    sessionStorage.setItem(STORAGE_KEY, JSON.stringify(merged));
  } catch {
    // Storage may be unavailable; the current touch is still submitted.
  }
  return merged;
}

export function storedAttribution(): Attribution {
  if (!campaignStorageAllowed()) return {};
  try {
    return JSON.parse(sessionStorage.getItem(STORAGE_KEY) ?? "{}") as Attribution;
  } catch {
    return {};
  }
}