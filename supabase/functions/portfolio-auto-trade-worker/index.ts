import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient, type SupabaseClient } from "https://esm.sh/@supabase/supabase-js@2.90.1";
import { RpcProvider } from "npm:starknet@10.8.0";

type PoolKey = { token0: string; token1: string; fee: string; tick_spacing: number | string; extension: string };
type Quote = {
  quote_timestamp?: number;
  total_calculated: string;
  splits: Array<{
    amount_specified: string;
    amount_calculated: string;
    route: Array<{ pool_key: PoolKey; sqrt_ratio_limit: string; skip_ahead: number | string }>;
  }>;
};
type Rule = {
  id: string; user_id: string; session_key_id: string; account_address: string;
  token_address: string; amount_per_execution_raw: string; max_total_raw: string;
  successful_total_raw: string; min_strk_reserve_raw: string; status: string;
};

const U128_MAX = (1n << 128n) - 1n;
const U256_MAX = 1n << 256n;

function address(value: string): string {
  if (!/^0x[0-9a-f]{1,64}$/i.test(value)) throw new Error("Invalid Starknet address.");
  const n = BigInt(value);
  if (n <= 0n || n >= (1n << 251n)) throw new Error("Invalid Starknet address.");
  return "0x" + n.toString(16);
}
function splitU256(value: bigint): [string, string] {
  if (value < 0n || value >= U256_MAX) throw new Error("Invalid u256 amount.");
  return [(value & U128_MAX).toString(), (value >> 128n).toString()];
}
function encodeRoutes(quote: Quote, tokenIn: string, tokenOut: string, expectedInput: bigint): string[] {
  if (!Array.isArray(quote.splits) || !quote.splits.length) throw new Error("No executable route.");
  const input = address(tokenIn);
  const output = address(tokenOut);
  const data = [String(quote.splits.length)];
  let inputTotal = 0n;
  let outputTotal = 0n;
  for (const split of quote.splits) {
    const specified = BigInt(split.amount_specified);
    const calculated = BigInt(split.amount_calculated);
    if (specified <= 0n || specified > U128_MAX || calculated <= 0n || !split.route.length) throw new Error("Invalid route split.");
    inputTotal += specified;
    outputTotal += calculated;
    data.push(String(split.route.length));
    let current = input;
    for (const node of split.route) {
      const token0 = address(node.pool_key.token0);
      const token1 = address(node.pool_key.token1);
      if (BigInt(token0) >= BigInt(token1)) throw new Error("Invalid pool token order.");
      const next = current === token0 ? token1 : current === token1 ? token0 : "";
      if (!next) throw new Error("Route does not connect.");
      const fee = BigInt(node.pool_key.fee);
      const spacing = BigInt(node.pool_key.tick_spacing);
      const skip = BigInt(node.skip_ahead);
      const sqrt = BigInt(node.sqrt_ratio_limit);
      if (fee < 0n || fee > U128_MAX || spacing <= 0n || spacing > U128_MAX ||
          skip < 0n || skip > U128_MAX || sqrt < 0n || sqrt >= U256_MAX) throw new Error("Invalid Ekubo pool parameters.");
      const [low, high] = splitU256(sqrt);
      data.push(token0, token1, fee.toString(), spacing.toString(), address(node.pool_key.extension), low, high, skip.toString());
      current = next;
    }
    if (current !== output) throw new Error("Route does not reach the sell quote asset.");
    data.push(input, specified.toString(), "0");
  }
  if (inputTotal !== expectedInput || outputTotal !== BigInt(quote.total_calculated)) throw new Error("Quote totals do not match route data.");
  return data;
}

