import { requireFinanceViewer } from "../../page-access.ts";
import { readPlan } from "./store.ts";
import { readSources } from "./sources.ts";
import Planner from "./Planner.tsx";
import "./planner.css";
export const dynamic = "force-dynamic";
export default async function CashForecastPage() {
    const user = await requireFinanceViewer();
    try {
        const [data, initial] = await Promise.all([readSources(), readPlan()]);
        return <Planner data={data} initial={{ ...initial, viewer: user.id }}/>;
    }
    catch {
        return <main className="admin-main"><h1 className="admin-h1">Cash forecast</h1><p role="alert">The complete financial snapshot could not be loaded. Forecasts are paused until the data is available.</p><a href="/admin/finance/health">Check system health</a></main>;
    }
}
