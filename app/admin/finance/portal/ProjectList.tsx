"use client";
import Link from "next/link";
import { useState } from "react";
type Job = {
  id: string;
  name: string;
  folder: boolean;
  needs: boolean;
  unanswered: boolean;
  assigned: boolean;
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
      <span className="sr-only" role="status">
        {visible.length} projects
      </span>
      {visible.map((j) => (
        <Link
          prefetch={false}
          href={"/admin/finance/portal?project=" + j.id}
          key={j.id}
          className="ops-project"
        >
          <span>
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
          </span>
          <span aria-hidden="true">›</span>
        </Link>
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
