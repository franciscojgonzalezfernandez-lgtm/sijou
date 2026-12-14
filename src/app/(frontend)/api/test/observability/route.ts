import { connection, type NextRequest } from "next/server";

import { observabilityTestEnabled } from "@/domain/observability/config";
import { reportAlert } from "@/lib/observability";

/**
 * F-005 plan D-4: server-side observability test, only with OBSERVABILITY_TEST=on and never in
 * production (404 otherwise).
 * - `?action=error&id=…` throws; `onRequestError` reports it (CA-1, CA-2).
 * - `?action=alert&id=…` sends a CA-3 alert.
 * Messages carry fake personal data so the E2E can check it never leaves (CA-2).
 */
export async function GET(request: NextRequest): Promise<Response> {
  await connection();
  if (!observabilityTestEnabled(process.env)) return new Response(null, { status: 404 });
  const params = request.nextUrl.searchParams;
  const id = params.get("id") ?? "none";
  if (params.get("action") === "alert") {
    reportAlert("stripe-webhook", `F-005 alert test ${id} for jane.doe@example.com`, {
      customer: { email: "jane.doe@example.com" },
    });
    return Response.json({ ok: true });
  }
  throw new Error(`F-005 server test ${id} for jane.doe@example.com with sk_test_abc123`);
}
