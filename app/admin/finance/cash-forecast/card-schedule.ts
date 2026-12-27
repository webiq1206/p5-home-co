import { validDay } from "../margins/model.ts";
import type { Move, Snapshot } from "./model.ts";

type Payment = {
    id: string;
    label: string;
    reference: string | null;
    date: string | null;
    amount: number | null;
};

type Account = NonNullable<Snapshot["reconciliation"]>[number] & {
    parent?: string | null;
    rollup?: number | null;
    fromReport?: boolean;
};

// Integer cents. The registry provides timing only. The QuickBooks liability
// already includes posted charges and payments, so never add either back.
export function cardSchedule(
    today: string,
    bookNet: number,
    accounts: Account[],
    payments: Payment[],
) {
    const moves: Move[] = [];
    const issues: string[] = [];
    const cards = accounts.filter(a => a.card);
    const ids = new Set(cards.map(a => a.id));
    const result = () => ({ moves, issues, owed: moves.reduce((n, m) => n - m.amount, 0) });
    const base = { kind: "Card payment", job: 0, estimated: true, repeat: "Once" as const };
    function hold(id: string, name: string, amount: number) {
        // Reserve cash from the start of the forecast. Today is the hold
        // cutoff, never an inferred payment date or issuer statement date.
        if (amount > 0) moves.push({
            ...base, id, label: name + " · held pending payment details",
            date: today, needsDate: true, source: "Reserve hold", amount: -amount,
        });
    }

    // A signed QuickBooks total is a control, never a shared payment pool.
    // An issuer credit cannot pay down a separate card's outstanding balance.
    const net = cards.reduce((total, a) => total + (a.balance ?? 0), 0);
    const unique = new Map<string, number>();
    for (const a of cards) if (Number.isSafeInteger(a.balance))
        unique.set(a.id, Math.max(unique.get(a.id) ?? 0, a.balance ?? 0));
    if (ids.size !== cards.length || cards.some(a => !a.id.trim() || !Number.isSafeInteger(a.balance)) ||
        net !== bookNet || !Number.isSafeInteger(bookNet)) {
        issues.push("Card balances are missing or disagree with the QuickBooks total. The combined amount is provisional. Check each card.");
        const known = [...unique.values()].reduce((n, value) => n + value, 0);
        hold("cards", "Unallocated card balance", Math.max(known, Number.isSafeInteger(bookNet) ? bookNet : 0));
        return result();
    }

    for (const row of payments) {
        if (!row.reference || !ids.has(row.reference))
            issues.push(row.label + " · Link this payment to a QuickBooks card. No separate payment was added.");
    }
    for (const account of cards) {
        const rows = payments.filter(p => p.reference === account.id);
        const name = account.name.trim() || "QuickBooks card " + account.id;
        let remaining = Math.max(0, account.balance ?? 0);
        if (account.parent && !ids.has(account.parent))
            issues.push(name + " · Check the missing parent card account before relying on this balance.");
        const children = cards.filter(a => a.parent === account.id);
        if (children.length) {
            // Report rows are own postings. Summary rows are already ignored
            // by balanceByAccount. Never add CurrentBalanceWithSubAccounts.
            const childTotal = children.reduce((n, a) => n + (a.rollup ?? a.balance ?? 0), 0);
            if (account.fromReport === false && remaining > 0 && childTotal > 0 &&
                (account.rollup === remaining || (account.rollup == null && childTotal === remaining))) {
                issues.push(name + " · This balance may already include its subaccounts. Only the unmatched amount is held. Verify the parent statement.");
                hold("cards:" + account.id, name, remaining - childTotal);
                continue;
            }
            if ((account.rollup != null && account.rollup !== childTotal + (account.balance ?? 0)) ||
                (account.fromReport === false && account.rollup == null && remaining))
                issues.push(name + " · Check the parent and subaccount balances against the card statement.");
        }
        // A payment can post to the parent while its charges remain on a
        // subaccount. Keep one provisional hold, never a dated second payment.
        const credit = cards.find(a => (a.balance ?? 0) < 0 &&
            (a.id === account.parent || a.parent === account.id));
        if (remaining && credit) {
            issues.push(name + " · A payment on the linked card account " + credit.name +
                " may cover this balance. Check the parent statement before paying again.");
            hold("cards:" + account.id, name + " · possible prior payment", remaining);
            continue;
        }
        if ((account.balance ?? 0) < 0 && account.fromReport === false) {
            issues.push(name + " · The balance sheet is missing. Verify whether this is a card credit or an amount owed.");
            // Preserve the historical provisional sign safeguard on standalone
            // cards. A parent payment may already cover its children's charges.
            if (!children.length && !account.parent)
                hold("cards:" + account.id, name + " · unverified balance", -(account.balance ?? 0));
            continue;
        }
        const row = rows[0];
        if (rows.length > 1 || (row && payments.some(p => p !== row && p.id === row.id))) {
            issues.push(name + " · Multiple card records conflict. Check the payment schedule before using this provisional balance.");
        } else if (row) {
            if (!row.amount || !Number.isSafeInteger(row.amount) || row.amount < 0 ||
                !row.date || !validDay(row.date) || row.date < today || !remaining) {
                issues.push(name + " · Verify the scheduled amount, date and any payments already made. Only the remaining QuickBooks balance is held.");
            } else {
                const amount = Math.min(row.amount, remaining);
                if (amount !== row.amount)
                    issues.push(name + " · The scheduled payment exceeds the QuickBooks balance. Only that card’s balance is included.");
                moves.push({
                    ...base, id: row.id, label: name + " · planned card payment",
                    date: row.date, source: "Registry", amount: -amount, committed: true,
                });
                remaining -= amount;
            }
        }
        hold("cards:" + account.id, name, remaining);
    }
    return result();
}
