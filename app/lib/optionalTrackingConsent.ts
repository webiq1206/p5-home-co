/**
 * One first-party preference for optional analytics and advertising tags.
 * Lead handling and CRM delivery never depend on this choice.
 */
export const OPTIONAL_TRACKING_COOKIE = "p5_optional_tracking";
export const OPTIONAL_TRACKING_STORAGE = "p5_optional_tracking_v1";
export const OPTIONAL_TRACKING_EVENT = "p5:optional-tracking-consent";

let volatileChoice: boolean | null = null;

export function parseOptionalTrackingChoice(value: unknown): boolean | null {
  if (value === true || value === "true" || value === "1" || value === "v1.1") return true;
  if (value === false || value === "false" || value === "0" || value === "v1.0") return false;
  return null;
}

function readCookie(cookieHeader: string | undefined): boolean | null {
  for (const item of (cookieHeader ?? "").split(";")) {
    const separator = item.indexOf("=");
    if (separator < 0 || item.slice(0, separator).trim() !== OPTIONAL_TRACKING_COOKIE) continue;
    try {
      return parseOptionalTrackingChoice(decodeURIComponent(item.slice(separator + 1).trim()));
    } catch {
      return null;
    }
  }
  return null;
}

export function readRequestTrackingChoice(request: Request): boolean | null {
  return readCookie(request.headers.get("cookie") ?? undefined);
}

/**
 * Missing consent is denied. A request body can carry an affirmative choice
 * for embedded browsers that partition or reject third-party cookies, but it
 * cannot override a stored refusal, GPC, or the explicit test-suppression
 * header. This controls optional measurement only, never lead intake.
 */
export function requestAllowsOptionalTracking(request: Request, submittedChoice?: unknown): boolean {
  if (request.headers.get("sec-gpc") === "1" || request.headers.get("x-p5-test-mode") === "1") return false;
  const stored = readRequestTrackingChoice(request);
  const submitted = parseOptionalTrackingChoice(submittedChoice);
  if (stored === false || submitted === false) return false;
  return stored === true || submitted === true;
}

export function hasGlobalPrivacyControl(): boolean {
  if (typeof navigator === "undefined") return false;
  return (navigator as Navigator & { globalPrivacyControl?: boolean }).globalPrivacyControl === true;
}

export function isAutomatedBrowser(): boolean {
  return (typeof window !== "undefined" && window.navigator?.webdriver === true) || (typeof navigator !== "undefined" && navigator.webdriver === true);
}

export function readStoredOptionalTrackingChoice(): boolean | null {
  if (typeof window === "undefined") return null;
  try { if (window.sessionStorage.getItem("p5_analytics_disabled") === "1") return false; } catch {}
  if (volatileChoice !== null) return volatileChoice;

  try {
    const stored = parseOptionalTrackingChoice(window.localStorage.getItem(OPTIONAL_TRACKING_STORAGE));
    if (stored !== null) return stored;
  } catch {
    // The first-party cookie below is an independent fallback.
  }

  let cookieChoice: boolean | null = null;
  try { if (typeof document !== "undefined") cookieChoice = readCookie(document.cookie); } catch {}
  if (cookieChoice !== null) return cookieChoice;

  return null;
}

export function hasOptionalTrackingConsent(): boolean {
  return readStoredOptionalTrackingChoice() === true && !hasGlobalPrivacyControl() && !isAutomatedBrowser();
}

function clearAttributionStorage(): void {
  if (typeof window === "undefined") return;
  for (const name of ["sessionStorage", "localStorage"] as const) {
    try {
      const storage = window[name];
      for (const key of [
        "p5.quote-attribution.v1",
        "p5_attribution_first_v1",
        "p5_attribution_latest_v1",
        "p5_entry_path",
      ]) storage.removeItem(key);
    } catch {
      // Storage may be unavailable, but the effective decision still denies tags.
    }
  }
}

function clearFirstPartyTrackingCookies(): void {
  if (typeof document === "undefined" || typeof window === "undefined") return;
  const names = document.cookie
    .split(";")
    .map((item) => item.trim().split("=", 1)[0])
    .filter((name) => /^(_ga|_gid|_gcl_|_fbp$|_fbc$|hubspotutk$|__hstc$|__hssc$|__hssrc$)/.test(name));
  const host = window.location.hostname.toLowerCase();
  const domains = host === "p5homeco.com" || host.endsWith(".p5homeco.com")
    ? [undefined, "p5homeco.com", ".p5homeco.com"]
    : [undefined];
  for (const name of names) {
    for (const domain of domains) {
      document.cookie = `${name}=; Max-Age=0; Path=/; SameSite=Lax${domain ? `; Domain=${domain}` : ""}${window.location.protocol === "https:" ? "; Secure" : ""}`;
    }
  }
}

export function clearOptionalTrackingState(): void {
  clearAttributionStorage();
  clearFirstPartyTrackingCookies();
}

/** Persist a visitor action and notify the vendor loaders synchronously. */
export function setOptionalTrackingConsent(allowed: boolean): boolean {
  const next = allowed && !hasGlobalPrivacyControl() && !isAutomatedBrowser();
  volatileChoice = next;
  const value = next ? "v1.1" : "v1.0";
  if (typeof window !== "undefined") {
    try {
      window.localStorage.setItem(OPTIONAL_TRACKING_STORAGE, value);
    } catch {
      // The decision remains effective for this page lifetime.
    }
    try {
      const secure = window.location.protocol === "https:" ? "; Secure" : "";
      document.cookie = `${OPTIONAL_TRACKING_COOKIE}=${value}; Max-Age=31536000; Path=/; SameSite=Lax${secure}`;
    } catch {
      // Server endpoints still fail closed if the browser cannot persist consent.
    }
    try {
      if (next) window.sessionStorage.removeItem("p5_analytics_disabled");
      else window.sessionStorage.setItem("p5_analytics_disabled", "1");
    } catch {
      // The new preference remains authoritative in memory and local storage.
    }
    if (!next) clearOptionalTrackingState();
    window.dispatchEvent(new CustomEvent(OPTIONAL_TRACKING_EVENT, { detail: { allowed: next } }));
  }
  return next;
}
