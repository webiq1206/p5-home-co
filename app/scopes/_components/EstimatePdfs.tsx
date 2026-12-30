/**
 * The two PDFs of this estimate. The client one carries the whole scope and
 * one total; the internal one carries our cost, the client price and the
 * margin on every line, and is offered to P5 employees only (the route
 * refuses it to anyone else).
 */

import type { Workspace } from "./client.ts";

export default function EstimatePdfs({ ws }: { ws: Workspace }) {
  if (!ws.pricing.lines.length) return null;
  const ready = ws.readiness.status === "ready" && !ws.priceLock?.needsReprice;
  const base = `/api/scopes/${ws.project.id}/estimate/pdf`;
  return (
    <div className="sc-pdfs">
      {ready ? <a className="sc-btn" href={`${base}?kind=client`} target="_blank" rel="noopener">Client PDF</a> : null}
      {ws.viewer.internal && <a className="sc-btn" href={`${base}?kind=internal`} target="_blank" rel="noopener">Internal pricing PDF</a>}
      <p className="sc-small sc-muted">
        {ws.priceLock?.needsReprice ? ws.priceLock.message : ready ? "The client PDF shows the whole scope and one total." : "The client PDF is ready when nothing is left open on the scope, so it never leaves work out."}
        {ws.viewer.internal ? " The internal PDF shows our cost, the client price and the margin on every line. Never send that one." : ""}
      </p>
    </div>
  );
}
