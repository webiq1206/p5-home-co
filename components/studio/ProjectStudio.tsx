"use client";

import "./unified.css";

import { useEffect, useRef } from "react";
import type { CSSProperties } from "react";

// Pre-rendered, source-controlled editorial content only. Customer data and
// planning notes never enter this markup or the HTML parsing path.
export default function ProjectStudio({ page }: {
  page: { brand: number; accent: string; ink: string; content: string; model: string }
}) {
  const root = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const host = root.current;
    if (!host) return;
    const script = document.createElement("script");
    script.src = "/p5-studio/interactive.js?v=20261214unified1";
    host.append(script);
    return () => {
      host.dispatchEvent(new Event("p5:detach"));
      script.remove();
    };
  }, [page.brand]);
  return (
    <div className="p5-study" ref={root} data-brand={page.brand} data-design="p5-planning-20261213"
      style={{ "--color-accent": page.accent, "--accent-ink": page.ink } as CSSProperties}>
      <div dangerouslySetInnerHTML={{ __html: page.content }} />
      <script data-study-model="" type="application/json" dangerouslySetInnerHTML={{ __html: page.model }} />
    </div>
  );
}
