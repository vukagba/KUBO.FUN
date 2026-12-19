import { connection } from "next/server";

const CHAIN_ID = "23448594291968334";
const ADDRESS_PATTERN = /^0x[0-9a-fA-F]{1,64}$/;
const AMOUNT_PATTERN = /^[1-9][0-9]*$/;
const PLATFORM_FEE_BPS = 25n;

export async function GET(request: Request) {
  await connection();

  const { searchParams } = new URL(request.url);
  const tokenIn = searchParams.get("tokenIn")?.trim() ?? "";
  const tokenOut = searchParams.get("tokenOut")?.trim() ?? "";
  const amount = searchParams.get("amount")?.trim() ?? "";

  if (!ADDRESS_PATTERN.test(tokenIn) || !ADDRESS_PATTERN.test(tokenOut)) {
    return Response.json(
      { success: false, error: "A valid Starknet token address is required." },
      { status: 400 },
    );
  }

  if (tokenIn.toLowerCase() === tokenOut.toLowerCase()) {
    return Response.json(
      { success: false, error: "Choose two different tokens." },
      { status: 400 },
    );
  }

  if (!AMOUNT_PATTERN.test(amount)) {
    return Response.json(
      { success: false, error: "Amount must be a positive integer in token base units." },
      { status: 400 },
    );
  }

  try {
    const grossAmount = BigInt(amount);
    const feeAmount = grossAmount * PLATFORM_FEE_BPS / 10_000n;
    const amountToSwap = grossAmount - feeAmount;
    if (feeAmount <= 0n || amountToSwap <= 0n) {
      return Response.json(
        { success: false, error: "Swap amount is too small to cover the 0.25% STARKSWAP fee." },
        { status: 400 },
      );
    }

    const quoteUrl = [
      "https://prod-api-quoter.ekubo.org",
      CHAIN_ID,
      amountToSwap.toString(),
      tokenIn,
      tokenOut,
    ].join("/");

    const response = await fetch(quoteUrl, {
      cache: "no-store",
      signal: AbortSignal.timeout(12_000),
      headers: { accept: "application/json" },
    });

    const body = await response.json().catch(() => null);

    if (!response.ok) {
      return Response.json(
        {
          success: false,
          error:
            typeof body?.message === "string"
              ? body.message
              : "Ekubo could not find a quote for this token pair and amount.",
        },
        { status: response.status },
      );
    }

    return Response.json({
      success: true,
      chainId: CHAIN_ID,
      tokenIn,
      tokenOut,
      amountIn: grossAmount.toString(),
      platformFeeBps: PLATFORM_FEE_BPS.toString(),
      platformFeeAmount: feeAmount.toString(),
      amountToSwap: amountToSwap.toString(),
      feeToken: tokenIn,
      quote: body,
    });
  } catch (error) {
    const message =
      error instanceof Error ? error.message : "Ekubo quote request failed.";

    return Response.json(
      { success: false, error: message },
      { status: 502 },
    );
  }
}
