import { allowIntakeRequest } from "../../leads/intake/abuse.ts";
import { handlePreview } from "../../../lib/estimator/submit.ts";

export const runtime = "nodejs";
export async function POST(request: Request) {
  return handlePreview(request, { allow: r => allowIntakeRequest(r, new Date(), { name: "planning-preview", max: 150 }) });
}
