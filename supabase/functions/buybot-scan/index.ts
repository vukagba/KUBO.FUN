import { runBuybotScan } from "../_shared/buybot/worker.ts";

const INTERNAL_SECRET = Deno.env.get("BUYBOT_INTERNAL_SECRET") || "";
const SCAN_BUDGET_MS = 48_000;
const SCAN_INTERVAL_MS = 5_000;

function constantTimeEqual(a: string, b: string): boolean {
  if (!a || !b || a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

async function deliverPendingAlerts() {
  try {
    const url = (Deno.env.get("SUPABASE_URL") || "").replace(/[/]$/, "");
    const secret = Deno.env.get("BUYBOT_INTERNAL_SECRET") || "";
    if (!url || !secret) return;
    const response = await fetch(`${url}/functions/v1/buybot-telegram`, {
      method: "POST",
      headers: { "x-buybot-internal-secret": secret },
      signal: AbortSignal.timeout(10_000),
    });
    if (!response.ok) console.error("Alert delivery trigger returned", response.status);
  } catch (error) {
    console.error("Could not trigger alert delivery:", error);
  }
}

Deno.serve(async (req: Request) => {
  if (req.method !== "POST") return new Response("Method not allowed", { status: 405 });
  const supplied = req.headers.get("x-buybot-cron-secret") || "";
  if (!constantTimeEqual(supplied, INTERNAL_SECRET)) {
    return new Response("Unauthorized", { status: 401 });
  }

  const deadline = Date.now() + SCAN_BUDGET_MS;
  let cycles = 0;
  let successfulCycles = 0;
  let lastError = "";

  while (Date.now() < deadline && cycles < 8) {
    cycles++;
    try {
      await runBuybotScan();
      successfulCycles++;
      await deliverPendingAlerts();
    } catch (error) {
      lastError = String(error?.message || error);
      console.error("BuyBot scan cycle failed:", error);
    }

    if (Date.now() + SCAN_INTERVAL_MS >= deadline) break;
    await new Promise((resolve) => setTimeout(resolve, SCAN_INTERVAL_MS));
  }

  if (successfulCycles === 0) {
    return Response.json({ ok: false, cycles, error: lastError || "No scan cycle completed." }, { status: 500 });
  }

  return Response.json({
    ok: true,
    cycles,
    successfulCycles,
    scanIntervalMs: SCAN_INTERVAL_MS,
    elapsedMs: SCAN_BUDGET_MS - Math.max(0, deadline - Date.now()),
  });
});
