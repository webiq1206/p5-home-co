"use client";
/**
 * The phone behaviours every admin screen shares (owner, 29 November 2026:
 * minimal text, large touch targets, clear actions, on every screen). Nothing
 * here removes content: it only decides what a phone shows first.
 *
 *  - Tables without their own responsive layout become cards labelled from each column heading.
 *  - A long explanatory paragraph shows two lines and opens on a tap.
 *  - A section taller than a screen folds under its heading and opens on a tap.
 *  - An empty "add" form of three fields or more shows only its button; a tap
 *    opens the fields (owner, 4 December 2026). A form holding values stays open.
 *
 * It only sets attributes (never inserts or moves a node), so React's tree is
 * untouched, and without JavaScript every screen is simply shown in full. The
 * styles are the "Phone behaviours" block in admin.css. From 760px up nothing
 * is clamped or folded.
 */
import { usePathname } from "next/navigation";
import { useEffect } from "react";

const PHONE = "(max-width: 759px)";
/** Reading matter and controls are never clamped or folded. */
const KEEP = ".kb-article, .kb-answer, .fin-pre, pre, form, label, button, .app-sheet, .lead-summary, .lead-why, .app-banner, .admin-notice, [role=status], [role=alert], [aria-live], [data-keep], .lead-ok, .lead-error";
const FOLD_OVER = 620;

function labelTables(root: HTMLElement) {
  // Self-responsive tables already supply visible labels and a narrow layout.
  for (const table of root.querySelectorAll<HTMLTableElement>("table:not([data-responsive-table])")) {
    const heads = [...table.querySelectorAll<HTMLTableCellElement>("thead th")].map(th => (th.textContent ?? "").trim());
    if (!heads.length) continue;
    table.setAttribute("data-cards", "");
    for (const row of table.querySelectorAll<HTMLTableRowElement>("tbody tr")) {
      [...row.cells].forEach((cell, i) => {
        if (i > 0 && heads[i] && cell.getAttribute("data-label") !== heads[i]) cell.setAttribute("data-label", heads[i]);
        if (!(cell.textContent ?? "").trim() && !cell.querySelector("input, select, button, a, img, svg")) cell.setAttribute("data-empty", "");
        else cell.removeAttribute("data-empty");
      });
    }
  }
}

function toggle(element: HTMLElement, attribute: "data-clamp" | "data-fold", target: HTMLElement = element) {
  const open = target.getAttribute(attribute) !== "open";
  target.setAttribute(attribute, open ? "open" : "closed");
  element.setAttribute("aria-expanded", String(open));
}

function clampText(root: HTMLElement, phone: boolean) {
  for (const p of root.querySelectorAll<HTMLElement>("p")) {
    if (p.closest(KEEP) || p.querySelector("a, button, input, select")) continue;
    if (!phone) { if (p.hasAttribute("data-clamp")) { p.removeAttribute("data-clamp"); p.removeAttribute("role"); p.removeAttribute("tabindex"); p.removeAttribute("aria-expanded"); } continue; }
    if (p.hasAttribute("data-clamp") || p.offsetHeight === 0) continue;
    const line = parseFloat(getComputedStyle(p).lineHeight) || 22;
    if (p.scrollHeight < line * 3.4) continue;
    p.setAttribute("data-clamp", "closed"); p.setAttribute("role", "button"); p.setAttribute("tabindex", "0"); p.setAttribute("aria-expanded", "false");
  }
}

function foldSections(root: HTMLElement, phone: boolean) {
  for (const block of root.querySelectorAll<HTMLElement>("section, article")) {
    const head = block.querySelector<HTMLElement>(":scope > h2, :scope > h3, :scope > .dash-section-head, :scope > .dash-panel-head, :scope > .lead-top");
    if (!head || head.querySelector("a,button,select,input")) continue;
    if (!phone) { if (block.hasAttribute("data-fold")) { block.removeAttribute("data-fold"); head.removeAttribute("data-fold-head"); head.removeAttribute("role"); head.removeAttribute("tabindex"); head.removeAttribute("aria-expanded"); } continue; }
    if (block.hasAttribute("data-fold") || block.querySelector('[role="status"], [data-keep], .admin-notice, form, [data-fold]') || block.closest(KEEP) || block.offsetHeight < FOLD_OVER) continue;
    // Never hide something that is asking for attention, the thing a link pointed at, or a half-filled form.
    if (block.querySelector('[role="alert"], :target, .lead-error, input:not([type="hidden"]):not(:placeholder-shown)') || block.matches(":target")) continue;
    block.setAttribute("data-fold", "closed");
    head.setAttribute("data-fold-head", ""); head.setAttribute("role", "button"); head.setAttribute("tabindex", "0"); head.setAttribute("aria-expanded", "false");
  }
}

