import Link from "next/link";
import { clientPreview, projectAdmin } from "../../../lib/portal/navigation.ts";

export type ClientOption = { id: string; name: string };

export default function ViewLinks({
  id, name, clients, current = false,
}: {
  id: string; name: string; clients: ClientOption[]; current?: boolean;
}) {
  return (
    <div className="ops-views" role="group" aria-label={"Views for " + name}>
      {current ? (
        <span aria-current="page">Admin view</span>
      ) : (
        <Link prefetch={false} href={projectAdmin(id)} aria-label={"View as admin for " + name}>
          View as admin
        </Link>
      )}
      {clients.length === 1 && (
        <Link prefetch={false} href={clientPreview(id, clients[0].id)}
          aria-label={"View as client for " + name}>
          View as client
        </Link>
      )}
      {clients.length > 1 && (
        <details>
          <summary>View as client</summary>
          {clients.map(client => (
            <Link prefetch={false} key={client.id} href={clientPreview(id, client.id)}>
              {client.name}
            </Link>
          ))}
        </details>
      )}
    </div>
  );
}
