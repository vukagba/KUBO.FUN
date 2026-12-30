export type PairPriceCandidate = {
  address: string;
  priceUsd: number;
  liquidityUsd: number;
  volume24hUsd: number;
  trades24h: number;
  pairAddress: string | null;
};

type PairLike = {
  pairAddress?: string;
  baseToken?: { address?: string };
  quoteToken?: { address?: string };
  priceUsd?: string | number;
  priceNative?: string | number;
  liquidity?: { usd?: number };
  volume?: { h24?: number };
  txns?: { h24?: { buys?: number; sells?: number } };
};

function validPrice(value: unknown): number | null {
  const number = Number(value);
  return Number.isFinite(number) && number > 0 ? number : null;
}

function normalizeAddress(value: string): string {
  return value.toLowerCase().replace(/^0x0+/, "0x");
}

/**
 * DEX Screener's priceUsd is the base-token price. Its priceNative is the
 * amount of quote token for one base token, so the quote-token USD price can
 * be derived without treating the quote token as zero.
 */
export function getPairPriceCandidates(pair: PairLike): PairPriceCandidate[] {
  const baseAddress = pair.baseToken?.address;
  const quoteAddress = pair.quoteToken?.address;
  if (!baseAddress || !quoteAddress) return [];

  const basePriceUsd = validPrice(pair.priceUsd);
  const basePerQuote = validPrice(pair.priceNative);
  const liquidityUsd = Math.max(0, Number(pair.liquidity?.usd) || 0);
  const volume24hUsd = Math.max(0, Number(pair.volume?.h24) || 0);
  const trades24h = Math.max(
    0,
    Number(pair.txns?.h24?.buys || 0) + Number(pair.txns?.h24?.sells || 0),
  );
  const common = {
    liquidityUsd,
    volume24hUsd,
    trades24h,
    pairAddress: pair.pairAddress || null,
  };
  const candidates: PairPriceCandidate[] = [];

  if (basePriceUsd !== null) {
    candidates.push({
      address: normalizeAddress(baseAddress),
      priceUsd: basePriceUsd,
      ...common,
    });
    if (basePerQuote !== null) {
      const quotePriceUsd = basePriceUsd / basePerQuote;
      if (Number.isFinite(quotePriceUsd) && quotePriceUsd > 0) {
        candidates.push({
          address: normalizeAddress(quoteAddress),
          priceUsd: quotePriceUsd,
          ...common,
        });
      }
    }
  }

  return candidates;
}

/** Prefer the pool with the strongest actual market depth and activity. */
export function isBetterPairPrice(
  candidate: PairPriceCandidate,
  current: PairPriceCandidate | undefined,
): boolean {
  if (!current) return true;
  if (candidate.liquidityUsd !== current.liquidityUsd) {
    return candidate.liquidityUsd > current.liquidityUsd;
  }
  if (candidate.volume24hUsd !== current.volume24hUsd) {
    return candidate.volume24hUsd > current.volume24hUsd;
  }
  return candidate.trades24h > current.trades24h;
}
