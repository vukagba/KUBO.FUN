import { connection } from "next/server";
import { rpcFetch } from "@/lib/kubo/rpc-fetch";
import { RpcProvider, transaction } from "starknet";
import { KUBO_CHAIN_CONFIG } from "@/lib/kubo/network-config";
import { getKuboLaunchQuote } from "@/lib/kubo/launch-quote";

const CHAIN_ID = "23448594291968334";
const RPC_URL = KUBO_CHAIN_CONFIG.mainnet.rpcUrl;
const ROUTER = "0x0199741822c2dc722f6f605204f35e56dbc23bceed54818168c4c49e4fb8737e";
const ADDRESS_PATTERN = /^0x[0-9a-fA-F]{1,64}$/;
const MAX_U128 = (1n << 128n) - 1n;

type QuoteNode = {
  pool_key: { token0: string; token1: string; fee: string; tick_spacing: number | string; extension: string };
  sqrt_ratio_limit: string;
  skip_ahead: number | string;
};
type QuoteSplit = { amount_specified: string; amount_calculated: string; route: QuoteNode[] };
type EkuboQuote = { block_number: number; total_calculated: string; splits: QuoteSplit[] };

function address(value: string) {
  if (!ADDRESS_PATTERN.test(value)) throw new Error("Invalid Starknet address in Ekubo route.");
  return "0x" + BigInt(value).toString(16);
}
function u256(value: bigint): [string, string] {
  if (value < 0n || value >= 1n << 256n) throw new Error("Invalid u256 in Ekubo route.");
  return [(value & MAX_U128).toString(), (value >> 128n).toString()];
}
function encodeSwaps(quote: EkuboQuote, tokenIn: string, tokenOut: string, amountIn: bigint) {
  if (!Array.isArray(quote.splits) || quote.splits.length === 0) throw new Error("No executable Ekubo route.");
  const swaps = [quote.splits.length.toString()];
  let inputSum = 0n;
  let outputSum = 0n;

  for (const split of quote.splits) {
    const specified = BigInt(split.amount_specified);
    const calculated = BigInt(split.amount_calculated);
    if (specified <= 0n || specified > MAX_U128 || calculated <= 0n || !split.route?.length) {
      throw new Error("Ekubo returned an invalid split.");
    }
    inputSum += specified;
    outputSum += calculated;
    swaps.push(split.route.length.toString());

    let current = address(tokenIn);
    for (const node of split.route) {
      const key = node.pool_key;
      const token0 = address(key.token0);
      const token1 = address(key.token1);
      if (BigInt(token0) >= BigInt(token1)) throw new Error("Pool token ordering is invalid.");
      const next = current === token0 ? token1 : current === token1 ? token0 : "";
      if (!next) throw new Error("Route hop does not connect to the previous token.");
      const fee = BigInt(key.fee);
      const spacing = BigInt(key.tick_spacing);
      const skip = BigInt(node.skip_ahead);
      const sqrt = BigInt(node.sqrt_ratio_limit);
      if (fee < 0n || fee > MAX_U128 || spacing <= 0n || spacing > MAX_U128 ||
          skip < 0n || skip > MAX_U128 || sqrt < 0n || sqrt >= 1n << 256n) {
        throw new Error("Ekubo returned out-of-range pool parameters.");
      }
      const [sqrtLow, sqrtHigh] = u256(sqrt);
      swaps.push(token0, token1, fee.toString(), spacing.toString(), address(key.extension),
        sqrtLow, sqrtHigh, skip.toString());
      current = next;
    }
    if (current !== address(tokenOut)) throw new Error("Route does not terminate at the requested output token.");
    // Cairo Swap { route, token_amount: { token, amount: { mag, sign } } }
    swaps.push(address(tokenIn), specified.toString(), "0");
  }

  if (inputSum !== amountIn || outputSum !== BigInt(quote.total_calculated)) {
    throw new Error("Ekubo split totals do not match the requested trade.");
  }
  return { calldata: swaps, inputSum, outputSum };
}

