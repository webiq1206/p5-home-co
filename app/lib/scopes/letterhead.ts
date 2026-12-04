/**
 * Whose letterhead a scope estimate is printed on (owner, 4 December 2026:
 * "if they are generated from any of the child sites, they must include that
 * logo and branding from that specific child site").
 *
 * A job that came in through a child site's lead prints that site's logo,
 * accent and contacts; everything else is P5 Home Co. Boise ADU Co has no
 * site of its own yet and its projects run through Boise Construction Co.
 */
import type { SheetBrand } from "../../../lib/p5/estimatePdf.ts";
import { query } from "../db.ts";
import { leadForProject } from "../leads/estimate-links.ts";

const PHONE = "(208) 477-1169";
const child = (name: string, slug: string, domain: string, accent: string): SheetBrand => ({
  name, domain, accent, phone: PHONE, email: `hello@${domain}`, logo: `/brands/letterhead/${slug}.png`, endorsed: true,
});

export const P5_LETTERHEAD: SheetBrand = {
  name: "P5 Home Co", domain: "p5homeco.com", accent: "#A58C72", phone: PHONE, email: "hello@p5homeco.com",
  logo: "/brands/p5-home-co-lockup-dark.png", endorsed: false,
};

const CONSTRUCTION = child("Boise Construction Co", "boise-construction-co", "boiseconstruction.co", "#C48D3F");
const LETTERHEADS: Record<string, SheetBrand> = {
  "P5 Home Co": P5_LETTERHEAD,
  "Boise Construction Co": CONSTRUCTION,
  "Boise ADU Co": CONSTRUCTION,
  "Boise Remodeling Co": child("Boise Remodeling Co", "boise-remodeling-co", "boiseremodeling.co", "#7D9479"),
  "Boise Cabinet Co": child("Boise Cabinet Co", "boise-cabinet-co", "boisecabinet.co", "#659B9A"),
  "Boise Handyman Co": child("Boise Handyman Co", "boise-handyman-co", "boisehandyman.co", "#C56B4A"),
};

/** The letterhead for a brand name as a lead stores it; anything unknown is P5 Home Co. */
export function letterheadFor(brand: string | null | undefined): SheetBrand {
  return LETTERHEADS[String(brand ?? "").trim()] ?? P5_LETTERHEAD;
}

/** The letterhead of the site the job's lead came from. Never throws: a doubt prints P5 Home Co. */
export async function projectLetterhead(projectId: number): Promise<SheetBrand> {
  try {
    const dealId = await leadForProject(projectId);
    if (!dealId) return P5_LETTERHEAD;
    const rows = await query<{ brand: string | null }>("SELECT brand FROM deal WHERE id = $1", [dealId]);
    return letterheadFor(rows[0]?.brand);
  } catch {
    return P5_LETTERHEAD;
  }
}
