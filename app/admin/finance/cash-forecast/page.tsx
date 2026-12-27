import {applyRecord,bankRecord} from "./bank-record.ts";
import { requireFinanceViewer } from "../../page-access.ts";
import { readPlan } from "./store.ts";
import { readSources, readFinancialDetails } from "./sources.ts";
import {listReviews} from "../../../lib/finance/qbo/review.ts";
import {forecastHistory} from "../../../lib/finance/forecast-watch.ts";
import {openAttention} from "../queries.ts";
import {currentActivity} from "./map-bank-server.ts";
import Planner from "./Planner.tsx";
import "./planner.css";
import "./lens.css";
export const dynamic = "force-dynamic";
export default async function CashForecastPage() {
    const user = await requireFinanceViewer();
    const result = await Promise.all([readSources(), readPlan(), readFinancialDetails().catch(()=>null),listReviews(user).catch(()=>null),forecastHistory().catch(()=>null)]).catch(()=>null);
    if(result){
        const [data,initial,detail,reviews,history]=result;
        const [bank,activity,alerts]=await Promise.all([bankRecord().catch(()=>null),currentActivity(data).catch(()=>null),openAttention().then(rows=>({count:rows.length,critical:rows.find(x=>x.severity==="critical")?.title})).catch(()=>null)]);
        return <Planner alerts={alerts} activity={activity} history={history} reviews={reviews} detail={detail} data={applyRecord(data,bank)} initial={{ ...initial, viewer: user.id }}/>;
    }
    else {
        return <main className="admin-main"><h1 className="admin-h1">Money Map</h1><p role="alert">The complete financial snapshot could not be loaded. Forecasts are paused until the data is available.</p><a href="/admin/finance/health">Check system health</a> · <a href="/admin/finance">Retry</a> · <a href="/admin/finance/alerts">See alerts</a></main>;
    }
}
