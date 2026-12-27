import { NextRequest, NextResponse } from "next/server";
import { createServerSupabaseClient } from "@/lib/supabase/server";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import { isSameRequestOrigin } from "@/lib/security/request-origin";
import { KUBO_CHAIN_CONFIG } from "@/lib/kubo/network-config";

const ADDRESS = /^0x[0-9a-fA-F]{1,64}$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const RAW = /^\d{1,78}$/;

function normalizeAddress(value: unknown): string | null {
  if (typeof value !== "string" || !ADDRESS.test(value)) return null;
  try {
    const n = BigInt(value);
    return n > 0n && n < (1n << 251n) ? "0x" + n.toString(16) : null;
  } catch { return null; }
}

async function getUser() {
  const supabase = await createServerSupabaseClient();
  const { data: { user }, error } = await supabase.auth.getUser();
  if (error || !user) return null;
  return user;
}

export async function GET(request: NextRequest) {
  if (!isSameRequestOrigin(request)) return NextResponse.json({ error: "Invalid request origin." }, { status: 403 });
  const user = await getUser();
  if (!user) return NextResponse.json({ error: "Sign in to manage automatic trades." }, { status: 401 });

  const admin = createSupabaseAdminClient();
  const [{ data, error }, { data: sessions, error: sessionError }] = await Promise.all([
    admin.from("portfolio_auto_trade_rules")
      .select("id, session_key_id, account_address, token_address, side, amount_per_execution_raw, max_total_raw, successful_total_raw, interval_seconds, min_strk_reserve_raw, status, next_run_at, last_status, last_error, created_at, updated_at")
      .eq("user_id", user.id).order("created_at", { ascending: false }),
    admin.from("portfolio_session_keys")
      .select("id, account_address, expires_at")
      .eq("user_id", user.id).eq("chain_id", "SN_MAIN").eq("status", "active")
      .gt("expires_at", new Date().toISOString()).not("account_address", "is", null),
  ]);
  if (error || sessionError) return NextResponse.json({ error: "Could not load automatic trade settings." }, { status: 503 });
  const ruleIds = (data ?? []).map((rule) => rule.id);
  const { data: runs, error: runsError } = ruleIds.length
    ? await admin.from("portfolio_auto_trade_runs")
        .select("id, rule_id, scheduled_for, status, requested_amount_raw, actual_sold_raw, transaction_hash, error_message, created_at, updated_at")
        .in("rule_id", ruleIds).order("created_at", { ascending: false }).limit(100)
    : { data: [], error: null };
  if (runsError) return NextResponse.json({ error: "Could not load automatic trade history." }, { status: 503 });
  return NextResponse.json({
    rules: data ?? [],
    sessions: sessions ?? [],
    runs: runs ?? [],
    automationEnabled: process.env.KUBOFUN_AUTO_TRADE_ENABLED === "true",
  }, { headers: { "Cache-Control": "no-store" } });
}

export async function POST(request: NextRequest) {
  if (!isSameRequestOrigin(request)) return NextResponse.json({ error: "Invalid request origin." }, { status: 403 });
  const user = await getUser();
  if (!user) return NextResponse.json({ error: "Sign in to create an automatic trade rule." }, { status: 401 });

  try {
    const body = await request.json();
    const sessionKeyId = typeof body?.sessionKeyId === "string" && UUID.test(body.sessionKeyId) ? body.sessionKeyId : null;
    const accountAddress = normalizeAddress(body?.accountAddress);
    const tokenAddress = normalizeAddress(body?.tokenAddress);
    const amount = typeof body?.amountPerExecutionRaw === "string" && RAW.test(body.amountPerExecutionRaw) ? BigInt(body.amountPerExecutionRaw) : 0n;
    const maxTotal = typeof body?.maxTotalRaw === "string" && RAW.test(body.maxTotalRaw) ? BigInt(body.maxTotalRaw) : 0n;
    const reserve = typeof body?.minStrkReserveRaw === "string" && RAW.test(body.minStrkReserveRaw) ? BigInt(body.minStrkReserveRaw) : 0n;
    const interval = Number(body?.intervalSeconds ?? 60);

    if (!sessionKeyId || !accountAddress || !tokenAddress || amount <= 0n || amount > ((1n << 128n) - 1n) || maxTotal < amount ||
        reserve <= 0n || !Number.isSafeInteger(interval) || interval < 60 || interval > 2147483647) {
      return NextResponse.json({ error: "Check the wallet, token, sell amount, total limit and interval." }, { status: 400 });
    }

    const admin = createSupabaseAdminClient();
    const { data: session, error: sessionError } = await admin.from("portfolio_session_keys")
      .select("id, owner_address, account_address, status, expires_at")
      .eq("id", sessionKeyId).eq("user_id", user.id).eq("chain_id", "SN_MAIN")
      .eq("account_address", accountAddress).eq("status", "active")
      .gt("expires_at", new Date().toISOString()).maybeSingle();
    if (sessionError) throw sessionError;
    if (!session) return NextResponse.json({ error: "This wallet needs an active automated trading session first." }, { status: 409 });
    if (tokenAddress === normalizeAddress(KUBO_CHAIN_CONFIG.mainnet.strk)) {
      return NextResponse.json({ error: "Choose a token other than STRK. Automatic selling converts the selected token into STRK." }, { status: 400 });
    }

    const { data: identity, error: identityError } = await admin.from("wallet_auth_identities")
      .select("address_normalized").eq("user_id", user.id).eq("chain_id", "SN_MAIN")
      .eq("address_normalized", normalizeAddress(session.owner_address)).maybeSingle();
    if (identityError) throw identityError;
    if (!identity) return NextResponse.json({ error: "The child wallet owner is not linked to this account." }, { status: 403 });

    const { data: rule, error } = await admin.from("portfolio_auto_trade_rules").insert({
      user_id: user.id,
      session_key_id: session.id,
      chain_id: "SN_MAIN",
      account_address: accountAddress,
      token_address: tokenAddress,
      side: "SELL",
      amount_per_execution_raw: amount.toString(),
      max_total_raw: maxTotal.toString(),
      min_strk_reserve_raw: reserve.toString(),
      interval_seconds: interval,
      status: "paused",
      next_run_at: null,
    }).select("id, account_address, token_address, amount_per_execution_raw, max_total_raw, successful_total_raw, interval_seconds, min_strk_reserve_raw, status").single();
    if (error) throw error;
    return NextResponse.json({ rule }, { status: 201 });
  } catch {
    return NextResponse.json({ error: "The automatic sell rule could not be saved." }, { status: 503 });
  }
}

