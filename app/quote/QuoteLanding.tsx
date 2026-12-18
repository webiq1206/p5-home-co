import Link from "next/link";

import { CREW_AND_TRADES, QUOTE_SELF_PERFORM, QUOTE_SPECIALTY, SHOW_UNPROVEN_SELF_PERFORM } from "../publicClaims";
import { PROOF_POINTS, TESTIMONIALS } from "./proof";
import { faqsFor, schemaFor, STEPS } from "./schema";
import { QUOTE_SERVICES, type QuoteService } from "./services";
import { serializeJsonLd } from "../structuredData";
import SiteChrome from "@/components/SiteChrome";
import { PhotoView } from "@/components/PhotoView";
import { ShortRequestForm } from "@/components/ShortRequestForm";
import { imageVariantFor, FEATURED_BOISE_EXTERIOR } from "../imageVariants.ts";
import { quotePhotos } from "./photos.ts";
import { ADU_D3_LINE } from "../publicIdentity";
import { cityList } from "../serviceArea";

/* eslint-disable @next/next/no-img-element */

/**
 * The quote landing page, shared by /quote and every /quote/<service> variant.
 *
 * A server component on purpose: the headline, the proof, and the answers are
 * in the HTML the server returns, so AI answer engines and crawlers that never
 * run JavaScript still read them. The form and photo controls are interactive islands.
 *
 * Let people choose a project on /quote. Visitors who already chose a
 * service go straight to the matching request form.
 */
/** The estimator project that prices each quote page's service. A page with none links to the full list. */
const ESTIMATOR_PROJECT: Record<string, string> = {
  "kitchen-remodel": "kitchen-remodel",
  "bathroom-remodel": "bathroom-remodel",
  "home-addition": "addition",
  "custom-home": "custom-home",
  adu: "adu",
  "custom-cabinets": "kitchen-cabinets",
  handyman: "handyman",
};

const EXAMPLES: Record<string, string> = {
  "kitchen-remodel": "Move the sink and add an island.",
  "bathroom-remodel": "Replace our tub with a shower.",
  "home-addition": "Add a bedroom and bath.",
  "custom-home": "Build a home on our lot.",
  adu: "Build a one-bedroom ADU.",
  "custom-cabinets": "Add built-ins by our fireplace.",
  handyman: "Fix a door and add shelves.",
  "whole-home": "Update our kitchen and baths.",
};

