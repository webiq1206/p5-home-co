"use client";

/**
 * The guided estimator, as the customer uses it.
 *
 * One decision per screen. A card tap answers and moves on, so a standard
 * project is a handful of taps and a four-field contact form. Nothing here
 * knows a price: the selections are posted to the server, which prices them
 * and returns the customer's view (see app/lib/estimator/submit.ts).
 *
 * The same component serves every brand. A brand is the `brand` prop and the
 * two accent colors it sets as CSS variables.
 */

import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import { trackAcceptedInquiry } from "@/app/analytics";
import { plannerAnswers } from "./plannerAnswers";
import { BRAND_CONFIGS, familyOrigins, type BrandConfig } from "@/app/lib/estimator/brands";
import { FLOWS, tradeCards } from "@/app/lib/estimator/flows";
import {
  TIER_LABELS,
  isVisible,
  resolveAnswers,
  type Answers,
  type CustomerEstimate,
  type ProjectFlow,
  type PropertyFacts,
  type Question,
  type Tier,
} from "@/app/lib/estimator/types";
import { captureAttribution } from "@/lib/p5/browserAttribution";
import { readCabinets, cabinetProject } from "@/app/lib/estimator/cabinetChoices";
import { PlanningReview, Measure } from "./PlanningReview";
import { safeSelection, display, usePrices } from "./planning";
import EstimateView from "./EstimateView";
import styles from "./GuidedEstimator.module.css";

type Step =
  | { kind: "trade" }
  | { kind: "project" }
  | { kind: "address" }
  | { kind: "question"; question: Question }
  | { kind: "finish" }
  | { kind: "review" }
  | { kind: "contact" };

type Suggestion = { placeId: string; street: string; rest: string };

const TIERS: Tier[] = ["builder", "mid", "high", "luxury"];

function randomKey(): string {
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
}

/** Attribution the page was opened with. Click ids and campaign tags only, never a person. */
function readAttribution(): Record<string, string> {
  const out: Record<string, string> = {};
  try {
    const params = new URLSearchParams(window.location.search);
    const keys = ["utm_source", "utm_medium", "utm_campaign", "utm_term", "utm_content", "gclid", "gbraid", "wbraid", "fbclid", "landing_page", "referrer"];
    // A framing site also passes what it remembered from the visitor's first page, as first_<name>.
    for (const key of [...keys, ...keys.filter((k) => k !== "fbclid").map((k) => `first_${k}`)]) {
      const value = params.get(key);
      if (value) out[key] = value.slice(0, 300);
    }
    if (!out.landing_page) out.landing_page = window.location.pathname;
    if (!out.referrer && document.referrer) out.referrer = document.referrer.slice(0, 300);
  } catch {
    // Attribution is optional.
  }
  return out;
}

/** Said on the opening screens, so nobody with drawings thinks the questions are the only way in. */
const UPLOAD_HINT = "Have plans or a written scope? Answer a few questions for your range, then add your files on the estimate.";

/** Start the clock at the customer's first tap, for the completion-time measure. */
function markStart(startedAt: { current: number | null }) {
  if (startedAt.current === null) startedAt.current = Date.now();
}

function Cards({
  options,
  selected,
  onPick,
  label,
  images,
}: {
  options: { id: string; label: string; hint?: string; image?: string }[];
  selected: string | undefined;
  onPick: (id: string) => void;
  label: string;
  images: Set<string>;
}) {
  const layout = options.length <= 3 ? "stack" : options.length === 4 ? "grid" : "rows";
  return (
    <div
      className={styles.cards}
      role="radiogroup"
      aria-label={label}
      data-count={options.length}
      // Up to three options stack as full-width photo tiles, four make a 2 x 2 grid, and five
      // or more become compact rows with a thumbnail, so every screen fits without scrolling.
      data-layout={layout}
      // Options with no photograph (the plans question) are words only, so their cards stay compact.
      data-photos={options.some((o) => o.image && images.has(o.image)) ? undefined : "none"}
      style={
        {
          "--ge-count": options.length,
          "--ge-rows": options.length === 4 ? 2 : options.length,
          "--ge-rows-wide": Math.ceil(options.length / 2),
        } as React.CSSProperties
      }
    >
      {options.map((option) => {
        const src = option.image && images.has(option.image) ? `/estimator/img/${option.image}.webp` : null;
        // The same photograph at 320px (public/estimator/img/320) for the small row thumbnails and phones.
        const srcSet = src ? `/estimator/img/320/${option.image}.webp 320w, ${src} 640w` : undefined;
        return (
          <button
            key={option.id}
            type="button"
            role="radio"
            aria-checked={selected === option.id}
            className={styles.card}
            data-selected={selected === option.id || undefined}
            data-photo={src ? "yes" : undefined}
            onClick={() => onPick(option.id)}
          >
            {/* Small, fixed-size option photos served as static WebP: the image optimizer adds nothing here. */}
            {/* eslint-disable-next-line @next/next/no-img-element */}
            {src ? <img className={styles.cardImage} src={src} srcSet={srcSet} sizes={layout === "rows" ? "104px" : layout === "grid" ? "(min-width: 768px) 430px, 50vw" : "(min-width: 768px) 290px, 100vw"} alt={`${option.label}, home project estimate in Boise, Idaho`} loading="lazy" decoding="async" width={480} height={360} /> : null}
            <span className={styles.cardText}>
              <span className={styles.cardLabel}>{option.label}</span>
              {option.hint ? <span className={styles.cardHint}>{option.hint}</span> : null}
            </span>
          </button>
        );
      })}
    </div>
  );
}

/**
 * A number a person can type. The field holds what was typed until they leave
 * it or press Enter; only then is it brought inside the limits and onto the
 * step. Clamping on every keystroke turned "3" into the minimum before the
 * rest of "3000" could be typed.
 */
