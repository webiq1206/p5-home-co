import { requireFinanceViewer } from "../page-access.ts";
import CashForecastPage from "./cash-forecast/page.tsx";
export const dynamic="force-dynamic";

// Preserve hash and review links. The legacy forecast URL uses the same component.
export default async function MoneyMapPage() {
  await requireFinanceViewer();
  return <CashForecastPage/>;
}
