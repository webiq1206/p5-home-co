import { redirect } from "next/navigation";
import { getSessionUser } from "../../lib/auth.ts";
import { previewAssignment } from "../../lib/portal/assignments.ts";
import { portalAdmin } from "../../lib/portal/navigation.ts";
import ProjectPortal from "../client/ProjectPortal.tsx";

export const dynamic = "force-dynamic";
export const metadata = { title: "Client preview | P5 Home Co" };

export default async function PreviewPage({
  searchParams,
}: {
  searchParams: Promise<{ project?: string; contact?: string; tab?: string; notice?: string }>;
}) {
  const user = await getSessionUser();
  if (!user) redirect("/admin/login");
  if (user.role !== "administrator") redirect("/admin");
  const params = await searchParams;
  const scope = await previewAssignment(user, params.project, params.contact);
  if (!scope) redirect(portalAdmin + "?result=inactive");
  return <ProjectPortal key={scope.contact} scope={scope} params={params} preview />;
}