function TypedNumber({ value, min, max, step, className, onCommit }: { value: number; min: number; max: number; step: number; className: string; onCommit: (n: number) => void }) {
  // What is being typed, or null when the field simply shows the answer.
  const [draft, setDraft] = useState<string | null>(null);
  const commit = () => {
    const n = Number(draft);
    if (draft !== null && draft.trim() !== "" && Number.isFinite(n)) onCommit(n);
    setDraft(null);
  };
  return (
    <input
      className={className}
      type="number"
      inputMode="numeric"
      min={min}
      max={max}
      step={step}
      value={draft ?? String(value)}
      onChange={(e) => setDraft(e.target.value)}
      onBlur={commit}
      onKeyDown={(e) => {
        if (e.key === "Enter") {
          e.preventDefault();
          commit();
        }
      }}
    />
  );
}

export default function GuidedEstimator({
  brand,
  images,
  initialProject,
  initialTrade,
  embedded = false,
}: {
  brand: Pick<BrandConfig, "id" | "name" | "accent" | "accentInk" | "phoneDisplay" | "phoneTel" | "heading" | "intro" | "projects">;
  /** Image names that exist under /estimator/img. A card without one is a text card. */
  images: string[];
  initialProject?: string | null;
  /** Opens on this trade's list of projects, as if the visitor had already answered the first question. */
  initialTrade?: string | null;
  embedded?: boolean;
}) {
  const flows = useMemo(() => brand.projects.map((id) => FLOWS.find((f) => f.id === id)).filter((f): f is ProjectFlow => Boolean(f)), [brand.projects]);
  const preset = flows.find((f) => f.id === initialProject) ?? (flows.length === 1 ? flows[0] : null);
  const trades = useMemo(() => tradeCards(brand.projects), [brand.projects]);
  const startTrade = !preset && trades.length > 1 && flows.filter((f) => f.group === initialTrade).length > 1 ? (initialTrade as string) : null;
  const [trade, setTrade] = useState<string | null>(preset ? preset.group : startTrade ?? (trades.length === 1 ? trades[0].id : null));
  const [flow, setFlow] = useState<ProjectFlow | null>(preset);
  const [taskGroup, setTaskGroup] = useState<string | null>(null);
  const [namesDone,names]=useState(false);
  const [shortList, setShortList] = useState(false);
  const [narrowTasks, setNarrowTasks] = useState(false);
  const [activeJob, setActiveJob] = useState("");
  const [answers, setAnswers] = useState<Answers>({});
  const [tier, setTier] = useState<Tier>("mid");
  const [address, setAddress] = useState("");
  const [property, setProperty] = useState<PropertyFacts | null>(null);
  // A visitor who chose a trade on the page before starts on the second screen; Back still reaches the first.
  const [index, setIndex] = useState(startTrade ? 1 : 0);
  const [cabinet,setCabinet]=useState("");
  const looks=flow && cabinetProject(flow.id) ? readCabinets(cabinet) : [];
  const [recap, setRecap] = useState("");
  const plannerApplied = useRef(false);
  useEffect(() => {
    if (!embedded || !initialProject || plannerApplied.current || index !== 0) return;
    const site = BRAND_CONFIGS[brand.id]?.site;
    if (!site || brand.id === "p5") return;
    const www = site.replace("https://", "https://www.");
    const parentOrigin = document.referrer.startsWith(www + "/") ? www : site;
    const receive = (event: MessageEvent) => {
      if (event.source !== window.parent || event.origin !== parentOrigin) return;
      if (plannerApplied.current || event.data?.type !== "p5-plan" || event.data.project !== initialProject) return;
      const plan = plannerAnswers(brand.id, initialProject, event.data.values);
      if (!plan) return;
      plannerApplied.current = true;
      setAnswers(plan.answers);
      setRecap(plan.recap);
      if (plan.answers.tasks) {
        const selected = plan.answers.tasks as Record<string, number>;
        const tasks = preset?.questions.find((q) => q.kind === "tasks");
        if (tasks?.kind === "tasks") setTaskGroup(tasks.options.find((o) => selected[o.id])?.group ?? null);
      }
    };
    window.addEventListener("message", receive);
    window.parent.postMessage({ type: "p5-plan-ready", project: initialProject }, parentOrigin);
    return () => window.removeEventListener("message", receive);
  }, [brand.id, embedded, initialProject, index, preset]);

  const [direction, setDirection] = useState<"forward" | "back">("forward");
  const [estimate, setEstimate] = useState<CustomerEstimate | null>(null);
  const [contact, setContact] = useState({ firstName: "", lastName: "", email: "", phone: "", marketingConsent: false, company_website: "" });
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [sending, setSending] = useState(false);
  const [failure, setFailure] = useState("");
  const startedAt = useRef<number | null>(null);
  const session = useRef("");
  const clientKey = useRef("");
  const attribution = useRef<Record<string, string>>({});
  const heading = useRef<HTMLHeadingElement>(null);
  const imageSet = useMemo(() => new Set(images), [images]);
  const shell = useRef<HTMLDivElement>(null);

  // A question screen is exactly as tall as the viewport below wherever the
  // estimator starts (under the site header, or at the top of an embed), so
  // nothing for the step is below the fold.
  //
  // Framed in a brand site, the estimator cannot see that page's viewport: its
  // own window is the frame, which is as tall as we tell the page to make it.
  // So the framing page says how much room there is (EstimatorFrame on each
  // site), and a question screen takes exactly that.
  const room = useRef<number | null>(null);
  useEffect(() => {
    const fit = () => {
      const node = shell.current;
      if (!node) return;
      const available = embedded ? room.current ?? 640 : window.innerHeight - Math.max(0, node.getBoundingClientRect().top + window.scrollY);
      // Use the space the parent actually gives this frame, even before the frame resizes.
      // A two-row tab strip and six repair cards do not fit most phone frames.
      setNarrowTasks(node.clientWidth < 720 || available < 640);
      setShortList(node.clientWidth < 720 && (node.clientWidth < 390 || available < 720));
      if (embedded) {
        node.style.setProperty("--ge-height", `${room.current ?? 640}px`);
        return;
      }
      const top = Math.max(0, node.getBoundingClientRect().top + window.scrollY);
      node.style.setProperty("--ge-height", `${Math.max(480, window.innerHeight - top)}px`);
    };
    const onMessage = (event: MessageEvent) => {
      if (!embedded || event.source !== window.parent) return;
      if (event.origin !== window.location.origin && !familyOrigins().includes(event.origin)) return;
      const data = event.data as { type?: unknown; height?: unknown } | null;
      if (!data || data.type !== "p5-estimator-viewport" || typeof data.height !== "number" || !Number.isFinite(data.height)) return;
      room.current = Math.min(1400, Math.max(480, Math.round(data.height)));
      fit();
    };
    fit();
    window.addEventListener("resize", fit);
    window.addEventListener("message", onMessage);
    window.visualViewport?.addEventListener("resize", fit);
    return () => {
      window.removeEventListener("resize", fit);
      window.removeEventListener("message", onMessage);
      window.visualViewport?.removeEventListener("resize", fit);
    };
  }, [embedded, estimate]);

  const report = useCallback(
    (name: string, extra: { step?: string; project?: string | null } = {}) => {
      const project = extra.project ?? flow?.id ?? null;
      const payload = { session: session.current, brand: brand.id, project, name, step: extra.step ?? null, attribution: attribution.current };
      try {
        const blob = new Blob([JSON.stringify(payload)], { type: "application/json" });
        if (!navigator.sendBeacon?.("/api/estimator/event", blob)) void fetch("/api/estimator/event", { method: "POST", body: JSON.stringify(payload), keepalive: true });
      } catch {
        // Analytics never interrupts the customer.
      }
      // Advertising and analytics tags get the event name and project only.
      const event = { type: "p5-estimator", name: `estimator_${name}`, brand: brand.id, project };
      try {
        (window as unknown as { gtag?: (...args: unknown[]) => void }).gtag?.("event", event.name, { estimator_brand: brand.id, estimator_project: project ?? "" });
        if (embedded && window.parent !== window) window.parent.postMessage(event, "*");
      } catch {
        // Same.
      }
    },
    [brand.id, embedded, flow],
  );

  useEffect(() => {
    session.current = randomKey();
    clientKey.current = randomKey();
    // On our own site the visitor usually landed on another page first: use what the site
    // remembered for the visit. Framed in a brand site, that site passes the same in the address.
    const remembered = embedded ? {} : Object.fromEntries(Object.entries(captureAttribution()).filter((entry): entry is [string, string] => typeof entry[1] === "string" && entry[1].length > 0));
    attribution.current = { ...remembered, ...readAttribution() };
    report("started");
    // Run once on mount.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const resolved = useMemo(() => (flow ? resolveAnswers(flow, answers) : {}), [flow, answers]);

  const steps = useMemo<Step[]>(() => {
    const list: Step[] = [];
    if (!preset) {
      if (trades.length > 1) list.push({ kind: "trade" });
      // A trade with one project goes straight to that project's questions.
      if (trade && flows.filter((f) => f.group === trade).length > 1) list.push({ kind: "project" });
    }
    if (!flow) return list;
    list.push({ kind: "address" });
    for (const question of flow.questions) if (isVisible(question, resolved)) list.push({ kind: "question", question });
    if (flow.usesFinish) list.push({ kind: "finish" });
    list.push({ kind: "review" }, { kind: "contact" });
    return list;
  }, [flow, flows, preset, resolved, trade, trades.length]);

  const step = steps[Math.min(index, steps.length - 1)];
  const stepName = step.kind === "question" ? step.question.id : step.kind;

  const [measuring,measure]=useState(false);
  const [restored,ready]=useState(false);
  const [editing,setEditing]=useState(false);
  const draftKey=["p5-progress-v2",brand.id,initialProject||"",initialTrade||""].join(":");
  const nameStep=shortList && step.kind==="contact" && !namesDone;
  const compactTasks = shortList || (flow?.id === "handyman" && narrowTasks);
  const job=flow?.id==="handyman" && stepName==="tasks" && Object.keys(resolved.tasks||{}).length>0;
  const live=usePrices(brand.id,job?[{project:"handyman",tier,answers:resolved}]:[],property);
  useEffect(()=>{
    try {
      const hash=new URLSearchParams(location.hash.slice(1));
      const navigation = (performance.getEntriesByType("navigation")[0] as PerformanceNavigationTiming | undefined)?.type;
      // A rebuilt iframe reports "navigate" even on a parent reload or Back.
      const reload = navigation === "reload" || navigation === "back_forward" || (embedded && hash.get("resume") === "1");
      const incoming=readCabinets(hash.get("cabinet"));
      if(incoming.length)setCabinet(incoming.map(x=>x.code).join("|"));
      // Direct repair links skip the optional address. Back still opens it.
      if (preset?.id === "handyman" && hash.has("repair-list")) {
        // Fall back to the list if a draft expired or storage is unavailable.
        setIndex(1);
        if (!reload) {
          const saved = JSON.parse(sessionStorage.getItem(draftKey) || "null");
          if (saved?.project === "handyman" && Date.now() - saved.time < 86400000) {
            const prior = resolveAnswers(preset, saved.answers || {});
            if (prior.tasks) setAnswers({tasks: prior.tasks});
          }
          return;
        }
      }
      // Only a visitor-selected run sets a size. Finishes are preferences.
      const run=hash.get("run");
      if(incoming.length && preset?.id==="kitchen-cabinets" && run &&
         ["small","medium","large"].includes(run) && !reload && !hash.has("resume")) {
        setAnswers({size:run});
        return;
      }
      const design=hash.get("design");
      if(design && preset && !embedded){
        const a=safeSelection(JSON.parse(design));
        if(a?.project===preset.id){
          setAnswers(a.answers);setTier(a.tier);
          setIndex(1+preset.questions.filter(q=>isVisible(q,a.answers)).length+Number(preset.usesFinish));
          history.replaceState(history.state,"",location.pathname+location.search);
          return;
        }
      }
      if(hash.has("newPlan") && !reload)return;
      const d=JSON.parse(sessionStorage.getItem(draftKey)||"null");
      const f=flows.find(x=>x.id===d?.project);
      if(!f || (preset && f.id!==preset.id) || !Number.isFinite(d.time) || Date.now()-d.time>86400000 || !TIERS.includes(d.tier))return;
      if((reload && typeof d.cabinet==="string") || (!incoming.length && !hash.has("cabinet")))setCabinet(readCabinets(d.cabinet).map(x=>x.code).join("|"));
      const values=resolveAnswers(f,d.answers||{});
      const offset=preset?0:Number(trades.length>1)+Number(flows.filter(x=>x.group===f.group).length>1);
      const names=["address",...f.questions.filter(q=>isVisible(q,values)).map(q=>q.id),...(f.usesFinish?["finish"]:[]),"review","contact"];
      let dest=names.indexOf(d.step);
      if(dest<0)return;
      if(f.id==="handyman"&&!Object.keys(values.tasks||{}).length)dest=Math.min(1,dest);
      setTrade(f.group);setFlow(f);setTier(d.tier);
      setAnswers(Object.fromEntries(Object.entries(values).filter(([key])=>Object.hasOwn(d.answers,key))));
      setIndex(offset+dest);
      if(typeof d.key==="string"&&/^[a-f0-9]{32}$/.test(d.key))clientKey.current=d.key;
    }catch{ /* Storage may be disabled in a frame. */ }
    finally{ready(true)}
  },[draftKey,embedded,flows,preset,trades.length]);
  useEffect(()=>{
    if(!restored)return;
    try{
      if(estimate || !flow){sessionStorage.removeItem(draftKey);return}
      sessionStorage.setItem(draftKey,JSON.stringify({time:Date.now(),project:flow.id,tier,answers,cabinet,step:stepName,key:clientKey.current}));
    }catch{ /* The estimator also runs without storage. */ }
  },[draftKey,flow,answers,stepName,tier,estimate,restored,cabinet]);
  const reset=()=>{
    setCabinet("");names(false);setFlow(preset);setTrade(preset?.group??startTrade??(trades.length===1?trades[0].id:null));
    setAnswers({});setAddress("");setProperty(null);setRecap("");setTier("mid");setTaskGroup(null);setActiveJob("");
    setContact({firstName:"",lastName:"",phone:"",email:"",company_website:"",marketingConsent:false});
    setErrors({});setFailure("");setEditing(false);measure(false);clientKey.current=randomKey();setIndex(startTrade?1:0);
    plannerApplied.current=true;
  };
  useEffect(() => {
    heading.current?.focus({ preventScroll: true });
    // A phone scrolls the page when the keyboard opens. Each new step starts back at the top,
    // so the whole step is in view again.
    window.scrollTo(0, 0);
    if (embedded) {
      try {
        window.parent.postMessage({ type: "p5-estimator-step" }, "*");
      } catch {
        // Not framed.
      }
    }
    if (flow && !estimate && restored) report("step_viewed", { step: stepName });
    // Report each screen once, when it appears.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [index, flow?.id, Boolean(estimate), restored]);

  const touch = () => markStart(startedAt);
  const go = (next: number) => {
    setDirection(next > index ? "forward" : "back");
    setIndex(Math.max(0, next));
  };
  const forward = () => {
    measure(false);
    if(editing){
      setEditing(false);
      // A changed scope can expose new dependent questions.
      go(steps.length-2);
    }else go(index + 1);
  };
  const back = () => {
    if(step.kind==="contact"&&shortList&&namesDone){names(false);return}
    names(false);
    if(measuring){measure(false);return}
    if(editing){setEditing(false);go(steps.length-2);return}
    if (index === 0) return;
    const previous = steps[index - 1].kind;
    if (previous === "project" || previous === "trade") {
      setFlow(null);
      setAnswers({});
    }
    if (previous === "trade") setTrade(null);
    go(index - 1);
  };

  const chooseProject = (picked: ProjectFlow) => {
    touch();
    setFlow(picked);
    setAnswers({});
    setTaskGroup(null);
    report("project_selected", { project: picked.id });
    forward();
  };

  const chooseTrade = (id: string) => {
    touch();
    setTrade(id);
    const inTrade = flows.filter((f) => f.group === id);
    if (inTrade.length === 1) return chooseProject(inTrade[0]);
    setFlow(null);
    forward();
  };

  const answer = (id: string, value: Answers[string], advance: boolean) => {
    touch();
    if (recap && ["size", "scope", "tasks", "sqft"].includes(id)) setRecap("");
    const next={...answers,[id]:value};
    setAnswers(next);
    if(editing && advance && flow){
      const visible=flow.questions.filter(q=>isVisible(q,resolveAnswers(flow,next)));
      const extra=visible.findIndex(q=>!steps.some(st=>st.kind==="question"&&st.question.id===q.id));
      if(extra>=0){
        setEditing(false);go(steps.findIndex(st=>st.kind==="address")+1+extra);return
      }
      setEditing(false);go(steps.findIndex(st=>st.kind==="address")+1+visible.length+Number(flow.usesFinish));return
    }
    if (advance) forward();
  };

  // ------------------------------------------------------------- address
  const [suggestions, setSuggestions] = useState<Suggestion[]>([]);
  const [lookingUp, setLookingUp] = useState(false);
  const picked = useRef("");
  useEffect(() => {
    const query = address.trim();
    if (step.kind !== "address" || query.length < 4 || query === picked.current) {
      setSuggestions([]);
      return;
    }
    const controller = new AbortController();
    const timer = setTimeout(() => {
      fetch(`/api/estimator/address?q=${encodeURIComponent(query)}&session=${session.current}`, { signal: controller.signal })
        .then((r) => r.json())
        .then((json: { suggestions?: Suggestion[] }) => setSuggestions((json.suggestions ?? []).slice(0, 5)))
        .catch(() => undefined);
    }, 220);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [address, step.kind]);

  const pickSuggestion = async (s: Suggestion) => {
    touch();
    setSuggestions([]);
    setLookingUp(true);
    let full = `${s.street}, ${s.rest}`;
    try {
      const json = (await (await fetch(`/api/estimator/address?placeId=${encodeURIComponent(s.placeId)}&session=${session.current}`)).json()) as { address?: string | null };
      if (json.address) full = json.address;
    } catch {
      // The suggestion text is a usable address on its own.
    }
    picked.current = full;
    setAddress(full);
    report("address_selected");
    try {
      const json = (await (await fetch(`/api/estimator/property?address=${encodeURIComponent(full)}`)).json()) as { property?: PropertyFacts | null };
      setProperty(json.property ?? null);
      if (!json.property) forward();
    } catch {
      setProperty(null);
      forward();
    } finally {
      setLookingUp(false);
    }
  };

  // An address typed by hand still gets its public record, in the background:
  // the customer is not held up, and the record is attached unconfirmed.
  const continueWithTypedAddress = () => {
    const typed = address.trim();
    if (typed.length >= 8 && !property) {
      fetch(`/api/estimator/property?address=${encodeURIComponent(typed)}`)
        .then((r) => r.json())
        .then((json: { property?: PropertyFacts | null }) => setProperty((current) => current ?? json.property ?? null))
        .catch(() => undefined);
    }
    forward();
  };

  const confirmProperty = (correct: boolean) => {
    if (!property) return forward();
    if (correct) {
      setProperty({ ...property, confirmed: true });
      report("property_confirmed");
      // A confirmed living area answers the question that asks for it.
      const target = flow?.questions.find((q) => q.kind === "number" && q.prefill === "homeSqft");
      if (target && target.kind === "number" && property.livingSqft) {
        const fitted = Math.min(target.max, Math.max(target.min, Math.round(property.livingSqft / target.step) * target.step));
        setAnswers((current) => ({ ...current, [target.id]: fitted }));
      }
    } else {
      // The customer said the record is wrong, so none of it is used.
      setProperty(null);
    }
    forward();
  };

  // ------------------------------------------------------------- submit
  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!flow || sending) return;
    const found: Record<string, string> = {};
    if (!contact.firstName.trim()) found.firstName = "Enter your first name.";
    if (!contact.lastName.trim()) found.lastName = "Enter your last name.";
    if(nameStep){
      setErrors(found);
      if(Object.keys(found).length)document.getElementById("ge-"+Object.keys(found)[0])?.focus();
      else {names(true);heading.current?.focus({preventScroll:true})}
      return;
    }
    if(shortList&&(found.firstName||found.lastName)){names(false);setErrors(found);return}
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(contact.email.trim())) found.email = "Enter a valid email address.";
    if (contact.phone.replace(/\D/g, "").replace(/^1(?=\d{10}$)/, "").length !== 10) found.phone = "Enter a 10-digit phone number.";
    setErrors(found);
    if (Object.keys(found).length) {
      document.getElementById(`ge-${Object.keys(found)[0]}`)?.focus();
      return;
    }
    setSending(true);
    setFailure("");
    report("contact_submitted");
    try {
      const response = await fetch("/api/estimator/submit", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          brand: brand.id,
          project: flow.id,
          tier,
          answers: resolved,
          ...(looks.length ? { cabinet } : {}),
          address: address.trim() || null,
          property,
          contact: { firstName: contact.firstName, lastName: contact.lastName, email: contact.email, phone: contact.phone, marketingConsent: contact.marketingConsent },
          company_website: contact.company_website,
          clientKey: clientKey.current,
          attribution: attribution.current,
          elapsedMs: startedAt.current ? Date.now() - startedAt.current : null,
        }),
      });
      const json = (await response.json()) as { ok?: boolean; estimate?: CustomerEstimate; error?: string; errors?: { field: string; message: string }[] };
      if (json.ok && json.estimate) {
        setEstimate(json.estimate);
        // A duplicate submission returns the saved estimate with 200. Restore
        // its result UI without reporting another lead on this site or its host.
        // Only 201 proves that the server created a new durable estimate.
        if (response.status === 201) {
          report("completed");
          // A framed estimator leaves its conversion to the site that frames it.
          if (!embedded) trackAcceptedInquiry("instant_estimator");
        }
        window.scrollTo?.({ top: 0 });
      } else if (json.errors?.length) {
        setErrors(Object.fromEntries(json.errors.map((e) => [e.field, e.message])));
      } else {
        setFailure(json.error ?? `We could not prepare your estimate just now. Please call ${brand.phoneDisplay}.`);
      }
    } catch {
      setFailure(`We could not reach the server. Check your connection and try again, or call ${brand.phoneDisplay}.`);
    } finally {
      setSending(false);
    }
  };

  const style = { "--ge-accent": brand.accent, "--ge-accent-ink": brand.accentInk } as React.CSSProperties;

  if (estimate) {
    return (
      <div className={styles.shell} style={style} data-embedded={embedded || undefined}>
        <EstimateView estimate={estimate} phoneDisplay={brand.phoneDisplay} phoneTel={brand.phoneTel} fresh onCall={() => report("consultation_requested")} />
      </div>
    );
  }

  const progress = steps.length > 1 ? Math.round((index / (steps.length - 1)) * 100) : 0;
  let title = "";
  let help: string | undefined;
  let body: React.ReactNode = null;
  let primary: React.ReactNode = null;

  if (step.kind === "trade") {
    title = "What type of project are you planning?";
    help = UPLOAD_HINT;
    body = <Cards options={trades} selected={trade ?? undefined} onPick={chooseTrade} label="Kind of project" images={imageSet} />;
  } else if (step.kind === "project") {
    title = "Which project are you planning?";
    help = UPLOAD_HINT;
    body = (
      <Cards
        options={flows.filter((f) => f.group === trade).map((f) => ({ id: f.id, label: f.title, hint: f.blurb, image: f.image }))}
        selected={flow?.id}
        onPick={(id) => chooseProject(flows.find((f) => f.id === id)!)}
        label="Project"
        images={imageSet}
      />
    );
  } else if (step.kind === "address") {
    const facts = property
      ? [
          property.county ? `${property.county} County` : null,
          property.jurisdiction ?? null,
          property.livingSqft ? `about ${property.livingSqft.toLocaleString("en-US")} sq ft` : null,
          property.yearBuilt ? `built in ${property.yearBuilt}` : null,
          property.stories ? `${property.stories} ${property.stories === 1 ? "story" : "stories"}` : null,
          property.bedrooms ? `${property.bedrooms} ${property.bedrooms === 1 ? "bedroom" : "bedrooms"}` : null,
          property.bathrooms ? `${property.bathrooms} ${property.bathrooms === 1 ? "bathroom" : "bathrooms"}` : null,
          property.hasBasement === true ? "a basement" : property.hasBasement === false ? "no basement" : null,
          property.lotAcres ? `a ${property.lotAcres} acre lot` : null,
        ].filter(Boolean)
      : [];
    if (property && facts.length) {
      title = "We found your property";
      help = `Public records show ${facts.join(", ")}. Is this the right property?`;
      body = (
        <div className={styles.confirm}>
          <p className={styles.address}>{address}</p>
          <div className={styles.row}>
            <button type="button" className={styles.primary} onClick={() => confirmProperty(true)}>
              Yes, that is right
            </button>
            <button type="button" className={styles.secondary} onClick={() => confirmProperty(false)}>
              No, that is off
            </button>
          </div>
          <p className={styles.fine}>From {property.source}. We confirm everything in person before any work.</p>
        </div>
      );
    } else {
      title = "Where is the project?";
      help = looks.length ? (looks.length===1 ? "Design preference · "+looks[0].label : looks.length+" cabinet designs saved for review.") : recap ? "From your plan · " + recap : "An address helps us check property details. You can also estimate without one.";
      body = (
        <div className={styles.field}>
          {!!looks.length && <button type="button" className={styles.clearPlan} onClick={()=>{
            setCabinet("");
            history.replaceState(history.state,"",location.pathname+location.search);
          }}>Remove cabinet preferences</button>}
          {recap && <button type="button" className={styles.clearPlan} onClick={() => {
            setRecap("");
            setAnswers({});
            setTaskGroup(null);
            setActiveJob("");
            const site = BRAND_CONFIGS[brand.id].site;
            const www = site.replace("https://", "https://www.");
            window.parent.postMessage({ type: "p5-plan-cleared" }, document.referrer.startsWith(www + "/") ? www : site);
          }}>Clear plan choices</button>}
          <label htmlFor="ge-address" className={styles.label}>
            Property address <span className={styles.optional}>(optional)</span>
          </label>
          <input
            id="ge-address"
            className={styles.input}
            value={address}
            onChange={(e) => {
              touch();
              setAddress(e.target.value);
            }}
            autoComplete="street-address"
            inputMode="text"
            enterKeyHint="next"
            placeholder="123 Main St, Boise"
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault();
                continueWithTypedAddress();
              }
            }}
          />
          {suggestions.length ? (
            <ul className={styles.suggestions} aria-label="Address suggestions">
              {suggestions.map((s) => (
                <li key={s.placeId}>
                  <button type="button" className={styles.suggestion} onClick={() => void pickSuggestion(s)}>
                    <strong>{s.street}</strong> <span>{s.rest}</span>
                  </button>
                </li>
              ))}
            </ul>
          ) : null}
          {lookingUp ? (
            <p className={styles.fine} role="status">
              Looking up your home...
            </p>
          ) : null}
          <button type="button" className={styles.primary} disabled={lookingUp} onClick={continueWithTypedAddress}>
            {address.trim() ? "Continue" : "Skip for now"}
          </button>
        </div>
      );
    }
  } else if (step.kind === "question") {
    const q = step.question;
    title = q.prompt;
    // Nobody should have to guess a measurement: a best estimate is enough, and it is confirmed later.
    help = q.kind === "number" ? [q.help, "Approximate is fine."].filter(Boolean).join(" ") : q.help;
    if (q.kind === "choice") {
      if(q.id==="plans"){
        title="Do you have plans?";
        help="We include any design and engineering still needed.";
      }
      body = <Cards options={q.id==="plans"?q.options.map((o,i)=>({...o,label:["Permit-ready plans","Design only","No plans yet"][i],hint:["Designed and engineered","Engineering still needed","Include design and engineering"][i]})):q.options} selected={answers[q.id] as string | undefined} onPick={(id) => answer(q.id, id, true)} label={q.prompt} images={imageSet} />;
    } else if (q.kind === "number") {
      if(q.unit==="sq ft"&&flow)title=({"addition":"Addition area","whole-home":"Area to renovate","basement-finish":"Area to finish","garage-shop":"Garage or shop area","flooring":"Floor area"} as Record<string,string>)[flow.id]||title;
      if(q.id==="rooms")title="Rooms to paint";
      if (flow?.id === "custom-home" && q.id === "sqft") {
        title = "Heated living area";
        help = "Exclude the garage. We verify area.";
      }
      const value = Number(resolved[q.id] ?? q.default);
      const set = (n: number) => answer(q.id, Math.min(q.max, Math.max(q.min, n)), false);
      body = (
        <div className={styles.number}>
          {q.presets ? (
            <div className={styles.chips} role="group" aria-label="Common sizes">
              {q.presets.map((p) => (
                <button key={p} type="button" className={styles.chip} data-selected={value === p || undefined} aria-pressed={value === p} onClick={() => set(p)}>
                  {p.toLocaleString("en-US")}
                </button>
              ))}
            </div>
          ) : null}
          <div className={styles.stepper}>
            <button type="button" className={styles.stepButton} aria-label={`Less ${q.unit}`} onClick={() => set(value - q.step)} disabled={value <= q.min}>
              &minus;
            </button>
            <label className={styles.stepValue}>
              <span className={styles.srOnly}>
                {q.prompt} ({q.unit})
              </span>
              <TypedNumber className={styles.stepInput} min={q.min} max={q.max} step={q.step} value={value} onCommit={set} />
              <span className={styles.stepUnit}>{q.unit}</span>
            </label>
            <button type="button" className={styles.stepButton} aria-label={`More ${q.unit}`} onClick={() => set(value + q.step)} disabled={value >= q.max}>
              +
            </button>
          </div>
        </div>
      );
      if(q.unit==="sq ft"){
        if(measuring){
          title="Measure your space"; help="This estimate accepts "+q.min+" to "+q.max+" sq ft.";
          body=<Measure apply={(area)=>{if(area<q.min||area>q.max)return;set(Math.round(area/q.step)*q.step);measure(false)}} min={q.min} max={q.max}/>;
        }else body=<>{body}<button className={styles.measure} type="button" onClick={()=>measure(true)}>Help me measure</button></>;
      }
      primary = measuring ? <button type="button" className={styles.secondary} onClick={()=>measure(false)}>Cancel</button> : (
        <button key="continue" type="button" className={styles.primary} onClick={forward}>
          Continue
        </button>
      );
    } else {
      const counts = (answers[q.id] ?? {}) as Record<string, number>;
      const total = Object.values(counts).reduce((s, n) => s + n, 0);
      const setCount = (id: string, n: number, max: number) => {
        const next = { ...counts, [id]: Math.min(max, Math.max(0, n)) };
        if (!next[id]) delete next[id];
        setActiveJob(id);
        answer(q.id, next, false);
      };
      const groups = [...new Set(q.options.map((o) => o.group))];
      // On restore, reveal a selected job even if it belongs to a later tab.
      const savedJob = q.options.find((o) => counts[o.id]);
      const open = taskGroup && groups.includes(taskGroup) ? taskGroup : savedJob?.group ?? groups[0];
      const inGroup = (group: string) => q.options.filter((o) => o.group === group).reduce((sum, o) => sum + (counts[o.id] ?? 0), 0);
      // Keep all quantities while short screens browse by job instead of compressing the cards.
      const currentJob = q.options.find((o) => o.id === activeJob)
        ?? savedJob ?? q.options[0];
      if (compactTasks) title = "Build your repair list";
      body = (
        <div className={styles.tasks}>
          {compactTasks ? (
            <label className={styles.jobPicker}>
              {total ? `Your list: ${total} ${total === 1 ? "item" : "items"}. Add or edit a job` : "Choose a job to add or edit"}
              <select value={currentJob.id} onChange={(e) => {
                const job = q.options.find((o) => o.id === e.target.value);
                if (job) { setActiveJob(job.id); setTaskGroup(job.group); }
              }}>
                {groups.map((group) => (
                  <optgroup label={group} key={group}>
                    {q.options.filter((o) => o.group === group).map((o) => (
                      <option key={o.id} value={o.id}>{counts[o.id] ? counts[o.id] + " × " : ""}{o.label}</option>
                    ))}
                  </optgroup>
                ))}
              </select>
            </label>
          ) : (
          <div className={styles.tabs} role="tablist" aria-label="Kinds of job">
            {groups.map((group) => (
              <button key={group} type="button" role="tab" aria-selected={group === open} className={styles.tab} data-selected={group === open || undefined} onClick={() => { setTaskGroup(group); setActiveJob(q.options.find((o) => o.group === group && counts[o.id])?.id ?? q.options.find((o) => o.group === group)?.id ?? ""); }}>
                {group}
                {inGroup(group) ? <span className={styles.badge}>{inGroup(group)}</span> : null}
              </button>
            ))}
          </div>
          )}
          <ul className={styles.taskList} data-single={compactTasks || undefined} role={compactTasks ? "list" : "tabpanel"} aria-label={compactTasks ? currentJob.group : open}>
            {q.options
              .filter((o) => compactTasks ? o.id === currentJob.id : o.group === open)
              .map((o) => {
                const n = counts[o.id] ?? 0;
                return (
                  <li key={o.id} className={styles.task} data-selected={n > 0 || undefined}>
                    <button type="button" className={styles.taskMain} aria-pressed={n > 0} onClick={() => setCount(o.id, n > 0 ? 0 : 1, o.max)}>
                      <span className={styles.cardLabel}>{o.label}</span>
                      {compactTasks && <span className={styles.cardHint}>{n ? "Remove from list" : "Add to list"}</span>}
                      {o.hint ? <span className={styles.cardHint}>{o.hint}</span> : null}
                    </button>
                    {n > 0 && o.max > 1 ? (
                      <span className={styles.taskCount}>
                        <button type="button" className={styles.countButton} aria-label={`One fewer: ${o.label}`} onClick={() => setCount(o.id, n - 1, o.max)}>
                          &minus;
                        </button>
                        <span aria-live="polite">{n}</span>
                        <button type="button" className={styles.countButton} aria-label={`One more: ${o.label}`} onClick={() => setCount(o.id, n + 1, o.max)} disabled={n >= o.max}>
                          +
                        </button>
                      </span>
                    ) : null}
                  </li>
                );
              })}
          </ul>
        </div>
      );
      primary = (
        <button key="continue-count" type="button" className={styles.primary} onClick={forward} disabled={total === 0}>
          {total === 0 ? "Choose at least one" : live.prices?.ranges[0]? display(live.prices.ranges[0])+" · Review" : `Continue with ${total} ${total === 1 ? "item" : "items"}`}
        </button>
      );
    }
  } else if (step.kind === "finish") {
    title = "Which level of finish would you like?";
    help = "This sets the quality of the materials and fixtures in your estimate.";
    body = (
      <Cards
        options={TIERS.map((t) => ({ id: t, label: TIER_LABELS[t].label, hint: TIER_LABELS[t].hint, image: `finish-${t}` }))}
        selected={tier}
        onPick={(id) => {
          touch();
          setTier(id as Tier);
          forward();
        }}
        label="Finish level"
        images={imageSet}
      />
    );
  } else if(step.kind==="review" && flow){
    title="Your preliminary range";
    body=<PlanningReview cabinet={looks.length ? cabinet : ""} brand={brand.id} flow={flow} property={property} address={address}
      item={{project:flow.id,answers:resolved,tier}} choose={a=>{setAnswers(a.answers);setTier(a.tier);setRecap("");
        go(steps.findIndex(st=>st.kind==="address")+1+flow.questions.filter(q=>isVisible(q,a.answers)).length+Number(flow.usesFinish))}}
      edit={id=>{setEditing(true);go(steps.findIndex(st=>st.kind==="question"?st.question.id===id:st.kind===id))}}/>;
    primary=<button type="button" key="send" className={styles.primary} onClick={forward}>Get my detailed estimate</button>;
  } else {
    title = nameStep?"Who is this for?":shortList?"Contact details":"Where should we send it?";
    help = shortList&&!nameStep?undefined:"Get the scope and next steps by email.";
    const field = (id: "firstName" | "lastName" | "email" | "phone", label: string, props: React.InputHTMLAttributes<HTMLInputElement>) => (
      <div className={styles.field}>
        <label htmlFor={`ge-${id}`} className={styles.label}>
          {label}
        </label>
        <input
          id={`ge-${id}`}
          className={styles.input}
          value={contact[id]}
          onChange={(e) => setContact((c) => ({ ...c, [id]: e.target.value }))}
          aria-invalid={Boolean(errors[id]) || undefined}
          aria-describedby={errors[id] ? `ge-${id}-error` : undefined}
          required
          {...props}
        />
        {errors[id] ? (
          <p id={`ge-${id}-error`} className={styles.error}>
            {errors[id]}
          </p>
        ) : null}
      </div>
    );
    body = (
      <form id="ge-contact" key={nameStep?"name":"contact"} className={styles.form} onSubmit={submit} noValidate>
        {(!shortList||nameStep)&&<div className={styles.two}>
          {field("firstName", "First name", { autoComplete: "given-name", autoCapitalize: "words", enterKeyHint: "next" })}
          {field("lastName", "Last name", { autoComplete: "family-name", autoCapitalize: "words", enterKeyHint: "next" })}
        </div>}
        {!nameStep&&<>{field("email", "Email", { type: "email", autoComplete: "email", inputMode: "email", autoCapitalize: "none", enterKeyHint: "next" })}
        {field("phone", "Mobile phone", { type: "tel", autoComplete: "tel", inputMode: "tel", enterKeyHint: "done" })}
        <div className={styles.hp} aria-hidden="true">
          <label>
            Company website
            <input tabIndex={-1} autoComplete="off" value={contact.company_website} onChange={(e) => setContact((c) => ({ ...c, company_website: e.target.value }))} />
          </label>
        </div>
        <label className={styles.consent}>
          <input type="checkbox" checked={contact.marketingConsent} onChange={(e) => setContact((c) => ({ ...c, marketingConsent: e.target.checked }))} />
          <span>Optional: email me tips and offers from {brand.name}. Unsubscribe anytime.</span>
        </label>
        {failure ? (
          <p className={styles.error} role="alert">
            {failure}
          </p>
        ) : null}
        <p className={styles.fine}>
          We’ll email your estimate and follow up. See our{" "}
          <a href="https://p5homeco.com/legal/privacy" target="_blank" rel="noopener">
            privacy policy
          </a>
          .
        </p></>}
      </form>
    );
    primary = (
      <button key="submit" type="submit" form="ge-contact" className={styles.primary} disabled={sending}>
        {nameStep?"Continue":sending ? "Preparing your estimate..." : "Send my estimate"}
      </button>
    );
  }

  return (
    <div ref={shell} className={styles.shell} style={style} data-embedded={embedded || undefined} data-fit="true" data-address={step.kind==="address"||undefined} data-contact={step.kind==="contact"||undefined} data-review={step.kind==="review"||undefined}>
      <div className={styles.top} style={flow&&index>0?{gridTemplateColumns:"auto auto 1fr auto",gap:6}:undefined}>
        <button type="button" className={styles.back} onClick={back} disabled={(index === 0 && !editing)||sending} aria-label="Back to the previous question">
          <span aria-hidden="true">&larr;</span> Back
        </button>
        {flow && index>0 && <button type="button" className={styles.back} onClick={reset} disabled={sending}>Restart</button>}
        <div className={styles.progress} role="progressbar" aria-label="Progress" aria-valuemin={0} aria-valuemax={100} aria-valuenow={progress} aria-valuetext={flow ? `Step ${index+1} of ${steps.length}: ${title}` : undefined}>
          <span style={{ width: `${progress}%` }} />
        </div>
        <span className={styles.count} aria-hidden="true">
          {flow ? `Step ${index + 1} of ${steps.length}` : ""}
        </span>
      </div>
      <div key={`${flow?.id ?? "start"}-${stepName}-${property ? "p" : ""}`} className={styles.screen} data-direction={direction}>
        {flow && step.kind !== "trade" && step.kind !== "project" ? <p className={styles.kicker}>{flow.title}</p> : null}
        <h2 ref={heading} tabIndex={-1} className={styles.title}>
          {title}
        </h2>
        {help ? <p className={styles.help}>{help}</p> : null}
        {body}
      </div>
      {primary ? <div className={styles.dock}>{primary}</div> : null}
    </div>
  );
}
