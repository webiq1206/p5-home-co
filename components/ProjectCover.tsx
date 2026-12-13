"use client";

/* eslint-disable @next/next/no-img-element */
import { useEffect, useRef, useState, type CSSProperties } from "react";
import { collection } from "./projectCollection";

type Brand = keyof typeof collection;

export default function ProjectCover({ brand }: { brand: Brand }) {
  const brief = collection[brand];
  const [index, setIndex] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [interactive, setInteractive] = useState(false);
  const [busy, setBusy] = useState(false);
  const [visible, setVisible] = useState(true);
  const [announce, setAnnounce] = useState("");
  const region = useRef<HTMLElement>(null);
  const touch = useRef<[number, number] | null>(null);
  const count = brief.images.length;

  useEffect(() => {
    setInteractive(true);
    const motion = window.matchMedia("(prefers-reduced-motion: reduce)");
    const start = () => setPlaying(!motion.matches);
    start();
    motion.addEventListener("change", start);
    const element = region.current;
    let inView = true;
    const check = () => setVisible(inView && !document.hidden);
    const observer = typeof IntersectionObserver !== "undefined" ? new IntersectionObserver(([entry]) => {
      inView = entry.isIntersecting;
      check();
    }) : null;
    if (element) observer?.observe(element);
    document.addEventListener("visibilitychange", check);
    return () => {
      observer?.disconnect();
      motion.removeEventListener("change", start);
      document.removeEventListener("visibilitychange", check);
    };
  }, []);

  useEffect(() => {
    if (!playing || busy || !visible) return;
    const id = window.setTimeout(() => setIndex((index + 1) % count), 6500);
    return () => window.clearTimeout(id);
  }, [playing, busy, visible, index, count]);

  function move(step: number) {
    const next = (index + step + count) % count;
    setPlaying(false);
    setIndex(next);
    setAnnounce((next + 1) + " of " + count + ". " + brief.images[next].alt);
  }
  return (
    <section className="p5-cover" data-family-hero="" data-p5-hero="" data-fit="viewport" data-brand={brand} data-p5-release="family-20261213"
      ref={region} aria-labelledby="family-hero-title" style={{ "--p5-accent": brief.accent } as CSSProperties}
      onTouchStart={e => { touch.current = e.touches.length === 1 ? [e.touches[0].clientX, e.touches[0].clientY] : null; }}
      onTouchCancel={() => { touch.current = null; }}
      onTouchEnd={e => {
        const from = touch.current;
        touch.current = null;
        if (!from || e.touches.length || !e.changedTouches.length) return;
        const dx = e.changedTouches[0].clientX - from[0];
        if (Math.abs(dx) > 54 && Math.abs(dx) > 1.6 * Math.abs(e.changedTouches[0].clientY - from[1])) move(dx < 0 ? 1 : -1);
      }}>
      <div className="p5-slides" role="region" aria-roledescription="carousel" aria-label="Design gallery">
        {brief.images.map((image, n) => (
          <img key={image.src} alt={image.alt} src={image.src} width={image.width} height={image.height}
            fetchPriority={n === 0 ? "high" : "low"} decoding="async" loading={n === 0 ? "eager" : "lazy"}
            aria-hidden={index !== n} data-active={index === n} />
        ))}
      </div>
      <div className="p5-cover-text">
        <p className="p5-kicker">{brief.eyebrow}</p>
        <h1 id="family-hero-title">{brief.title} <em>{brief.place}</em></h1>
        <p className="p5-intro">{brief.intro}</p>
        <div className="p5-actions">
          <a data-hero-cta="primary" data-cta="primary" href={brief.estimate}>Get an instant estimate</a>
          <a href={brand === "home" ? "#companies" : "#studio"}>{brand === "home" ? "Explore our companies" : "Size your space"}</a>
        </div>
      </div>
      <div hidden={!interactive} role="group" className="p5-rotation" aria-label="Slideshow controls"
        onPointerEnter={e => { if (e.pointerType === "mouse") setBusy(true); }}
        onPointerLeave={() => setBusy(false)}
        onKeyDown={e => {
          if (e.key === "ArrowLeft" || e.key === "ArrowRight") {
            e.preventDefault();
            move(e.key === "ArrowLeft" ? -1 : 1);
          }
        }}>
        <button type="button" aria-label="Previous image" onClick={() => move(-1)}><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M15 5l-7 7 7 7"/></svg></button>
        <button type="button" aria-label={playing ? "Pause slideshow" : "Play slideshow"} onClick={() => { setBusy(false); setPlaying(!playing); }}>
          <svg aria-hidden="true" viewBox="0 0 24 24"><path d={playing ? "M8 5v14 M16 5v14" : "M6 4l13 8-13 8Z"}/></svg>
        </button>
        <button type="button" aria-label="Next image" onClick={() => move(1)}><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M9 5l7 7-7 7"/></svg></button>
        <span role="status" aria-atomic="true">{announce}</span>
      </div>
    </section>
  );
}

export function ProjectPlanner({ brand }: {brand: Brand}) {
  const brief = collection[brand];
  const [choice, setChoice] = useState(0);
  const option = brief.ideas[choice];
  const image = brief.images[option.image];
  return (
    <section className="p5-planner" aria-labelledby="planner-heading"
      style={{ "--p5-accent": brief.ink } as CSSProperties}>
      <div className="p5-plan-image">
        <img src={image.src} alt={image.alt} loading="lazy" width={image.width} height={image.height}/>
      </div>
      <div id="project-planner" className="p5-plan-panel" data-family-bar-yield="">
        <p className="p5-kicker">{brief.tool}</p>
        <h2 id="planner-heading">{brief.question}</h2>
        <div className="p5-choices" data-count={brief.ideas.length} role="group" aria-labelledby="planner-heading">
          {brief.ideas.map((item, n) => <button type="button" key={item.name} aria-pressed={n === choice}
             onClick={() => setChoice(n)}>{item.name}</button>)}
        </div>
        <div aria-live="polite" aria-atomic="true" className="p5-answer">
          <h3>{option.headline}</h3>
          <p>{option.answer}</p>
          <a href={option.link}>{option.action}<span aria-hidden="true"> ↗</span></a>
        </div>
        <div className="p5-actions">
          <a data-cta="instant-estimate" href={option.estimate}>{option.cta}</a>
          <a href={brief.request}>Request a quote</a>
        </div>
      </div>
    </section>
  );
}
