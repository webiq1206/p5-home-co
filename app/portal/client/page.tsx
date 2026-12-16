import { redirect } from "next/navigation";
import { clientScope } from "../../lib/portal/auth.ts";
import ProjectPortal from "./ProjectPortal.tsx";

export const dynamic = "force-dynamic";

export default async function ClientPortalPage({
  searchParams,
}: {
  searchParams: Promise<{ project?: string; tab?: string; notice?: string }>;
}) {
  const params = await searchParams;
  const scope = await clientScope(params.project);
  if (!scope) redirect("/portal?error=project");
  return <ProjectPortal scope={scope} params={params} preview={false} />;
}
