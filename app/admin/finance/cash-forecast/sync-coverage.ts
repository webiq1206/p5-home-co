// A transaction import can succeed when one of the optional reports failed.
// Never give that partial result the same confirmation as a complete refresh.
export function missingReports(counts: Record<string,number>) {
    const missing:string[]=[];
    if (!counts.Report) missing.push("profit and loss");
    if (!counts.BalanceSheet) missing.push("balance sheet");
    if (!counts.RecurringReport) missing.push("recurring expenses");
    if (counts.BudgetChecksFailed) missing.push("project budgets");
    if (counts.TimeUnavailable) missing.push("time entries");
    return missing;
}

export function reportChecks(started:string, now:number, dates:{
    balance:string; history:string; recurring:string; recurringFailed?:boolean;
}) {
    const checks:string[]=[];
    const invalid=(stamp:string)=>{
        const time=Date.parse(stamp);
        return !Number.isFinite(time) || time < Date.parse(started) || now-time > 36*3600000 || time>now+60000;
    };
    if (invalid(dates.balance)) checks.push("The balance sheet is missing or older than the transaction refresh. Check balances.");
    if (invalid(dates.history)) checks.push("The profit and loss report is missing or older than the transaction refresh. Refresh QuickBooks.");
    if (invalid(dates.recurring) || dates.recurringFailed) checks.push("Recurring QuickBooks costs need a fresh check. Verify schedules in Costs.");
    return checks;
}
