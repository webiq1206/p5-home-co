import type { NextConfig } from "next";

import {buildReleaseIdentity} from './scripts/p5-release-identity.mjs';
import {familyOrigins} from './app/lib/estimator/brands.ts';
const nextConfig: NextConfig = {
  // Match the scope endpoint's 24 MiB multipart limit. The default 10 MiB
  // proxy buffer truncates valid uploads before its FormData parser runs.
  // Larger files continue through the existing chunked upload endpoint.
  experimental: { proxyClientMaxBodySize: 24 * 1024 * 1024 },
  env: { NEXT_PUBLIC_P5_RELEASE: JSON.stringify(buildReleaseIdentity()) },
  serverExternalPackages:['ws','@neondatabase/serverless','bufferutil','utf-8-validate','pdfjs-dist','@napi-rs/canvas'],
  outputFileTracingIncludes: { "/api/p5-estimator/*": ["./node_modules/heic-convert/**/*", "./node_modules/heic-decode/**/*", "./node_modules/libheif-js/**/*", "./node_modules/jpeg-js/**/*", "./node_modules/pngjs/**/*", "./node_modules/pdfjs-dist/**/*", "./node_modules/@napi-rs/canvas*/**/*"] },
  allowedDevOrigins: ["terminal.local", ...(process.env.REPLIT_DEV_DOMAIN ? [process.env.REPLIT_DEV_DOMAIN] : [])],
  async headers() {
    // The estimator embed may be framed by the family's own sites and by nobody else.
    return [{ source: "/estimator/embed", headers: [{ key: "Content-Security-Policy", value: `frame-ancestors 'self' ${familyOrigins().join(" ")}` }] }];
  },
  async redirects() {
    return [
      // www.p5homeco.com answers 200 with the same content as the apex host.
      // One host keeps crawlers and analytics on a single set of URLs.
      {
        source: "/:path*",
        has: [{ type: "host", value: "www.p5homeco.com" }],
        destination: "https://p5homeco.com/:path*",
        permanent: true,
      },
      // /estimate retired into /quote (app/estimate/page.tsx). Answer with a
      // real 301 at the edge so crawlers consolidate on /quote; the page-level
      // redirect stays as the fallback. Only the exact path: /estimate/scope
      // and the QA routes beneath it are separate pages.
      // The scope platform moved out of the admin panel to its own address.
      { source: "/admin/scopes", destination: "/scopes", permanent: false },
      { source: "/admin/scopes/:path*", destination: "/scopes/:path*", permanent: false },
      {
        source: "/estimate",
        destination: "/quote",
        statusCode: 301,
      },
      // /instant-estimate is the address the brand sites publish. This site's
      // estimator is /estimator. A 301 consolidates the two. The destination
      // has no query of its own, so Next forwards the incoming query string.
      {
        source: "/instant-estimate",
        destination: "/estimator",
        statusCode: 301,
      },
    ];
  },
};

export default nextConfig;