export async function PATCH(request: NextRequest) {
  if (!isSameRequestOrigin(request)) return NextResponse.json({ error: "Invalid request origin." }, { status: 403 });
  const user = await getUser();
  if (!user) return NextResponse.json({ error: "Sign in to update automatic trades." }, { status: 401 });

  try {
    const body = await request.json();
    const id = typeof body?.id === "string" && UUID.test(body.id) ? body.id : null;
    const action = body?.action;
    const intervalSeconds = Number(body?.intervalSeconds);
    if (!id || !["start", "pause", "cancel", "set_interval"].includes(action)) {
      return NextResponse.json({ error: "Choose a valid rule and action." }, { status: 400 });
    }

    const admin = createSupabaseAdminClient();
    const { data: current, error: readError } = await admin.from("portfolio_auto_trade_rules")
      .select("id, session_key_id, status, successful_total_raw, max_total_raw, interval_seconds")
      .eq("id", id).eq("user_id", user.id).maybeSingle();
    if (readError) throw readError;
    if (!current) return NextResponse.json({ error: "Automatic sell rule not found." }, { status: 404 });
    if (current.status === "completed") return NextResponse.json({ error: "This rule has already reached its sell limit." }, { status: 409 });

    if (action === "set_interval" && (!Number.isSafeInteger(intervalSeconds) || intervalSeconds < 60 || intervalSeconds > 2147483647)) {
      return NextResponse.json({ error: "Choose an interval of at least 60 seconds." }, { status: 400 });
    }

    if (action === "start") {
      if (process.env.KUBOFUN_AUTO_TRADE_ENABLED !== "true") {
        return NextResponse.json({ error: "The automatic execution service is not enabled yet. This rule remains paused." }, { status: 503 });
      }
      const { data: session, error } = await admin.from("portfolio_session_keys")
        .select("id").eq("id", current.session_key_id).eq("user_id", user.id)
        .eq("status", "active").gt("expires_at", new Date().toISOString()).maybeSingle();
      if (error) throw error;
      if (!session) return NextResponse.json({ error: "The wallet session has expired or been revoked. Activate it again before starting." }, { status: 409 });
    }

    const patch = action === "set_interval"
      ? { interval_seconds: intervalSeconds, next_run_at: current.status === "active" ? new Date(Date.now() + intervalSeconds * 1000).toISOString() : null, updated_at: new Date().toISOString() }
      : action === "start"
        ? { status: "active", next_run_at: new Date().toISOString(), updated_at: new Date().toISOString() }
        : action === "pause"
          ? { status: "paused", next_run_at: null, updated_at: new Date().toISOString() }
          : { status: "cancelled", next_run_at: null, updated_at: new Date().toISOString() };

    const { data: updated, error } = await admin.from("portfolio_auto_trade_rules")
      .update(patch).eq("id", id).eq("user_id", user.id)
      .select("id, status, next_run_at, interval_seconds, successful_total_raw, max_total_raw").single();
    if (error) throw error;
    return NextResponse.json({ rule: updated });
  } catch {
    return NextResponse.json({ error: "The automatic sell rule could not be updated." }, { status: 503 });
  }
}
