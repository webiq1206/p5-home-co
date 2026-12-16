import { getSessionUser } from "../auth.ts";
import { clientScope } from "./auth.ts";
import { previewAssignment } from "./assignments.ts";

// Only used by read-only file responses. Never mint a login token, replace
// cookies or grant client actions to staff, even with both sessions open.
export async function downloadScope(params: URLSearchParams) {
  const project = params.get("project") ?? "";
  if (!params.has("previewContact")) return clientScope(project);
  if (params.getAll("previewContact").length !== 1 ||
      params.getAll("project").length !== 1) return null;
  return previewAssignment(await getSessionUser(), project, params.get("previewContact") ?? "");
}