function readU256(data: string[]) {
  return BigInt(data[0] ?? "0") + (BigInt(data[1] ?? "0") << 128n);
}
function readSigned(data: string[], cursor: { value: number }) {
  const mag = BigInt(data[cursor.value++] ?? "0");
  const sign = BigInt(data[cursor.value++] ?? "0") !== 0n;
  return { mag, sign };
}
function decodeDeltas(data: string[], splits: QuoteSplit[], tokenIn: string, tokenOut: string) {
  const cursor = { value: 0 };
  const splitCount = Number(BigInt(data[cursor.value++] ?? "0"));
  if (splitCount !== splits.length) throw new Error("Router quote returned a different number of splits.");
  let inputTotal = 0n;
  let outputTotal = 0n;
  const details: Array<{ input: string; expectedOutput: string; output: string; deviationPpm: string; hops: number }> = [];

  for (let i = 0; i < splitCount; i++) {
    const hopCount = Number(BigInt(data[cursor.value++] ?? "0"));
    if (hopCount !== splits[i].route.length) throw new Error("Router quote returned a different route length.");
    const deltas = [];
    for (let j = 0; j < hopCount; j++) {
      deltas.push({ amount0: readSigned(data, cursor), amount1: readSigned(data, cursor) });
    }
    const first = splits[i].route[0].pool_key;
    const last = splits[i].route[hopCount - 1].pool_key;
    const inputIsToken0 = address(first.token0) === address(tokenIn);
    const inputDelta = inputIsToken0 ? deltas[0].amount0 : deltas[0].amount1;
    const outputIsToken0 = address(last.token0) === address(tokenOut);
    const outputDelta = outputIsToken0 ? deltas[hopCount - 1].amount0 : deltas[hopCount - 1].amount1;
    if (inputDelta.sign || !outputDelta.sign || inputDelta.mag === 0n || outputDelta.mag === 0n) {
      throw new Error("Router quote returned unexpected input/output delta signs.");
    }
    const expectedInput = BigInt(splits[i].amount_specified);
    const expectedOutput = BigInt(splits[i].amount_calculated);
    if (inputDelta.mag !== expectedInput) {
      throw new Error("The deployed router's per-split input differs from Ekubo's quote.");
    }
    const deviation = outputDelta.mag > expectedOutput
      ? outputDelta.mag - expectedOutput
      : expectedOutput - outputDelta.mag;
    const deviationPpm = expectedOutput === 0n ? 1_000_000n
      : (deviation * 1_000_000n + expectedOutput - 1n) / expectedOutput;
    inputTotal += inputDelta.mag;
    outputTotal += outputDelta.mag;
    details.push({
      input: inputDelta.mag.toString(),
      expectedOutput: expectedOutput.toString(),
      output: outputDelta.mag.toString(),
      deviationPpm: deviationPpm.toString(),
      hops: hopCount,
    });
  }
  if (cursor.value !== data.length) throw new Error("Router quote returned unexpected trailing data.");
  const maxDeviationPpm = details.reduce(
    (maximum, item) => BigInt(item.deviationPpm) > maximum ? BigInt(item.deviationPpm) : maximum,
    0n,
  );
  return { inputTotal, outputTotal, details, maxDeviationPpm };
}

