"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";

import Arrow from "@/components/Arrow";
import { FamilyButton } from "@/components/family/Button";
import { track } from "@/app/analytics";
import { ADU_D3_LINE } from "@/app/publicIdentity";

type CompanyKey = "construction" | "remodeling" | "cabinetry" | "handyman" | "adu";

const quotePath: Record<CompanyKey, string> = {
  construction: "/quote/custom-home",
  remodeling: "/quote",
  cabinetry: "/quote/custom-cabinets",
  handyman: "/quote/handyman",
  adu: "/quote/adu",
};

const DETAILS: Record<
  CompanyKey,
  { name: string; reason: string; url: string; cta: string; label: string; accent: string }
> = {
  construction: {
    name: "Boise Construction Co",
    reason: "Plan a new home, from lot evaluation to construction.",
    url: "https://boiseconstruction.co",
    cta: "Visit Boise Construction Co",
    label: "Build a new home",
    accent: "#c48d3f",
  },
  remodeling: {
    name: "Boise Remodeling Co",
    reason: "Plan a renovation, addition or a new layout for your home.",
    url: "https://boiseremodeling.co",
    cta: "Visit Boise Remodeling Co",
    label: "Remodel my home",
    accent: "#7d9479",
  },
  cabinetry: {
    name: "Boise Cabinet Co",
    reason: "Explore made-to-order kitchens, vanities, built-ins and storage.",
    url: "https://boisecabinet.co",
    cta: "Visit Boise Cabinet Co",
    label: "Plan cabinets",
    accent: "#659b9a",
  },
  handyman: {
    name: "Boise Handyman Co",
    reason: "Get help with repairs, installations, maintenance and finish work.",
    url: "https://boisehandyman.co",
    cta: "Visit Boise Handyman Co",
    label: "Home repairs",
    accent: "#c56b4a",
  },
  adu: {
    name: "Boise ADU Co",
    reason: ADU_D3_LINE,
    // The working P5 ADU entry. The ADU site is not launched, so do not link it here.
    url: "/quote/adu",
    cta: "Request a quote for an ADU",
    label: "Add an ADU",
    accent: "#c97c99",
  },
};

/**
 * C14 interactive proof: company match with no email gate before a useful result.
 */
export default function CompanyFinder() {
  const [company, setCompany] = useState<CompanyKey | null>(null);
  const lastChoice = useRef<CompanyKey | null>(null);
  const section = useRef<HTMLElement>(null);
  const detail = company ? DETAILS[company] : null;

  useEffect(() => {
    if (!lastChoice.current) return;
    if (company) track("company_finder_result", { company });
    const selector = company ? "h3" : `[data-choice="${lastChoice.current}"]`;
    section.current?.querySelector<HTMLElement>(selector)?.focus({ preventScroll: true });
    const region = section.current;
    if (region) {
      const header = document.querySelector(".fam-header")?.getBoundingClientRect().height ?? 0;
      const rect = region.getBoundingClientRect();
      const top = header + Math.max(0, (window.innerHeight - header - rect.height) / 2);
      window.scrollBy({ top: rect.top - top, behavior: "instant" });
    }
  }, [company]);

  return (
    <section ref={section} className="company-finder" id="company-finder" data-family-bar-yield="" aria-labelledby="company-finder-heading">
      <div className="content-shell company-finder-inner">
        <div className="company-finder-intro" hidden={!!company}>
          <h2 id="company-finder-heading">What are you planning?</h2>
          <p>Pick a project to find your P5 team.</p>
        </div>

        {!company && (
          <div className="choice-cards company-finder-cards">
            {/* A plain group of buttons, not role="list": a list may hold only list items (axe aria-required-children). */}
            {(Object.keys(DETAILS) as CompanyKey[]).map((key) => (
              <button
                key={key}
                type="button"
                className="choice-card"
                style={{ ["--choice-accent" as string]: DETAILS[key].accent }}
                data-choice={key}
                onClick={() => { lastChoice.current = key; setCompany(key); }}
              >
                <span className="choice-card-mark" aria-hidden="true" />
                <strong>{DETAILS[key].label}</strong>
              </button>
            ))}
            <Link className="choice-card finder-quote" href="/quote">
              Request a quote
            </Link>
          </div>
        )}

        {company && detail && (
          <div className="company-finder-result" style={{ ["--choice-accent" as string]: detail.accent }}>
            <p className="company-finder-kicker">Your P5 match</p>
            <h3 tabIndex={-1}>{detail.name}</h3>
            <p>{detail.reason}</p>
            <div className="company-finder-actions">
              <FamilyButton
                size="lg"
                href={detail.url}
                target={detail.url.startsWith("http") ? "_blank" : undefined}
                rel={detail.url.startsWith("http") ? "noopener" : undefined}
                onClick={() =>
                  track(detail.url.startsWith("http") ? "company_click" : "quote_click", { company, location: "company_finder" })
                }
              >
                {detail.cta} <Arrow diagonal={detail.url.startsWith("http")} />
              </FamilyButton>
              {detail.url !== quotePath[company] && (
                <Link
                  className="text-link"
                  href={quotePath[company]}
                  onClick={() => track("quote_click", { company, location: "company_finder" })}
                >
                  Request a quote <Arrow />
                </Link>
              )}
            </div>
            <button type="button" className="company-finder-reset" onClick={() => setCompany(null)}>
              Try another project
            </button>
          </div>
        )}
      </div>
    </section>
  );
}
