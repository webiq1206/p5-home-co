"use client";

import Script from "next/script";
import { useEffect, useState } from "react";
import { usePathname } from "next/navigation";
import { isPrivatePath } from "./lib/privacy";
import { OPTIONAL_TRACKING_EVENT, hasOptionalTrackingConsent } from "./lib/optionalTrackingConsent";
import { hubspotPortalId } from "./site";

declare global {
  interface Window {
    _hsq?: unknown[][];
  }
}

function applyHubSpotChoice(allowed: boolean) {
  window._hsq = window._hsq || [];
  if (allowed) {
    window._hsq.push(["doNotTrack", { track: true }]);
    window._hsq.push(["setHubSpotConsent", { analytics: true, advertisement: true, functionality: false }]);
  } else {
    window._hsq.push(["doNotTrack"]);
    window._hsq.push(["setHubSpotConsent", { analytics: false, advertisement: false, functionality: false }]);
  }
}

export default function HubSpotScript() {
  const pathname = usePathname();
  const isPublic = !(pathname.startsWith("/admin") || pathname.startsWith("/portal") || isPrivatePath(pathname));
  const [consented, setConsented] = useState(false);

  useEffect(() => {
    const sync = (event?: Event) => {
      const detail = (event as CustomEvent<{ allowed?: boolean }> | undefined)?.detail;
      const next = isPublic && (detail ? detail.allowed === true && hasOptionalTrackingConsent() : hasOptionalTrackingConsent());
      applyHubSpotChoice(next);
      setConsented(next);
    };
    sync();
    window.addEventListener(OPTIONAL_TRACKING_EVENT, sync);
    return () => {
      window.removeEventListener(OPTIONAL_TRACKING_EVENT, sync);
    };
  }, [isPublic]);

  if (!isPublic || !consented) return null;
  return (
    <Script
      id="hs-script-loader"
      src={`https://js-na2.hs-scripts.com/${hubspotPortalId}.js`}
      strategy="lazyOnload"
    />
  );
}
