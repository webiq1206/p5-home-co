/**
 * POST /api/cron/p5-estimator-delivery
 *
 * Called by .github/workflows/p5-estimator-recovery.yml every 5 minutes when
 * P5_ESTIMATOR_RECOVERY_ENABLED is true. See runDeliveryCron in lib/p5/adminEndpoint.ts.
 */
export {runDeliveryCron as POST} from "@/lib/p5/adminEndpoint";
export const runtime="nodejs";
export const dynamic="force-dynamic";
export const maxDuration=60;
