"use client";
import Link from "next/link";
import ViewLinks, { type ClientOption } from "./ViewLinks.tsx";
import { useState } from "react";
type Job = {
  id: string;
  name: string;
  folder: boolean;
  needs: boolean;
  unanswered: boolean;
  assigned: boolean;
  clients?: ClientOption[];
};
export default function ProjectList({ jobs }: { jobs: Job[] }) {
  const [q, search] = useState("");
  const [filter, select] = useState("all");
  const filters: [string, string, (j: Job) => boolean][] = [
    ["all", "All", () => true],
    ["reply", "Replies", (j) => j.unanswered],
    ["access", "No client", (j) => !j.assigned],
    ["terms", "Contract", (j) => j.needs],
    ["files", "No folder", (j) => !j.folder],
  ];
  const visible = jobs.filter(
    (j) =>
      filters.find((f) => f[0] === filter)![2](j) &&
      j.name.toLowerCase().includes(q.toLowerCase().trim()),
  );
  return (
    <>
      <label className="lead-field">
        Find a project
        <input
          type="search"
          placeholder="Name or P5 number"
          value={q}
          onChange={(e) => search(e.target.value)}
        />
      </label>
      <details className="ops-filters">
        <summary>
          {filter === "all" ? "Filter projects" : filters.find(f => f[0] === filter)?.[1]}
          {" · "}{visible.length}
        </summary>
        <div
          className="ops-filter"
          role="group"
          aria-label="Filter client projects"
        >
          {filters.map(([key, name, check]) => (
            <button
              key={key}
              type="button"
              aria-pressed={filter === key}
              onClick={() => select(key)}
            >
              {name} · {jobs.filter(check).length}
            </button>
          ))}
        </div>
      </details>
      <span className="sr-only" role="status">
        {visible.length} projects
      </span>
      {visible.map((j) => (
        <div key={j.id} className="ops-project">
          <Link prefetch={false} href={"/admin/finance/portal?project=" + j.id}>
            <strong>{j.name}</strong>
            <span>
              {[
                j.unanswered ? "Needs reply" : "",
                j.assigned ? "Client active" : "No client",
                j.needs ? "Check terms" : "Terms reviewed",
                j.folder ? "Folder linked" : "No folder",
              ]
                .filter(Boolean)
                .join(" · ")}
            </span>
          </Link>
          {j.clients ? <ViewLinks id={j.id} name={j.name} clients={j.clients} /> :
            <span aria-hidden="true">›</span>}
        </div>
      ))}
      {!visible.length && (
        <p>
          No matching projects.{" "}
          <button
            type="button"
            onClick={() => {
              search("");
              select("all");
            }}
          >
            Reset filters
          </button>
        </p>
      )}
    </>
  );
}
