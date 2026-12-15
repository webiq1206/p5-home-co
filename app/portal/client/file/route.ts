import { clientScope } from "../../../lib/portal/auth.ts";
import { fileBytes, sharedFiles } from "../../../lib/portal/files.ts";
export const dynamic = "force-dynamic";
const headers = {
  "Cache-Control": "private, no-store",
  "X-Content-Type-Options": "nosniff",
  "Content-Security-Policy": "sandbox; default-src 'none'",
  "Referrer-Policy": "no-referrer",
};
export async function GET(req: Request) {
  const params = new URL(req.url).searchParams;
  const scope = await clientScope(params.get("project") ?? "");
  const unavailable = () =>
    new Response(
      "This file is unavailable. Return to your project and refresh the list.",
      { status: 404, headers },
    );
  const key = params.get("key");
  if (!scope || !key || !/^\w{64}$/.test(key)) return unavailable();
  try {
    const photo = params.get("photo") === "1";
    const match = await sharedFiles(scope.project, photo, key);
    if (!match?.file) return unavailable();
    const bytes = await fileBytes(
      match.file,
      match.drive,
      params.get("small") === "1",
    );
    return new Response(new Uint8Array(bytes), {
      headers: {
        ...headers,
        "Content-Type": photo ? "image/jpeg" : "application/pdf",
        "Content-Disposition": photo
          ? "inline"
          : "attachment; filename*=UTF-8''" +
            encodeURIComponent(match.file.name.replace(/[\r\n]/g, "")),
      },
    });
  } catch {
    return unavailable();
  }
}