export async function POST(request: Request) {
  await connection();
  try {
    const body = await request.json();
    const accountAddress = typeof body.account === "string" ? address(body.account.trim()) : "";
    const tokenIn = typeof body.tokenIn === "string" ? address(body.tokenIn.trim()) : "";
    const tokenOut = typeof body.tokenOut === "string" ? address(body.tokenOut.trim()) : "";
    const amount = typeof body.amount === "string" ? body.amount.trim() : "";
    const slippageBps = typeof body.slippageBps === "string" ? BigInt(body.slippageBps) : -1n;
    if (!accountAddress || !tokenIn || !tokenOut || tokenIn === tokenOut ||
        !/^[1-9][0-9]*$/.test(amount) || slippageBps < 1n || slippageBps > 4900n) {
      return Response.json({ success: false, simulated: false, error: "A valid account, token pair, amount and slippage are required." }, { status: 400 });
    }

    const grossAmount = BigInt(amount);
    const amountToSwap = grossAmount;
    if (amountToSwap <= 0n) throw new Error("Swap amount must be positive.");
    const kuboQuote = await getKuboLaunchQuote(
      tokenIn,
      tokenOut,
      amountToSwap.toString(),
    );

    let quote: EkuboQuote & { quote_timestamp: number };

    if (kuboQuote) {
      quote = kuboQuote.quote as EkuboQuote & { quote_timestamp: number };
    } else {
      const quoterUrl = ["https://prod-api-quoter.ekubo.org", CHAIN_ID, amountToSwap.toString(), tokenIn, tokenOut].join("/");
      const quoteResponse = await fetch(quoterUrl, { cache: "no-store", signal: AbortSignal.timeout(12000) });
      if (!quoteResponse.ok) {
        return Response.json({ success: false, simulated: false, error: "Ekubo could not quote this pair." }, { status: 502 });
      }
      quote = await quoteResponse.json() as EkuboQuote & { quote_timestamp: number };
    }
    const quoteAge = Math.floor(Date.now() / 1000) - Number(quote.quote_timestamp);
    if (!Number.isSafeInteger(Number(quote.quote_timestamp)) || quoteAge < -5 || quoteAge > 15) {
      throw new Error("The quote timestamp is invalid, in the future, or stale. Refresh it and simulate again.");
    }

    const encoded = encodeSwaps(quote, tokenIn, tokenOut, amountToSwap);
    const provider = new RpcProvider({ nodeUrl: RPC_URL, baseFetch: rpcFetch });
    const routerCall = {
      contractAddress: ROUTER,
      entrypoint: "quote_multi_multihop_swap",
      calldata: encoded.calldata,
    };
    const routerResult = await provider.callContract(routerCall, quote.block_number);
    const decoded = decodeDeltas(routerResult, quote.splits, tokenIn, tokenOut);
    const outputDeviation = decoded.outputTotal > encoded.outputSum
      ? decoded.outputTotal - encoded.outputSum
      : encoded.outputSum - decoded.outputTotal;
    const totalDeviationPpm = (outputDeviation * 1_000_000n + encoded.outputSum - 1n) / encoded.outputSum;
    if (decoded.inputTotal !== encoded.inputSum || totalDeviationPpm > 100n || decoded.maxDeviationPpm > 100n) {
      throw new Error("The deployed router quote does not sufficiently match Ekubo's quote. Wallet execution remains unavailable.");
    }

    const minimumOutput = encoded.outputSum * (10000n - slippageBps) / 10000n;
    if (minimumOutput <= 0n) throw new Error("Minimum received is below one base unit.");
    const deadline = BigInt(quote.quote_timestamp + 30);
    if (deadline > (1n << 64n) - 1n) throw new Error("Quote expiry is outside the router's supported range.");

    const [inputDust, outputDust] = await Promise.all([
      provider.callContract({ contractAddress: tokenIn, entrypoint: "balance_of", calldata: [ROUTER] }, "latest"),
      provider.callContract({ contractAddress: tokenOut, entrypoint: "balance_of", calldata: [ROUTER] }, "latest"),
    ]);
    if (readU256(inputDust) !== 0n || readU256(outputDust) !== 0n) {
      throw new Error("The Ekubo router has a pre-existing input/output balance. Simulation stopped to protect unrelated funds.");
    }

    const [inputLow, inputHigh] = u256(amountToSwap);
    const [minimumLow, minimumHigh] = u256(minimumOutput);
    const calls = [
      { contract_address: ROUTER, entry_point: "expires", calldata: [deadline.toString()] },
      { contract_address: tokenIn, entry_point: "transfer", calldata: [ROUTER, inputLow, inputHigh] },
      { contract_address: ROUTER, entry_point: "multi_multihop_swap", calldata: encoded.calldata },
      { contract_address: ROUTER, entry_point: "clear_minimum_to_recipient", calldata: [tokenOut, minimumLow, minimumHigh, accountAddress] },
      { contract_address: ROUTER, entry_point: "clear_minimum_to_recipient", calldata: [tokenIn, "0", "0", accountAddress] },
    ];
    // Account class versions use different SNIP-6 multicall encodings.
    // Detect the deployed account class instead of assuming every wallet is Cairo 1.
    const accountClass = await provider.getClassAt(accountAddress);
    const accountCairoVersion: "0" | "1" =
      "sierra_program" in accountClass ? "1" : "0";
    const accountCalldata = transaction.getExecuteCalldata(
      calls.map((call) => ({
        contractAddress: call.contract_address,
        entrypoint: call.entry_point,
        calldata: call.calldata,
      })),
      accountCairoVersion,
    );
    const nonce = await provider.getNonceForAddress(accountAddress, "latest");
    // Raw JSON-RPC FELT values must be hex-encoded. Starknet.js call serializers
    // can return decimal strings, which provider helpers normally normalize.
    const rpcFelt = (value: string | bigint) => {
      const parsed = BigInt(value);
      if (parsed < 0n) throw new Error("Negative felt in simulated transaction.");
      return "0x" + parsed.toString(16);
    };
    const rpcCalldata = accountCalldata.map(rpcFelt);
    const rpcNonce = rpcFelt(nonce);
    const simulationResponse = await fetch(RPC_URL, {
      method: "POST",
      cache: "no-store",
      headers: { "content-type": "application/json", accept: "application/json" },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 1,
        method: "starknet_simulateTransactions",
        params: {
          block_id: "latest",
          transactions: [{
            type: "INVOKE",
            version: "0x3",
            sender_address: accountAddress,
            calldata: rpcCalldata,
            signature: [],
            nonce: rpcNonce,
            resource_bounds: {
              l1_gas: { max_amount: "0x10000000", max_price_per_unit: "0x100000000000" },
              l2_gas: { max_amount: "0x100000000", max_price_per_unit: "0x100000000000" },
              l1_data_gas: { max_amount: "0x10000000", max_price_per_unit: "0x100000000000" },
            },
            tip: "0x0",
            paymaster_data: [],
            account_deployment_data: [],
            nonce_data_availability_mode: "L1",
            fee_data_availability_mode: "L1",
          }],
          simulation_flags: ["SKIP_VALIDATE", "SKIP_FEE_CHARGE"],
        },
      }),
    });
    const simulationBody = await simulationResponse.json();
    if (!simulationResponse.ok || simulationBody.error) {
      throw new Error(simulationBody.error?.message ?? "Starknet could not simulate the wallet transaction.");
    }
    const simulation = simulationBody.result?.[0];
    const trace = simulation?.transaction_trace;
    const execution = trace?.execute_invocation;
    const revertReason = simulation?.revert_error ?? execution?.revert_reason ?? execution?.revert_error;
    if (revertReason) {
      const fullReason = typeof revertReason === "string" ? revertReason : JSON.stringify(revertReason);
      throw new Error(`Wallet transaction simulation reverted: ${fullReason}`);
    }
    if (!execution) throw new Error("Starknet returned no account execution trace. Wallet execution remains locked.");

    return Response.json({
      success: true,
      simulated: true,
      account: accountAddress,
      accountCairoVersion,
      quote,
      minimumOutput: minimumOutput.toString(),
      routerQuoteOutput: decoded.outputTotal.toString(),
      quoteDeviationPpm: totalDeviationPpm.toString(),
      quoteBlock: quote.block_number,
      simulationBlock: await provider.getBlockNumber(),
      estimatedFee: simulation?.fee_estimation?.overall_fee ?? null,
      feeUnit: simulation?.fee_estimation?.unit ?? null,
      platformFeeBps: "0",
      platformFeeAmount: "0",
      amountToSwap: amountToSwap.toString(),
      feeToken: null,
      feeTreasury: null,
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Wallet transaction simulation failed.";
    return Response.json({ success: false, simulated: false, error: message }, { status: 502 });
  }
}

