import { NextRequest, NextResponse } from "next/server";
import { RpcProvider } from "starknet";
import { KUBO_CHAIN_CONFIG } from "@/lib/kubo/network-config";
import { createServerSupabaseClient } from "@/lib/supabase/server";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import { isSameRequestOrigin } from "@/lib/security/request-origin";

const STARKNET_MAINNET = "SN_MAIN";
const REQUEST_ID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export async function GET(request: NextRequest) {
  if (!isSameRequestOrigin(request)) {
    return NextResponse.json({ error: "Invalid request origin." }, { status: 403 });
  }

  const requestId = request.nextUrl.searchParams.get("requestId") ?? "";
  if (!REQUEST_ID_PATTERN.test(requestId)) {
    return NextResponse.json({ error: "A valid trade request ID is required." }, { status: 400 });
  }

  try {
    const supabase = await createServerSupabaseClient();
    const { data: { user }, error: authError } = await supabase.auth.getUser();
    if (authError || !user) {
      return NextResponse.json({ error: "Sign in to check this trade." }, { status: 401 });
    }

    const admin = createSupabaseAdminClient();
    const { data: execution, error } = await admin
      .from("portfolio_trade_executions")
      .select("request_id, account_address, status, transaction_hash, updated_at")
      .eq("user_id", user.id)
      .eq("chain_id", STARKNET_MAINNET)
      .eq("request_id", requestId)
      .maybeSingle();

    if (error) throw error;
    if (!execution) {
      return NextResponse.json({ error: "Trade request was not found." }, { status: 404 });
    }

    if (execution.status !== "submitted" || !execution.transaction_hash) {
      return NextResponse.json({
        status: execution.status,
        transactionHash: execution.transaction_hash,
        safeToRetry: execution.status === "failed",
      }, { headers: { "Cache-Control": "no-store" } });
    }

    const provider = new RpcProvider({ nodeUrl: KUBO_CHAIN_CONFIG.mainnet.rpcUrl });
    try {
      const receipt = await provider.getTransactionReceipt(execution.transaction_hash) as {
        execution_status?: string;
        executionStatus?: string;
        finality_status?: string;
      };
      const executionStatus = receipt.execution_status ?? receipt.executionStatus;
      if (executionStatus === "SUCCEEDED") {
        await admin.from("portfolio_trade_executions")
          .update({ status: "confirmed", updated_at: new Date().toISOString() })
          .eq("user_id", user.id)
          .eq("request_id", requestId);
        return NextResponse.json({
          status: "confirmed",
          transactionHash: execution.transaction_hash,
          accountAddress: execution.account_address,
        }, { headers: { "Cache-Control": "no-store" } });
      }
      if (executionStatus === "REVERTED") {
        await admin.from("portfolio_trade_executions")
          .update({ status: "reverted", updated_at: new Date().toISOString() })
          .eq("user_id", user.id)
          .eq("request_id", requestId);
        return NextResponse.json({
          status: "reverted",
          transactionHash: execution.transaction_hash,
          safeToRetry: true,
        }, { headers: { "Cache-Control": "no-store" } });
      }
    } catch {
      // A not-yet-indexed transaction remains submitted; never resubmit it here.
    }

    return NextResponse.json({
      status: "submitted",
      transactionHash: execution.transaction_hash,
      accountAddress: execution.account_address,
    }, { headers: { "Cache-Control": "no-store" } });
  } catch {
    return NextResponse.json({ error: "Could not retrieve trade status." }, { status: 503 });
  }
}
