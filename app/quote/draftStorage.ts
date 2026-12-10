/** A prior request must never select the team for a different landing page. */
const previousKey = "p5-quote-form-v6";
const keyFor = (project: string) => "p5-quote-form-v7:" + (project || "general");
type Store = Pick<Storage, "getItem" | "setItem" | "removeItem">;

function matches(raw: string | null, project: string): boolean {
  if (!raw) return false;
  try {
    return JSON.parse(raw)?.project === project;
  } catch {
    return false;
  }
}

export function readQuoteDraft(store: Store, project: string): string | null {
  const raw = store.getItem(keyFor(project));
  if (matches(raw, project)) return raw;
  const legacy = store.getItem(previousKey);
  return matches(legacy, project) ? legacy : null;
}

export function saveQuoteDraft(store: Store, draft: { project: string; optionsOpen?: boolean }): void {
  const { project } = draft;
  store.setItem(keyFor(project), JSON.stringify(draft));
  // Retire a matching legacy entry only after a successful write.
  if (matches(store.getItem(previousKey), project)) store.removeItem(previousKey);
}

export function clearQuoteDraft(store: Store, project: string): void {
  store.removeItem(keyFor(project));
  if (matches(store.getItem(previousKey), project)) store.removeItem(previousKey);
}
