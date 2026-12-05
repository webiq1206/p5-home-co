/**
 * The first reply in the on-site chat. A price question gets no figure.
 * It points at the instant estimate and still leaves the name-and-phone
 * call-back path open.
 */

export type NoteReply = {
  content: string;
  /** Absolute instant-estimate URL when the note asks for a price. */
  href: string | null;
};

const P5_ESTIMATE = "https://p5homeco.com/instant-estimate";

/** Which brand's instant estimate fits the work the visitor named. */
export function instantEstimateHref(note: string): string {
  const text = note.toLowerCase();
  if (/\b(re-?\s?10|repair|handyman|patch|faucet|drywall)\b/.test(text)) return "https://boisehandyman.co/instant-estimate";
  if (/\b(cabinet|vanity|built-ins?|built ins)\b/.test(text)) return "https://boisecabinet.co/instant-estimate";
  if (/\b(new home|custom home|addition|garage|adu|shop)\b/.test(text)) return "https://boiseconstruction.co/instant-estimate";
  if (/\b(kitchen|bath|bathroom|basement|remodel|floor|paint)\b/.test(text)) return "https://boiseremodeling.co/instant-estimate";
  return P5_ESTIMATE;
}

/** A visitor asking what something costs, not merely mentioning a project. */
export function asksForPrice(note: string): boolean {
  const text = note.replace(/\s+/g, " ").trim();
  if (!text) return false;
  return /\bhow much\b/i.test(text)
    || /\bwhat(?:'s| is| would| does| do).{0,80}\b(?:cost|price)\b/i.test(text)
    || /\b(?:cost|price) (?:of|for)\b/i.test(text)
    || /\bprice range\b/i.test(text);
}

export function noteReply(note: string): NoteReply {
  if (!asksForPrice(note)) {
    return { content: "What is your name and phone? We will send this note to the right team.", href: null };
  }
  const href = instantEstimateHref(note);
  return {
    content: "We do not put a price in chat. You can open an instant preliminary estimate for this kind of work, and you can still leave your name and phone here for a call back.",
    href,
  };
}
