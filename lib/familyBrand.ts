/**
 * P5 Home Co configuration for the shared family chrome.
 *
 * BRAND-OWNED: this is the one file where this site differs from its siblings.
 * The components in components/family/ and the styles in styles/family-*.css are
 * synced byte-identical across the P5 Home Co family (lib/family/manifest.json);
 * they read everything brand-specific from FAMILY_BRAND below.
 *
 * Kept free of heavy imports on purpose: the header and bottom bar are client
 * components, so whatever this module imports ships to every page.
 */
import type { FamilyBrand } from '@/lib/family/types';
import { BUSINESS_HOURS_LABEL } from '@/lib/businessHours';
import { cityList } from '@/app/serviceArea';
import {
  ADU_REQUEST_PATH,
  IDAHO_DOPL_LICENSE_SEARCH,
  P5_FACEBOOK_URL,
  P5_INSTAGRAM_URL,
  P5_GOOGLE_BUSINESS_PROFILE_URL,
  PUBLIC_EMAIL,
  PUBLIC_PHONE_DISPLAY,
  PUBLIC_PHONE_SMS,
  PUBLIC_PHONE_TEL,
  FOOTER_REGISTRATION,
  REGISTRATION_LINK_LABEL,
} from '@/app/publicIdentity';

/** The P5 lockup artwork is 251.24 x 50; the header and footer cap its height. */
const LOCKUP = { width: 251, height: 50 };