export default function QuoteLanding({ service, defaultService, entryLabel }: { service: QuoteService | null; entryLabel?: string; defaultService?: string }) {
  const project = service?.project ?? (defaultService === "whole-home" ? "Whole-home remodel" : undefined);
  const estimate = service ? ESTIMATOR_PROJECT[service.slug] : defaultService === "whole-home" ? "whole-home" : undefined;
  const example = EXAMPLES[service?.slug ?? defaultService ?? ""];
  const guided = !service && !project;
  const faqs = faqsFor(service);
  const heroImage = service ? service.image : FEATURED_BOISE_EXTERIOR.src;
  const heroAlt = service ? service.imageAlt : FEATURED_BOISE_EXTERIOR.alt;
  const heroVariant = imageVariantFor(heroImage);
  // No picture twice on the page: the row, the band and the picture beside the questions step aside for the hero.
  const photos = quotePhotos(heroImage);
  const others = QUOTE_SERVICES.filter((s) => !service || s.slug !== service.slug);

  const gallery = photos.row.map(({ src, alt }, index) => ({
    src, alt, label: ["Kitchen", "Living space", "Bathroom", "ADU"][index],
  }));

  return (
    <SiteChrome>
      <div className="quote-page" id="top">
        <script
          type="application/ld+json"
          dangerouslySetInnerHTML={{ __html: serializeJsonLd(schemaFor(service)) }}
        />

        <main className="quote-main">
          {/* For a known service the form leads (owner, 1 November): every "Request a quote" lands
              here with the heading and the first field on the first screen, at
              every width. What the hero used to say sits beside the form on
              wide screens and below it on phones, never in front of it. */}
          <section className="quote-request quote-request-first" data-guided={guided || undefined}>
            <div className="quote-shell quote-request-inner">
              <div className="quote-request-main">
                {!guided && (
                  <>
                    {service ? <h1>{service.h1}</h1> : <h1>A specialist team for your home project</h1>}
                    {/* Owner, 13 November 2026: the estimator is the first offer everywhere. One line, so
                        the form's first field still sits on the first screen. */}
                    <p className="quote-estimate-link">
                      <a href={estimate ? `/estimator?project=${estimate}` : "/estimator"} data-cta="estimator">
                        Get an instant estimate
                      </a>
                    </p>
                  </>
                )}
                <ShortRequestForm
                  id="request-form"
                  formName="Quote Landing Page"
                  key={project ?? "general"}
                  guided={guided}
                  entryLabel={entryLabel}
                  defaultProject={project}
                  example={example ? `Example: ${example}` : undefined}
                />
              </div>
              <aside className="quote-request-aside" aria-label={service ? `About ${service.label.toLowerCase()} quotes` : "About your quote"}>
                <img
                  className="quote-request-img"
                  src={heroImage}
                  alt={heroAlt}
                  width={heroVariant?.width ?? 1600}
                  height={heroVariant?.height ?? 1000}
                  {...(heroVariant ? { srcSet: heroVariant.srcSet, sizes: "(max-width: 820px) 100vw, 44vw" } : {})}
                  decoding="async"
                />
                <p className="quote-lead">
                  {service
                    ? service.lead
                    : "Tell us what you want done and P5 Home Co sends it to the right specialist team, whether that is a kitchen remodel, a custom home, an ADU, new cabinetry, or a repair. Quotes are free, carry no obligation, and come with a written scope so you can compare them properly."}
                </p>
                {service && (
                  <ul className="quote-covers" aria-label="What this covers">
                    {service.covers.map((c) => (
                      <li key={c}>{c}</li>
                    ))}
                  </ul>
                )}
              </aside>
            </div>
          </section>

          <section className="quote-proof" aria-labelledby="why-p5">
            <div className="quote-shell">
              <h2 id="why-p5">Why homeowners let us price it</h2>
              <ul className="quote-proof-grid">
                {PROOF_POINTS.map((point) => (
                  <li key={point.label}>
                    <b>{point.label}</b>
                    <span>{point.detail}</span>
                  </li>
                ))}
              </ul>
            </div>
          </section>

          <section className="quote-photos" aria-labelledby="quote-featured-heading">
            <div className="quote-shell">
              <h2 id="quote-featured-heading" className="quote-photos-heading">Kitchens, living spaces, baths and ADUs</h2>
              <p className="quote-photos-lead">Select a photo to see the full layout and compare finishes.</p>
              <div className="quote-photo-row">
                {photos.row.map((image, index) => (
                  <div className="room-preview" key={image.src}>
                    <img src={image.src} alt={image.alt} width={image.width} height={image.height} loading="lazy" decoding="async" />
                    <PhotoView photos={gallery} start={index} />
                  </div>
                ))}
              </div>
            </div>
          </section>

          {TESTIMONIALS.length > 0 && (
            <section className="quote-voices" aria-labelledby="in-their-words">
              <div className="quote-shell">
                <h2 id="in-their-words">In their words</h2>
                <ul className="quote-voice-grid">
                  {TESTIMONIALS.map((t) => (
                    <li key={t.quote}>
                      <blockquote>{t.quote}</blockquote>
                      <p className="quote-voice-who">
                        <b>{t.name}</b>
                        <span>{t.context}</span>
                        {t.sourceUrl && (
                          <a href={t.sourceUrl} rel="nofollow noopener" target="_blank">
                            Verify
                          </a>
                        )}
                      </p>
                    </li>
                  ))}
                </ul>
              </div>
            </section>
          )}

          <section className="quote-scroll-photo" aria-hidden="true">
            <img src={photos.band.src} alt={photos.band.alt} width={photos.band.width} height={photos.band.height} loading="lazy" decoding="async" />
          </section>

          <section className="quote-steps" aria-labelledby="what-happens">
            <div className="quote-shell">
              <h2 id="what-happens">What happens after you send this</h2>
              <ol className="quote-step-grid">
                {STEPS.map((step) => (
                  <li key={step.n}>
                    <b aria-hidden="true">{step.n}</b>
                    <h3>{step.h}</h3>
                    <p>{step.p}</p>
                  </li>
                ))}
              </ol>
            </div>
          </section>

          <section className="quote-others" aria-labelledby="other-work">
            <div className="quote-shell">
              <h2 id="other-work">{service ? "We also quote" : "Get a quote for"}</h2>
              <ul className="quote-other-grid">
                {others.map((s) => (
                  <li key={s.slug}>
                    <Link href={`/quote/${s.slug}`}>
                      <b>{s.label}</b>
                      <span>{s.brand}</span>
                    </Link>
                  </li>
                ))}
                {!service && (
                  <li key="something-else">
                    <a href="#request-form">
                      <b>Something else</b>
                      <span>Describe it and we route it</span>
                    </a>
                  </li>
                )}
              </ul>
              <p className="quote-section-lead quote-others-note">
                P5 Home Co is an operating family of companies, not a directory or a referral
                network. {SHOW_UNPROVEN_SELF_PERFORM ? QUOTE_SELF_PERFORM : `${QUOTE_SPECIALTY} ${CREW_AND_TRADES}`}{" "}
                {ADU_D3_LINE}{" "}
                <Link href="/#p5-standard">Read the P5 standard</Link>.
              </p>
            </div>
          </section>

          <section className="quote-faq" aria-labelledby="quote-questions">
            <div className="quote-shell quote-faq-with-photo">
              <div>
                <h2 id="quote-questions">Questions about getting a quote</h2>
                <dl>
                  {faqs.map((item) => (
                    <div key={item.q}>
                      <dt>{item.q}</dt>
                      <dd>{item.a}</dd>
                    </div>
                  ))}
                </dl>
              </div>
              <img className="quote-faq-photo" src={photos.besideQuestions.src} alt={photos.besideQuestions.alt} width={photos.besideQuestions.width} height={photos.besideQuestions.height} loading="lazy" decoding="async" />
            </div>
          </section>

          {/* The service-area line the old quote footer carried; the family footer is shared by every page. */}
          <p className="quote-shell quote-area">
            Serving {cityList()} across Ada and Canyon counties.
          </p>
        </main>
      </div>
    </SiteChrome>
  );
}
