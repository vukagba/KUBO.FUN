import { connection } from "next/server";
import { getKuboLaunchQuote } from "@/lib/kubo/launch-quote";

const CHAIN_ID = "23448594291968334";
const ADDRESS_PATTERN = /^0x[0-9a-fA-F]{1,64}$/;
const AMOUNT_PATTERN = /^[1-9][0-9]*$/;

export async function GET(request: Request) {
  await connection();

  const { searchParams } = new URL(request.url);
  const tokenIn = searchParams.get("tokenIn")?.trim() ?? "";
  const tokenOut = searchParams.get("tokenOut")?.trim() ?? "";
  const amount = searchParams.get("amount")?.trim() ?? "";

  if (!ADDRESS_PATTERN.test(tokenIn) || !ADDRESS_PATTERN.test(tokenOut)) {
    return Response.json({ success: false, error: "A valid Starknet token address is required." }, { status: 400 });
  }
  if (BigInt(tokenIn) === BigInt(tokenOut)) {
    return Response.json({ success: false, error: "Choose two different tokens." }, { status: 400 });
  }
  if (!AMOUNT_PATTERN.test(amount)) {
    return Response.json({ success: false, error: "Amount must be a positive integer in token base units." }, { status: 400 });
  }

  try {
    const kuboResult = await getKuboLaunchQuote(tokenIn, tokenOut, amount);

    if (kuboResult) {
      return Response.json({
        success: true,
        chainId: CHAIN_ID,
        tokenIn,
        tokenOut,
        amountIn: amount,
        amountToSwap: amount,
        platformFeeBps: "0",
        platformFeeAmount: "0",
        feeToken: null,
        source: "kubo-exact-launch-pool",
        launchToken: kuboResult.launchToken,
        quoteAsset: kuboResult.quoteAsset,
        quoteSymbol: kuboResult.quoteSymbol,
        quote: kuboResult.quote,
      }, { headers: { "Cache-Control": "no-store" } });
    }

    const url = [
      "https://prod-api-quoter.ekubo.org",
      CHAIN_ID,
      amount,
      tokenIn,
      tokenOut,
    ].join("/");

    const response = await fetch(url, {
      cache: "no-store",
      signal: AbortSignal.timeout(12000),
      headers: { accept: "application/json" },
    });

    const body = await response.json().catch(() => null);
    if (!response.ok) {
      return Response.json({
        success: false,
        error: typeof body?.message === "string"
          ? body.message
          : "Ekubo could not find a quote for this token pair and amount.",
      }, { status: 502 });
    }

    return Response.json({
      success: true,
      chainId: CHAIN_ID,
      tokenIn,
      tokenOut,
      amountIn: amount,
      amountToSwap: amount,
      platformFeeBps: "0",
      platformFeeAmount: "0",
      feeToken: null,
      quote: body,
    }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    return Response.json({
      success: false,
      error: error instanceof Error ? error.message : "Ekubo quote request failed.",
    }, { status: 502 });
  }
}
