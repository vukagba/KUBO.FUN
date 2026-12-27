const INTERNAL_SECRET = Deno.env.get("BUYBOT_INTERNAL_SECRET") || "";
const BOT_TOKEN = Deno.env.get("BUYBOT_TELEGRAM_BOT_TOKEN") || "";
const WEBHOOK_SECRET = Deno.env.get("BUYBOT_TELEGRAM_WEBHOOK_SECRET") || "";
const SUPABASE_URL = Deno.env.get("SUPABASE_URL")?.replace(/\/$/, "") || "";

function constantTimeEqual(a: string, b: string): boolean {
  if (!a || !b || a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

Deno.serve(async (req: Request) => {
  if (req.method !== "POST") return new Response("Method not allowed", { status: 405 });
  const supplied = req.headers.get("x-buybot-cron-secret") || "";
  if (!constantTimeEqual(supplied, INTERNAL_SECRET)) {
    return new Response("Unauthorized", { status: 401 });
  }
  if (!BOT_TOKEN || !WEBHOOK_SECRET || !SUPABASE_URL) {
    return Response.json({ ok: false, error: "Required Supabase Function secrets are missing." }, { status: 500 });
  }

  const webhookUrl = `${SUPABASE_URL}/functions/v1/buybot-telegram`;
  try {
    const response = await fetch(`https://api.telegram.org/bot${BOT_TOKEN}/setWebhook`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        url: webhookUrl,
        secret_token: WEBHOOK_SECRET,
        allowed_updates: ["message"],
        drop_pending_updates: false
      }),
      signal: AbortSignal.timeout(20000)
    });
    const result = await response.json();
    if (!response.ok || !result.ok) {
      console.error("Telegram setWebhook failed:", result);
      return Response.json({ ok: false, error: result.description || "Telegram rejected webhook setup." }, { status: 502 });
    }
    return Response.json({ ok: true, webhook_url: webhookUrl, telegram: result });
  } catch (error) {
    console.error("Webhook setup failed:", error);
    return Response.json({ ok: false, error: String(error?.message || error) }, { status: 502 });
  }
});
