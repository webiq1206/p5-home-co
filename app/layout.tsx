import {withBrandPageMetadata} from '@/lib/brand-page-metadata';
import type { Metadata, Viewport } from "next";
import { Cormorant_Garamond, Manrope } from "next/font/google";
import Script from "next/script";
import { googleTagBootstrap } from "@/lib/analyticsBootstrap";
import HubSpotScript from "./HubSpotScript";
import MetaPixel from "./MetaPixel";
import { MobileActionBar } from "@/components/family/MobileActionBar";
import FamilyChromeAnalytics from "@/components/FamilyChromeAnalytics";
import SiteChat from "@/components/SiteChat";
import StripUtmLinks from "@/components/StripUtmLinks";
// Shared P5 Home Co family tokens and chrome (header, menu, bar, footer, hero), synced
// byte-identical across the family from boise-remodeling-co; brand values come from
// lib/familyBrand.ts. The family tokens load before globals.css so the site's own token
// values stand; the chrome loads after it so no older page rule can restyle it.
import "@/styles/family-tokens.css";
import "./globals.css";
import "@/styles/family-chrome.css";
import "./family-adoption.css";
import "./project-cover.css";
import "@/components/studio/project-studio.css";
import "@/components/studio/unified.css";
import "./mobile-reading.css";
import { gaMeasurementId, googleAdsCallClickLabel, googleAdsDestinationId, googleAdsPhoneConversionLabel, googleAdsTextClickLabel, siteUrl } from "./site";
import { serializeJsonLd, siteDescription, siteSchema, siteTitle } from "./structuredData";

const manrope = Manrope({
  subsets: ["latin"],
  variable: "--font-manrope",
  display: "swap",
});

const cormorant = Cormorant_Garamond({
  subsets: ["latin"],
  weight: ["400", "500", "600", "700"],
  variable: "--font-cormorant",
  display: "swap",
});

const title = siteTitle;
const description = siteDescription;

export const viewport: Viewport = {
  themeColor: [
    { media: "(prefers-color-scheme: light)", color: "#FBFAF6" },
    { media: "(prefers-color-scheme: dark)", color: "#383837" },
  ],
  interactiveWidget: "resizes-content",
};

export const metadata: Metadata = withBrandPageMetadata(({
  metadataBase: new URL(siteUrl),
  title,
  description,
  icons: {
    icon: [
      { url: "/favicon.ico", sizes: "any" },
      { url: "/favicon-16x16.png", type: "image/png", sizes: "16x16" },
      { url: "/favicon-32x32.png", type: "image/png", sizes: "32x32" },
    ],
    shortcut: "/favicon.ico",
    apple: "/apple-touch-icon.png",
    other: [{ rel: "mask-icon", url: "/safari-pinned-tab.svg", color: "#20231F" }],
  },
  manifest: "/site.webmanifest",
  openGraph: {
    type: "website",
    siteName: "P5 Home Co",
    title,
    description,
    url: "/",
    locale: "en_US",
    images: [
      {
        url: "/images/p5-og.jpg",
        width: 1200,
        height: 630,
        alt: "P5 Home Co wordmark on a light background, with the line The Home Company",
      },
    ],
  },
  twitter: {
    card: "summary_large_image",
    title,
    description,
    images: ["/images/p5-og.jpg"],
  },
  robots: {
    index: true,
    follow: true,
    googleBot: {
      index: true,
      follow: true,
      "max-image-preview": "large",
      "max-snippet": -1,
      "max-video-preview": -1,
    },
  },
}), "__layout__");

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="en" className={`${manrope.variable} ${cormorant.variable}`} suppressHydrationWarning>
      <body>
        <StripUtmLinks />
        {/* The intentional pre-hydration root class enables progressive reveal effects. */}
        <Script id="p5-js-class" strategy="beforeInteractive">{'document.documentElement.classList.add("js")'}</Script>
        <script
          type="application/ld+json"
          dangerouslySetInnerHTML={{ __html: serializeJsonLd(siteSchema) }}
        />
        {/* Check the browser hostname too: local QA also runs production builds. */}
        {process.env.NODE_ENV === "production" && (
          <Script id="ga4-init" strategy="afterInteractive">
            {googleTagBootstrap({ hostname: "p5homeco.com", measurementId: gaMeasurementId, adsId: googleAdsDestinationId, phoneConversionLabel: googleAdsPhoneConversionLabel, phoneNumber: "(208) 477-1169", callClickLabel: googleAdsCallClickLabel, textClickLabel: googleAdsTextClickLabel })}
          </Script>
        )}
        {process.env.NODE_ENV === "production" && <HubSpotScript />}
        {/* Renders nothing until NEXT_PUBLIC_META_PIXEL_ID is set, and nothing before the first interaction. */}
        {process.env.NODE_ENV === "production" && <MetaPixel />}
        {children}
        <MobileActionBar />
        <FamilyChromeAnalytics />
        <SiteChat />
      </body>
    </html>
  );
}
