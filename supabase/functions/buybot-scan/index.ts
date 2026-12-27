import { runBuybotScan } from "../_shared/buybot/worker.ts";

const INTERNAL_SECRET = Deno.env.get("BUYBOT_INTERNAL_SECRET") || "";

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

  try {
    // The scanner is triggered every minute. One bounded 200-block pass is
    // comfortably ahead of observed Starknet block production and avoids
    // repeatedly querying the same token metadata and price feeds.
    await runBuybotScan();
    await deliverPendingAlerts();
    return Response.json({ ok: true, cycles: 1, successfulCycles: 1 });
  } catch (error) {
    console.error("BuyBot scan invocation failed:", error);
    return Response.json(
      { ok: false, cycles: 1, error: String(error?.message || error) },
      { status: 500 },
    );
  }
});