export const FAMILY_BRAND: FamilyBrand = {
  id: 'p5',
  name: 'P5 Home Co',
  domain: 'https://p5homeco.com',
  lockupLabel: 'P5 Home Co, The Home Company',
  lockup: {
    onDark: { src: '/brands/p5-home-co-lockup-light.svg', ...LOCKUP },
    onLight: { src: '/brands/p5-home-co-lockup-dark.svg', ...LOCKUP },
  },
  // Warm tan #A58C72 (approved brand system, 4 November 2026; owner, 20 November 2026) for control details and heading emphasis alike.
  accent: '#a58c72',
  accentInk: '#705a45',
  header: {
    // The homepage opens on the full-bleed landscape photograph; every other page opens on paper.
    darkOn: ['/'],
    // Navigation and the CTA sit beside the lockup at 1024, and the bar retires there,
    // matching the 1023px limit the P5 bar has always used.
    desktopFrom: 1024,
    // The P5 header has always offered Call, Chat and Text beside the menu on phones.
    phoneActions: ['call', 'chat', 'text'],
  },
  nav: [
    { label: 'Our companies', href: '/#companies' },
    { label: 'The P5 standard', href: '/#p5-standard' },
    { label: 'About', href: '/about' },
    { label: 'Service area', href: '/#service-area' },
    { label: 'Contact', href: '/contact' },
  ],
  // One label, one destination: the estimator (owner decision, 13 November 2026). The label is
  // the short form so it fits beside the navigation at 1024; in-page buttons say
  // "Get an instant estimate". The quote request page stays one tap away in the footer and beside
  // every in-page button.
  cta: { label: 'Instant estimate', href: '/estimator' },
  phone: { display: PUBLIC_PHONE_DISPLAY, telHref: PUBLIC_PHONE_TEL, smsHref: PUBLIC_PHONE_SMS },
  // components/SiteChat.tsx opens on this window event.
  chat: { enabled: true, label: 'Chat', openEvent: 'p5:chat-open', hiddenOn: ['/admin*', '/portal*', '/estimator/embed*'] },
  bar: {
    // Approved check (scripts/verify-p5-mobile-seo.mjs): hidden over the hero, shown once it has passed.
    showOverHero: false,
    callLabel: 'Call',
    // The quote wizard and the estimators own the bottom of the screen; private areas have no bar.
    hiddenOn: ['/my-project', '/schedule/*', '/quote/*', '/estimate/*', '/estimator', '/estimator/*', '/admin/*', '/api/*', '/portal/*', '/scopes/*', '/login*', '/sitemap', '/legal/*'],
    yieldToBodyFlags: ['p5EstimatorActive', 'p5ChatOpen', 'p5MatcherOpen'],
    // The same check requires the bar gone within 150ms of returning to the hero, as the P5 bar
    // always was: it leaves at once instead of after the 300ms slide-out, and still slides in.
    hideInstantly: true,
  },
  // The event names P5 already reports for a quote click.
  analytics: { ctaEvent: 'quote_click', barCtaEvent: 'quote_click' },
  // BUSINESS_VCARD_PATH in lib/vcard.ts (that module pulls in more than the chrome needs).
  saveContactHref: '/contact.vcf',
  email: PUBLIC_EMAIL,
  tagline: 'The parent company behind Boise Construction Co, Boise Remodeling Co, Boise Cabinet Co, Boise Handyman Co and Boise ADU Co.',
  parentLine: 'Boise and the Treasure Valley, Idaho',
  footer: {
    groups: [
      {
        title: 'Explore',
        links: [
          { label: 'About P5 Home Co', href: '/about' },
          { label: 'Contact', href: '/contact' },
          { label: 'The P5 standard', href: '/#p5-standard' },
          { label: 'Service area', href: '/#service-area' },
          { label: 'Common questions', href: '/#faq' },
        ],
      },
      {
        title: 'Start a project',
        links: [
          { label: 'My Project', href: '/my-project' },
          { label: 'P5 client portal', href: '/portal' },
          { label: 'Get an instant estimate', href: '/estimator' },
          { label: 'Request a quote', href: '/quote' },
          { label: 'Choose a company', href: '/#companies' },
          { label: 'Existing customer? Get help', href: '/warranty#get-help' },
        ],
      },
    ],
    areas: { label: `Service area: ${cityList()}`, href: '/#service-area', links: [] },
    legal: [
      { label: 'Site map', href: '/sitemap' },
      { label: 'Privacy policy', href: '/legal/privacy' },
      { label: 'Terms of service', href: '/legal/terms' },
    ],
    // The approved Boise ADU Co line (ADU_D3_LINE). Until a Boise ADU Co site exists, the
    // link opens the P5 ADU request (owner decision, 8 November 2026).
    disclosure: {
      before: 'Boise ADU Co projects run through Boise Construction Co. ',
      linkLabel: 'Start an ADU request',
      href: ADU_REQUEST_PATH,
      after: '.',
    },
    copyrightName: 'P5 Home Co',
  },
  // Boise ADU Co links to the P5 ADU request. Never link the unlaunched ADU domain.
  family: {
    label: 'The P5 Home Co family',
    companies: [
      { name: 'P5 Home Co', href: 'https://p5homeco.com' },
      { name: 'Boise Construction Co', href: 'https://boiseconstruction.co' },
      { name: 'Boise Remodeling Co', href: 'https://boiseremodeling.co' },
      { name: 'Boise Handyman Co', href: 'https://boisehandyman.co' },
      { name: 'Boise Cabinet Co', href: 'https://boisecabinet.co' },
      { name: 'Boise ADU Co', href: 'https://p5homeco.com/quote/adu' },
    ],
  },
  // Contact details and hours are rendered separately by the shared footer.
  nap: { line: 'Serving Boise and the Treasure Valley' },
  hours: BUSINESS_HOURS_LABEL,
  registration: {
    text: FOOTER_REGISTRATION,
    href: IDAHO_DOPL_LICENSE_SEARCH,
    title: 'Idaho contractor registration',
    ariaLabel: REGISTRATION_LINK_LABEL,
    rel: 'noopener noreferrer',
  },
  parentFacebook: { href: P5_FACEBOOK_URL, label: 'P5 Home Co on Facebook' },
  // The one Instagram for every family site (owner, 20 November 2026).
  parentInstagram: { href: P5_INSTAGRAM_URL, label: 'P5 Home Co on Instagram' },
  // P5 Home Co's one Google Business Profile (owner call A, 1 November), beside its Facebook page.
  parentGoogle: { href: P5_GOOGLE_BUSINESS_PROFILE_URL, label: 'P5 Home Co on Google' },
};
