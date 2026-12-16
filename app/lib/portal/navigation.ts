export const portalAdmin = "/admin/finance/portal";
export const projectAdmin = (project: string | number) =>
  portalAdmin + "?project=" + project;
export const clientPreview = (project: string | number, contact: string | number) =>
  "/portal/preview?project=" + project + "&contact=" + contact;

export function resourceUrl(
  asset: "invoice" | "record" | "file", project: number, previewContact?: number,
) {
  return "/portal/client/" + asset + "?project=" + project +
    (previewContact ? "&previewContact=" + previewContact : "");
}