async function readBalance(provider: RpcProvider, token: string, account: string): Promise<bigint> {
  const result = await provider.callContract({ contractAddress: token, entrypoint: "balance_of", calldata: [account] });
  return BigInt(result[0] ?? "0") + (BigInt(result[1] ?? "0") << 128n);
}
async function readPolicy(provider: RpcProvider, account: string, token: string) {
  const result = await provider.callContract({ contractAddress: account, entrypoint: "get_token_policy", calldata: [token] });
  return { allowed: BigInt(result[0] ?? "0") !== 0n, maxPerTrade: BigInt(result[1] ?? "0"), dailyLimit: BigInt(result[2] ?? "0") };
}
async function finalize(supabase: SupabaseClient, runId: string, status: string, amount = "0", txHash: string | null = null, code: string | null = null, message: string | null = null) {
  const { error } = await supabase.rpc("finalize_portfolio_auto_trade_run", {
    p_run_id: runId, p_status: status, p_actual_sold_raw: amount,
    p_transaction_hash: txHash, p_error_code: code, p_error_message: message,
  });
  if (error) throw error;
}

Deno.serve(async (req: Request) => {
  if (req.method !== "POST") return new Response("Method not allowed", { status: 405 });
  const suppliedSecret = req.headers.get("x-kubofun-auto-trade-secret") ?? "";

  const supabaseUrl = Deno.env.get("SUPABASE_URL") ?? "";
  const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";
  const appUrl = (Deno.env.get("KUBOFUN_APP_URL") ?? "https://kubo-fun.vercel.app").replace(/\/$/, "");
  const rpcUrl = Deno.env.get("KUBOFUN_STARKNET_RPC_URL") ?? "https://api.zan.top/public/starknet-mainnet/rpc/v0_10";
  const strkToken = Deno.env.get("KUBOFUN_STRK_TOKEN_ADDRESS") ?? "0x04718f5a0fc34cc1af16a1cdee98ffb20c31f5cd61d6ab07201858f4287c938d";
  if (!supabaseUrl || !serviceKey || !appUrl || !rpcUrl || !strkToken) {
    return Response.json({ error: "Automation worker configuration is incomplete." }, { status: 503 });
  }

  const supabase = createClient(supabaseUrl, serviceKey, { auth: { persistSession: false, autoRefreshToken: false } });
  const { data: authorized, error: authError } = await supabase.rpc("verify_auto_trade_worker_secret", { p_secret: suppliedSecret });
  if (authError || authorized !== true) return new Response("Unauthorized", { status: 401 });

  // Independent execution kill switch. The worker must remain inert unless
  // explicitly enabled in its own Edge Function environment.
  if (Deno.env.get("KUBOFUN_AUTO_TRADE_ENABLED") !== "true") {
    return Response.json({ processed: 0, disabled: true }, { status: 503 });
  }

  const provider = new RpcProvider({ nodeUrl: rpcUrl });

  // Reconcile uncertain broadcasts before claiming new work. Never retry a
  // transaction whose submission or finality is not yet known.
  const { data: uncertainRuns } = await supabase.from("portfolio_auto_trade_runs")
    .select("id,rule_id,request_id,requested_amount_raw")
    .eq("status", "uncertain").not("request_id", "is", null).limit(25);
  for (const uncertain of uncertainRuns ?? []) {
    try {
      const { data: rule } = await supabase.from("portfolio_auto_trade_rules")
        .select("user_id").eq("id", uncertain.rule_id).single();
      if (!rule) continue;
      const { data: execution } = await supabase.from("portfolio_trade_executions")
        .select("status,transaction_hash")
        .eq("user_id", rule.user_id).eq("request_id", uncertain.request_id).maybeSingle();
      if (!execution) {
        // The trade API records its idempotency row before broadcasting. No
        // record means the request never reached the broadcast stage.
        await finalize(supabase, uncertain.id, "failed", "0", null, "NO_SUBMISSION_RECORD", "The previous attempt was not submitted; it can be retried.");
        continue;
      }
      if (execution.status === "confirmed") {
        await finalize(supabase, uncertain.id, "successful", uncertain.requested_amount_raw, execution.transaction_hash);
        continue;
      }
      if (execution.status === "reverted" || execution.status === "failed") {
        await finalize(supabase, uncertain.id, "failed", "0", execution.transaction_hash, "TRANSACTION_FAILED", "The previous sale was confirmed as failed.");
        continue;
      }
      if (execution.transaction_hash) {
        const receipt = await provider.getTransactionReceipt(execution.transaction_hash) as { execution_status?: string; executionStatus?: string };
        const status = receipt.execution_status ?? receipt.executionStatus;
        if (status === "SUCCEEDED") {
          await finalize(supabase, uncertain.id, "successful", uncertain.requested_amount_raw, execution.transaction_hash);
        } else if (status === "REVERTED") {
          await finalize(supabase, uncertain.id, "failed", "0", execution.transaction_hash, "TRANSACTION_REVERTED", "The previous sale reverted on Starknet.");
        }
      }
    } catch {
      // Keep the run uncertain. It must not be retried until the chain result is known.
    }
  }

  const { data: runs, error: claimError } = await supabase.rpc("claim_portfolio_auto_trade_runs", { p_limit: 10 });
  if (claimError) return Response.json({ error: "Could not claim scheduled sell runs." }, { status: 503 });

  const results: Array<{ runId: string; status: string }> = [];
  for (const run of (runs ?? []) as Array<{ id: string; rule_id: string; requested_amount_raw: string }>) {
    let txHash: string | null = null;
    let executionRequestId: string | null = null;
    let executionUserId: string | null = null;
    try {
      const { data: rule, error: ruleError } = await supabase.from("portfolio_auto_trade_rules")
        .select("id,user_id,session_key_id,account_address,token_address,amount_per_execution_raw,max_total_raw,successful_total_raw,min_strk_reserve_raw,status")
        .eq("id", run.rule_id).single();
      if (ruleError || !rule) throw new Error("Sell rule could not be loaded.");
      const typedRule = rule as Rule;
      executionUserId = typedRule.user_id;
      if (typedRule.status !== "active") {
        await finalize(supabase, run.id, "failed", "0", null, "RULE_NOT_ACTIVE", "The sell rule is not active.");
        results.push({ runId: run.id, status: "failed" }); continue;
      }

      const { data: session, error: sessionError } = await supabase.from("portfolio_session_keys")
        .select("id,status,expires_at,owner_address,account_address")
        .eq("id", typedRule.session_key_id).eq("user_id", typedRule.user_id)
        .eq("account_address", typedRule.account_address).eq("status", "active")
        .gt("expires_at", new Date().toISOString()).maybeSingle();
      if (sessionError || !session) throw new Error("The wallet trading permission is expired or revoked.");

      const sellAmount = BigInt(run.requested_amount_raw);
      if (sellAmount <= 0n || sellAmount > U128_MAX) throw new Error("The sell amount is outside the supported range.");

      // KuboFun launch tokens must be sold against their recorded launch quote
      // asset (STRK or USDC). Ordinary Ekubo tokens default to STRK.
      const launchesResponse = await fetch(appUrl + "/api/launches", {
        headers: { "cache-control": "no-store" },
      });
      const launchesData = await launchesResponse.json();
      if (!launchesResponse.ok || !launchesData?.success || !Array.isArray(launchesData.launches)) {
        throw new Error("The token launch registry is temporarily unavailable.");
      }
      const launch = launchesData.launches.find((item: { token?: string }) =>
        typeof item.token === "string" && address(item.token) === address(typedRule.token_address)
      );
      const outputToken = launch
        ? address(String(launch.quoteAsset ?? ""))
        : strkToken;
      const [tokenBalance, strkBalance, inputPolicy, outputPolicy] = await Promise.all([
        readBalance(provider, typedRule.token_address, typedRule.account_address),
        readBalance(provider, strkToken, typedRule.account_address),
        readPolicy(provider, typedRule.account_address, typedRule.token_address),
        readPolicy(provider, typedRule.account_address, outputToken),
      ]);
      if (tokenBalance < sellAmount || strkBalance < BigInt(typedRule.min_strk_reserve_raw)) {
        await finalize(supabase, run.id, "waiting", "0", null, "INSUFFICIENT_BALANCE_OR_GAS", "Waiting for enough token balance and STRK fee reserve.");
        results.push({ runId: run.id, status: "waiting" }); continue;
      }
      if (!inputPolicy.allowed || inputPolicy.maxPerTrade < sellAmount || inputPolicy.dailyLimit < sellAmount) {
        throw new Error("The owner-approved token limits do not allow this sell amount.");
      }
      if (!outputPolicy.allowed) {
        const outputSymbol = launch?.quoteSymbol === "USDC" ? "USDC" : "STRK";
        await finalize(supabase, run.id, "waiting", "0", null, "OUTPUT_TOKEN_NOT_ALLOWED", `Waiting for the owner to allow ${outputSymbol} as the output token.`);
        results.push({ runId: run.id, status: "waiting" }); continue;
      }

      const fee = sellAmount * 50n / 10000n;
      const netInput = sellAmount - fee;
      if (fee <= 0n || netInput <= 0n) throw new Error("Sell amount is too small after the service fee.");

      const quoteResponse = await fetch(appUrl + "/api/ekubo/quote?" + new URLSearchParams({
        tokenIn: typedRule.token_address, tokenOut: outputToken, amount: netInput.toString(),
      }).toString(), { headers: { "cache-control": "no-store" } });
      const quoteData = await quoteResponse.json();
      if (!quoteResponse.ok || !quoteData?.success || !quoteData?.quote) throw new Error(quoteData?.error ?? "Ekubo quote unavailable.");
      const quote = quoteData.quote as Quote;
      const now = Math.floor(Date.now() / 1000);
      // Ekubo documents quote_timestamp as optional. KuboFun's exact-launch
      // quote supplies it; ordinary Ekubo quotes may omit it. In that case,
      // anchor the short execution deadline to the time this fresh quote arrived.
      const quoteTimestamp = quote.quote_timestamp ?? now;
      if (!Number.isSafeInteger(quoteTimestamp) || quoteTimestamp < now - 30 || quoteTimestamp > now + 5) {
        throw new Error("The Ekubo quote expired.");
      }

      const poolMap = new Map<string, PoolKey>();
      for (const split of quote.splits) for (const node of split.route) {
        const key = node.pool_key;
        poolMap.set([key.token0,key.token1,key.fee,key.tick_spacing,key.extension].map(String).join(":"), key);
      }
      for (const key of poolMap.values()) {
        const allowed = await provider.callContract({
          contractAddress: typedRule.account_address, entrypoint: "get_pool_allowed",
          calldata: [key.token0,key.token1,key.fee,String(key.tick_spacing),key.extension],
        });
        if (BigInt(allowed[0] ?? "0") === 0n) throw new Error("An Ekubo pool in the quote has not been approved by the wallet owner.");
      }

      const expected = BigInt(quote.total_calculated);
      const minimum = expected * 9900n / 10000n;
      if (minimum <= 0n || minimum > U128_MAX) throw new Error("Quoted output is outside the supported range.");
      const routeCalldata = encodeRoutes(quote, typedRule.token_address, outputToken, netInput);
      const workerSecret = suppliedSecret;
      const requestId = crypto.randomUUID();
      executionRequestId = requestId;
      const { data: requestIdRow, error: requestIdError } = await supabase.from("portfolio_auto_trade_runs")
        .update({ request_id: requestId, updated_at: new Date().toISOString() })
        .eq("id", run.id).eq("status", "processing")
        .select("id").single();
      if (requestIdError || !requestIdRow) throw requestIdError ?? new Error("The scheduled sell run could not be locked for submission.");
      const submitResponse = await fetch(appUrl + "/api/portfolio-treasury/session-trades", {
        method: "POST",
        headers: { "content-type": "application/json", "x-kubofun-auto-trade-secret": workerSecret },
        body: JSON.stringify({
          userId: typedRule.user_id,
          sessionKeyId: typedRule.session_key_id,
          requestId,
          autoTradeRunId: run.id,
          ownerAddress: session.owner_address,
          accountAddress: typedRule.account_address,
          inputToken: typedRule.token_address,
          outputToken,
          grossInput: sellAmount.toString(),
          minOutput: minimum.toString(),
          minStrkReserveRaw: typedRule.min_strk_reserve_raw,
          deadline: quoteTimestamp + 30,
          routeCalldata,
        }),
      });
      const submitData = await submitResponse.json();
      txHash = typeof submitData?.transactionHash === "string" ? submitData.transactionHash : null;
      if (submitData?.status === "waiting") {
        await finalize(supabase, run.id, "waiting", "0", null, "INSUFFICIENT_GAS", submitData?.error ?? "Waiting for sufficient STRK gas.");
        results.push({ runId: run.id, status: "waiting" });
      } else if (submitData?.status === "not_submitted") {
        await finalize(supabase, run.id, "failed", "0", null, "RULE_NO_LONGER_ACTIVE", submitData?.error ?? "The rule was paused before submission. No trade was sent.");
        results.push({ runId: run.id, status: "failed" });
      } else if (submitResponse.ok && submitData?.status === "confirmed" && txHash) {
        await finalize(supabase, run.id, "successful", sellAmount.toString(), txHash);
        results.push({ runId: run.id, status: "successful" });
      } else if (submitData?.error?.includes("reverted") || submitData?.status === "reverted") {
        await finalize(supabase, run.id, "failed", "0", txHash, "TRANSACTION_REVERTED", "The sale transaction failed on Starknet.");
        results.push({ runId: run.id, status: "failed" });
      } else {
        await finalize(supabase, run.id, "uncertain", "0", txHash, "SUBMISSION_UNCERTAIN", "The transaction result is not confirmed. Checking its status before another sale.");
        results.push({ runId: run.id, status: "uncertain" });
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : "Automatic sell execution failed.";
      let finalStatus: "failed" | "uncertain" = "failed";
      let finalCode = "EXECUTION_FAILED";
      let finalMessage = message;
      let finalHash = txHash;

      // A timeout or server error after account.execute may still hide a
      // broadcast. Consult the idempotency record before deciding whether a
      // failed run is safe to retry. Never mark a possibly submitted trade as
      // failed merely because the HTTP response was lost.
      if (executionRequestId && executionUserId) {
        try {
          const { data: execution } = await supabase.from("portfolio_trade_executions")
            .select("status,transaction_hash")
            .eq("user_id", executionUserId)
            .eq("request_id", executionRequestId)
            .maybeSingle();
          if (execution?.status === "confirmed") {
            await finalize(supabase, run.id, "successful", run.requested_amount_raw, execution.transaction_hash ?? null);
            results.push({ runId: run.id, status: "successful" });
            continue;
          }
          if (execution?.status === "reverted" || execution?.status === "failed") {
            finalHash = execution.transaction_hash ?? finalHash;
          } else if (execution?.status === "processing" || execution?.status === "submitted") {
            finalStatus = "uncertain";
            finalCode = "SUBMISSION_UNCERTAIN";
            finalMessage = "The trade may have been submitted. Checking its status before another sale.";
            finalHash = execution.transaction_hash ?? finalHash;
          }
        } catch {
          finalStatus = "uncertain";
          finalCode = "STATUS_LOOKUP_FAILED";
          finalMessage = "The trade status could not be verified. It will not be retried until checked.";
        }
      }

      try {
        await finalize(supabase, run.id, finalStatus, "0", finalHash, finalCode, finalMessage);
      } catch { /* Keep the original failure in function logs. */ }
      results.push({ runId: run.id, status: finalStatus });
    }
  }

  return Response.json({ processed: results.length, results });
});
