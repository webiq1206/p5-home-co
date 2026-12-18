import { useRef } from "react";
import { track } from "../analytics";
import { GUIDE_WORK, type QuoteScope } from "./projectGuide";

type Props = {
  scope: QuoteScope;
  onChange: (primary: string, additional: string) => void;
  disabled: boolean;
  entryLabel?: string;
};

export function QuoteGuide({ scope, onChange, disabled, entryLabel }: Props) {
  const continueLink = useRef<HTMLAnchorElement>(null);
  const { first, second, lead, team } = scope;
  const primary = first?.project ?? "";
  const additional = second?.project ?? "";
  function choose(value: string) {
    if (value === "unsure") {
      value = "";
      window.requestAnimationFrame(() => continueLink.current?.click());
    }
    onChange(value, value && additional !== value ? additional : "");
    track("quote_project_selected", { project: value || "unsure" });
  }

  return (
    <div id="quote-guide" tabIndex={-1} className="quote-guide" data-quote-guide="" data-family-bar-yield="">
      <div className="guide-intro">
        <h1>Where would you <em>start?</em></h1>
        <p>Tap a number or choose a service.</p>
      </div>
      <div className="guide-house" role="group" aria-label="Choose a project on the house">
        {/* The pins use the native aspect ratio of the same illustration as the homepage. */}
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src="/p5-studio/assets/p5-home-model.webp" width="1536" height="1024" fetchPriority="high"
          alt="Home cutaway with exposed framing, a bathroom, kitchen cabinets, a front entry and a backyard cottage." />
        {GUIDE_WORK.map(({ project, label, pin }) => pin && (
          <button type="button" key={project} disabled={disabled}
            style={{ left: `${100 * pin.x / 1536}%`, top: `${100 * pin.y / 1024}%` }}
            aria-label={`${pin.number} · ${label}`} aria-pressed={primary === project}
            aria-controls="quote-recommendation" onClick={() => choose(primary === project ? "" : project)}>
            <span>{pin.number}</span>
          </button>
        ))}
      </div>
      <div className="guide-decision">
        <select aria-label="Choose your project" disabled={disabled} value={primary}
          onChange={event => choose(event.target.value)}>
          <option value="">{entryLabel || "Choose a service"}</option>
          <optgroup label="Services">
            {GUIDE_WORK.filter(item => item.pin).map(item => (
              <option key={item.project} value={item.project}>{item.pin?.number} · {item.label}</option>
            ))}
          </optgroup>
          <optgroup label="Specific projects">
            {GUIDE_WORK.filter(item => !item.pin).map(item => (
              <option key={item.project} value={item.project}>{item.label}</option>
            ))}
          </optgroup>
          <option value="unsure">Something else or not sure</option>
        </select>
        <div id="quote-recommendation" role="status" aria-atomic="true">
          <h2>{lead ? team : "Not sure which to pick?"}</h2>
          <p>{second ? "One request covers both projects."
            : lead?.hint ?? "Tell us what you need. We’ll find the right team."}</p>
        </div>
        <a ref={continueLink} className="button button-dark" href="#request-form"
          onClick={() => track("quote_guide_continue", { project: primary || "unsure", combined: Boolean(second) })}>
          {second ? "Continue with both" : first ? "Continue to quote" : "Start my quote"}
        </a>
        {first && (
          <details key={primary} onToggle={event => {
            const panel = event.currentTarget;
            if (panel.open) panel.scrollIntoView({ block: "nearest", behavior: "instant" });
          }}>
            <summary>{second ? <><span>Second project</span><span>{second.label}</span></> : "Add another project"}</summary>
            <select aria-label="Additional project" disabled={disabled} value={additional}
              onChange={event => onChange(primary, event.target.value)}>
              <option value="">{second ? "Remove additional project" : "Choose another project"}</option>
              {GUIDE_WORK.filter(item => item !== first).map(item => (
                <option key={item.project} value={item.project}>{item.label}</option>
              ))}
            </select>
          </details>
        )}
        <a className="guide-estimate" data-cta="estimator" href={first?.estimate && !second ? `/estimator?project=${first.estimate}` : "/estimator"}>
          Get an instant estimate
        </a>
      </div>
    </div>
  );
}
