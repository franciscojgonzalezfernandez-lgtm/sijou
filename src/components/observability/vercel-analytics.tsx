import { analyticsConfig } from "@/domain/observability/config";

/**
 * F-005 CA-4: Vercel Web Analytics and Speed Insights (cookie-free), production only. Imported on
 * demand, so pages where they are off carry none of their code.
 */
export async function VercelAnalytics() {
  const { webAnalytics, speedInsights } = analyticsConfig(process.env);
  const [analytics, insights] = await Promise.all([
    webAnalytics ? import("@vercel/analytics/next") : undefined,
    speedInsights ? import("@vercel/speed-insights/next") : undefined,
  ]);
  return (
    <>
      {analytics && <analytics.Analytics />}
      {insights && <insights.SpeedInsights />}
    </>
  );
}