const FIELDS = 'input:not([type="hidden"]):not([type="checkbox"]):not([type="radio"]):not([type="submit"]), select, textarea';
const SUBMIT = 'button[type="submit"], button:not([type])';

/** An entry form with nothing in it yet waits behind its own button. */
/** A sideways tab row that still has items off to the right gets a fade, so the cutoff is visible. */
function markTabOverflow() {
  for (const row of document.querySelectorAll<HTMLElement>(".app-tabs, .fin-nav, .fin-subnav, .kb-nav")) {
    const more = row.scrollWidth > row.clientWidth + 8 && row.scrollLeft + row.clientWidth < row.scrollWidth - 8;
    if (more) { if (row.getAttribute("data-more") !== "1") row.setAttribute("data-more", "1"); }
    else if (row.hasAttribute("data-more")) row.removeAttribute("data-more");
  }
}

function tuckForms(root: HTMLElement, phone: boolean) {
  for (const form of root.querySelectorAll<HTMLFormElement>("form.fin-inline-form")) {
    const submit = form.querySelector<HTMLButtonElement>(SUBMIT);
    if (!phone) { if (form.hasAttribute("data-tuck")) { form.removeAttribute("data-tuck"); submit?.removeAttribute("aria-expanded"); } continue; }
    if (form.hasAttribute("data-tuck") || !submit || form.closest("[data-keep]")) continue;
    const fields = [...form.querySelectorAll<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>(FIELDS)];
    if (fields.length < 3 || form.closest("[data-keep]") || form.querySelector("[required][type=checkbox]")) continue;
    // A form showing saved values, or one a person has started, is an editor, not an "add": leave it open.
    const filled = fields.some(f => !(f instanceof HTMLSelectElement) && f.value.trim() !== "" && f.value.trim() !== "0");
    if (filled || form.querySelector('[role="alert"], .lead-error') || form.contains(document.activeElement)) continue;
    form.setAttribute("data-tuck", "closed"); submit.setAttribute("aria-expanded", "false");
  }
}

export default function AdminEnhance() {
  const pathname = usePathname();
  useEffect(() => {
    const media = window.matchMedia(PHONE);
    let frame = 0;
    const scan = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        markTabOverflow();
        const selected = document.querySelector<HTMLElement>('.app-tab[aria-selected="true"], .app-tab[aria-current="page"]');
        const row = selected?.parentElement?.getBoundingClientRect();
        const box = selected?.getBoundingClientRect();
        if (selected && row && box && (box.left < row.left - 1 || box.right > row.right + 1)) selected.scrollIntoView({ inline: "nearest", block: "nearest" });
        for (const root of document.querySelectorAll<HTMLElement>(".admin-body main")) {
          labelTables(root); clampText(root, media.matches); foldSections(root, media.matches); tuckForms(root, media.matches);
        }
      });
    };
    const act = (event: Event) => {
      const origin = event.target as HTMLElement | null;
      if (origin?.closest("dialog")) return;
      // The first tap on a tucked form's button opens its fields instead of sending an empty form.
      const opener = event.type === "click" ? origin?.closest<HTMLElement>('form[data-tuck="closed"] button') : null;
      if (opener) {
        const form = opener.closest("form")!;
        event.preventDefault(); form.setAttribute("data-tuck", "open"); opener.setAttribute("aria-expanded", "true");
        form.querySelector<HTMLElement>(FIELDS)?.focus();
        return;
      }
      if (!origin || origin.closest("a, button, input, select, textarea, summary, label")) return;
      if (event instanceof KeyboardEvent && event.key !== "Enter" && event.key !== " ") return;
      const head = origin.closest<HTMLElement>("[data-fold-head]");
      if (head?.parentElement) { event.preventDefault(); toggle(head, "data-fold", head.parentElement); scan(); return; }
      const text = origin.closest<HTMLElement>("p[data-clamp]");
      if (text) { event.preventDefault(); toggle(text, "data-clamp"); }
    };
    scan();
    const observer = new MutationObserver(scan);
    observer.observe(document.body, { childList: true, subtree: true });
    media.addEventListener("change", scan);
    document.addEventListener("click", act);
    document.addEventListener("keydown", act);
    document.addEventListener("scroll", scan, true);
    window.addEventListener("resize", scan);
    return () => { cancelAnimationFrame(frame); observer.disconnect(); media.removeEventListener("change", scan); document.removeEventListener("click", act); document.removeEventListener("keydown", act); document.removeEventListener("scroll", scan, true); window.removeEventListener("resize", scan); };
  }, [pathname]);
  return null;
}
