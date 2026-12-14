// Only these indexed choices can cross the brand boundary. Never accept
// strings, photos, prices, free text or arbitrary answer keys from a host.
import type { Answers } from "@/app/lib/estimator/types";

type Selection = { recap: string; answers: Answers };

export function plannerAnswers(brand: string, project: string, data: unknown): Selection | null {
  if (!Array.isArray(data) || !data.every((n) => Number.isInteger(n) && n >= 0)) return null;
  const [a, b, c, d] = data as number[];
  if (brand === "construction" && project === "custom-home" && data.length === 4 &&
      [1600, 2000, 2400, 3000, 3600].includes(a) && b <= 2 && c <= 1 && d <= 2) {
    const style = ["Stone", "Ranch", "Hillside"][b];
    const lot = ["", " · Lot selected", " · Looking for land"][d];
    return { recap: a.toLocaleString("en-US") + " sq ft · " + style + (c ? " · Separate kitchen" : " · Open kitchen") + lot, answers: { sqft: a } };
  }
  if (brand === "remodeling" && project === "bathroom-remodel" && data.length === 1 && a >= 1 && a <= 3) {
    return {recap:["Bath refresh","Replace fixtures in place","New bathroom layout"][a-1],answers:{scope:["refresh","full","relocate"][a-1]}};
  }
  if (brand === "remodeling" && project === "kitchen-remodel" && data.length === 1 && a >= 1 && a <= 3) {
    return { recap: ["Kitchen refresh", "New kitchen, same layout", "New kitchen layout"][a - 1],
      answers: { scope: ["refresh", "replace", "redesign"][a - 1] } };
  }
  if (brand === "cabinet" && project === "kitchen-cabinets" && data.length === 4 &&
      a <= 4 && b <= 2 && c <= 2 && d <= 3) {
    const finish = ["Natural oak", "Garden sage", "Dark walnut", "Midnight ink", "Warm linen"][a];
    const profile = ["Flat panel", "Slim shaker", "Shaker"][b];
    const metal = ["Black", "Brass", "Nickel"][c];
    return { recap: [finish, profile, metal + " pulls"].join(" · "),
      answers: d ? { size: ["small", "medium", "large"][d - 1] } : {} };
  }
  if (brand === "handyman" && project === "handyman" && data.length === 4 &&
      a <= 12 && b <= 12 && c <= 6 && d <= 12 && a + b + c + d > 0) {
    const tasks: Record<string, number> = {};
    ["door-adjust", "shelf", "faucet", "patch-small"].forEach((id, i) => {
      if (data[i]) tasks[id] = data[i];
    });
    return { recap: (a + b + c + d) + " selected. Review quantities on the next screen.", answers: { tasks } };
  }
  return null;
}