export async function GET(request: Request) {
  await connection();
  try {
    const { searchParams } = new URL(request.url);
    const tokenIn = searchParams.get("tokenIn")?.trim() ?? "";
    const tokenOut = searchParams.get("tokenOut")?.trim() ?? "";
    const amount = searchParams.get("amount")?.trim() ?? "";
    if (!ADDRESS_PATTERN.test(tokenIn) || !ADDRESS_PATTERN.test(tokenOut) ||
        tokenIn.toLowerCase() === tokenOut.toLowerCase() || !/^[1-9][0-9]*$/.test(amount)) {
      return Response.json({ success: false, error: "Valid distinct token addresses and a positive base-unit amount are required." }, { status: 400 });
    }

    const kuboQuote = await getKuboLaunchQuote(tokenIn, tokenOut, amount);
    let quote: EkuboQuote;

    if (kuboQuote) {
      quote = kuboQuote.quote as EkuboQuote;
    } else {
      const quoterUrl = ["https://prod-api-quoter.ekubo.org", CHAIN_ID, amount, tokenIn, tokenOut].join("/");
      const quoteResponse = await fetch(quoterUrl, { cache: "no-store", signal: AbortSignal.timeout(12000) });
      if (!quoteResponse.ok) {
        return Response.json({ success: false, error: "Ekubo could not quote this pair." }, { status: 502 });
      }
      quote = await quoteResponse.json() as EkuboQuote;
    }

    const encoded = encodeSwaps(quote, tokenIn, tokenOut, BigInt(amount));
    const provider = new RpcProvider({ nodeUrl: RPC_URL, baseFetch: rpcFetch });
    const call = { contractAddress: ROUTER, entrypoint: "quote_multi_multihop_swap", calldata: encoded.calldata };
    const [routerResult, latestResult, rpcBlockNumber] = await Promise.all([
      provider.callContract(call, quote.block_number),
      provider.callContract(call, "latest"),
      provider.getBlockNumber(),
    ]);
    const decoded = decodeDeltas(routerResult, quote.splits, tokenIn, tokenOut);
    const latestDecoded = decodeDeltas(latestResult, quote.splits, tokenIn, tokenOut);

    const outputDeviation = decoded.outputTotal > encoded.outputSum
      ? decoded.outputTotal - encoded.outputSum
      : encoded.outputSum - decoded.outputTotal;
    const totalDeviationPpm = (outputDeviation * 1_000_000n + encoded.outputSum - 1n) / encoded.outputSum;
    const totalsMatch = decoded.inputTotal === encoded.inputSum &&
      totalDeviationPpm <= 100n && decoded.maxDeviationPpm <= 100n;
    const latestTotalsMatch = latestDecoded.inputTotal === encoded.inputSum &&
      (latestDecoded.outputTotal > encoded.outputSum
        ? latestDecoded.outputTotal - encoded.outputSum
        : encoded.outputSum - latestDecoded.outputTotal) * 1_000_000n <= encoded.outputSum * 100n;

    return Response.json({
      success: true,
      verified: totalsMatch,
      totalsMatch,
      expectedInput: encoded.inputSum.toString(),
      routerInput: decoded.inputTotal.toString(),
      expectedOutput: encoded.outputSum.toString(),
      routerOutput: decoded.outputTotal.toString(),
      totalDeviationPpm: totalDeviationPpm.toString(),
      maxSplitDeviationPpm: decoded.maxDeviationPpm.toString(),
      latestRouterOutput: latestDecoded.outputTotal.toString(),
      latestTotalsMatch,
      rpcBlockNumber,
      router: ROUTER,
      quoteBlock: quote.block_number,
      splits: quote.splits.length,
      hops: quote.splits.reduce((sum, split) => sum + split.route.length, 0),
      input: decoded.inputTotal.toString(),
      output: decoded.outputTotal.toString(),
      perSplit: decoded.details,
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Router route verification failed.";
    return Response.json({ success: false, verified: false, error: message }, { status: 502 });
  }
}
