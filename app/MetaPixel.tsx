"use client";

import Script from "next/script";
import { useEffect, useRef, useState } from "react";
import { usePathname } from "next/navigation";
import { trackMetaEvent } from "./analytics";
import { metaPixelAllowedOn, metaPixelSnippet } from "./lib/metaPixel";
import { OPTIONAL_TRACKING_EVENT, hasOptionalTrackingConsent } from "./lib/optionalTrackingConsent";
import { metaPixelId, siteUrl } from "./site";

// The advertising pixel starts only after an affirmative choice. Refusal,
// GPC, automated tests and private routes keep it off; forms and CRM do not
// depend on this component.
export default function MetaPixel() {
  const pathname = usePathname();
  const allowed = metaPixelId !== "" && metaPixelAllowedOn(pathname);
  const [consented, setConsented] = useState(false);
  const lastPath = useRef<string | null>(null);

  useEffect(() => {
    const sync = (event?: Event) => {
      const detail = (event as CustomEvent<{ allowed?: boolean }> | undefined)?.detail;
      const next = detail ? detail.allowed === true && hasOptionalTrackingConsent() : hasOptionalTrackingConsent();
      setConsented(next);
      if (!next) {
        try { window.fbq?.("consent", "revoke"); } catch { /* Analytics never interrupts a form. */ }
      }
    };
    sync();
    window.addEventListener(OPTIONAL_TRACKING_EVENT, sync);
    return () => {
      window.removeEventListener(OPTIONAL_TRACKING_EVENT, sync);
    };
  }, []);

  // The inline snippet sends the first PageView. Later public navigations are
  // sent here; a private route or withdrawal never reports a view.
  useEffect(() => {
    if (!allowed || !consented) {
      lastPath.current = "";
      return;
    }
    const first = lastPath.current === null;
    if (lastPath.current === pathname) return;
    lastPath.current = pathname;
    if (!first) trackMetaEvent("PageView");
  }, [allowed, consented, pathname]);

  if (!allowed || !consented) return null;
  return (
    <Script id="meta-pixel" strategy="lazyOnload">
      {metaPixelSnippet({ id: metaPixelId, hostname: new URL(siteUrl).hostname, consentGranted: true })}
    </Script>
  );
}
