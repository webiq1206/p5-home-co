/**
 * What the scope review says about one uploaded file.
 * Read means the scope cites it, or it was included in a version.
 * A file that was not read says why, in the words recorded on the file.
 */

import type { Evidence, ScopeDoc } from "./types.ts";

export type FileReadState = "read" | "failed" | "waiting";

export type FileReadReport = {
  state: FileReadState;
  headline: string;
  detail: string;
};

type FileForStatus = {
  id: number;
  state: string;
  error: string | null;
  usedInVersion: number | null;
  label: string;
  fileName: string | null;
};

/** Task titles and measurements whose evidence points at this file. */
export function takenFromFile(doc: Pick<ScopeDoc, "tasks" | "measurements">, assetId: number): string[] {
  const cites = (evidence: Evidence[]) => evidence.some((item) => item.assetId === assetId);
  const taken = [
    ...doc.tasks.filter((task) => !task.dismissed && cites(task.evidence)).map((task) => task.title),
    ...doc.measurements.filter((measurement) => cites(measurement.evidence)).map((measurement) => measurement.label),
  ];
  return [...new Set(taken.map((item) => item.trim()).filter(Boolean))];
}

export function fileReadReport(file: FileForStatus, taken: string[]): FileReadReport {
  const name = file.label || file.fileName || "This file";
  if (file.state === "failed") {
    return {
      state: "failed",
      headline: "Could not be read",
      detail: file.error?.trim() || `${name} could not be read. No more specific reason was recorded.`,
    };
  }
  if (file.state === "transcribing") {
    return { state: "waiting", headline: "Reading", detail: "Transcription is still running." };
  }
  if (file.usedInVersion || taken.length) {
    return {
      state: "read",
      headline: "Read",
      detail: taken.length
        ? `Taken from this file: ${taken.join("; ")}.`
        : "Read. No scope line cites this file.",
    };
  }
  if (file.error?.trim()) {
    return { state: "waiting", headline: "Not in the scope yet", detail: file.error.trim() };
  }
  return {
    state: "waiting",
    headline: "Not read yet",
    detail: "Update the scope to read this file. Nothing has been taken from it.",
  };
}
