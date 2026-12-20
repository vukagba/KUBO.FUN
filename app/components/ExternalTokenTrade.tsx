"use client";

import EkuboSwap from "@/app/components/EkuboSwap";

export default function ExternalTokenTrade({
  tokenAddress,
  tokenSymbol,
  tokenName,
  tokenDecimals,
  quoteSymbol = "STRK",
}: {
  tokenAddress: string;
  tokenSymbol: string;
  tokenName: string;
  tokenDecimals: number;
  quoteSymbol?: "STRK" | "USDC";
}) {
  return (
    <EkuboSwap
      inline
      initialTokenAddress={tokenAddress}
      initialTokenSymbol={tokenSymbol}
      initialTokenName={tokenName}
      initialTokenDecimals={tokenDecimals}
      initialQuoteSymbol={quoteSymbol}
    />
  );
}
