import { withBrandPageMetadata } from "@/lib/brand-page-metadata";
import type { Metadata } from "next";

import { breadcrumbSchema, serializeJsonLd } from "../structuredData";
import { siteUrl } from "../site";
import GuidedEstimator from "@/components/estimator/GuidedEstimator";
import SiteChrome from "@/components/SiteChrome";
import { BRAND_CONFIGS } from "@/app/lib/estimator/brands";
import { estimatorEntry } from "@/app/lib/estimator/flows";
import { estimatorImages } from "@/app/lib/estimator/images";

export const metadata: Metadata = withBrandPageMetadata({
  title: { absolute: "Instant estimate for your home project | P5 Home Co" },
  description: "Instant estimate for your Treasure Valley home project. Answer a few questions and see a free preliminary price range on screen. No appointment needed.",
  alternates: { canonical: "/estimator" },
}, "/estimator");

export default async function EstimatorPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const params = await searchParams;
  const { id, name, accent, accentInk, phoneDisplay, phoneTel, heading, intro, projects } = BRAND_CONFIGS.p5;
  const entry = estimatorEntry(projects, { project: typeof params.project === "string" ? params.project : null, trade: typeof params.trade === "string" ? params.trade : null });
  return (
    <SiteChrome main>
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: serializeJsonLd([
        breadcrumbSchema("Instant estimate", "/estimator"),
        {
          "@context":"https://schema.org", "@type":"WebPage",
          "@id":`${siteUrl}/estimator#webpage`, url:`${siteUrl}/estimator`,
          name:"Get an instant estimate for your home project", inLanguage:"en-US",
          description:metadata.description,
          isPartOf:{"@id":`${siteUrl}/#website`},
          publisher:{"@id":`${siteUrl}/#organization`},
          breadcrumb:{"@id":`${siteUrl}/estimator#breadcrumb`},
          spatialCoverage:{"@type":"Place", name:"Treasure Valley, Idaho"}
        }
      ]) }} />
      {/*
        The page's H1 and one plain sentence, in the server HTML for crawlers and
        screen readers (SEO audit P5-T4). Visually hidden: each question screen is
        sized to the viewport, and its own H2 is the visible heading. The embed
        (/estimator/embed) is unchanged.
      */}
      <div className="visually-hidden">
        <h1>Get an instant estimate for your home project</h1>
        <p>For a project in Boise or the Treasure Valley, answer a few questions to get a free preliminary range. No appointment is required.</p>
      </div>
      <GuidedEstimator brand={{ id, name, accent, accentInk, phoneDisplay, phoneTel, heading, intro, projects }} images={estimatorImages()} initialProject={entry.project} initialTrade={entry.trade} />
    </SiteChrome>
  );
}
