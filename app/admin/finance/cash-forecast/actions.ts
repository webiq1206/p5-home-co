"use server";
import { getSessionUser } from "../../../lib/auth.ts";
import { authorized, commitPlan } from "./store.ts";
import type { Book } from "./model.ts";
export async function savePlan(request: {
    version: string;
    book: Book;
}) {
    const user = await getSessionUser();
    if (!user || !authorized(user))
        return { ok: false, error: "Sign in with Finance access to save." } as const;
    try {
        return await commitPlan(user.id, request.version, request.book);
    }
    catch {
        return { ok: false, error: "Could not save the plan. Your changes are still here. Try again." } as const;
    }
}
