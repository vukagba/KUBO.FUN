export type PnlTrade = {
  id?: number | string;
  token: string;
  symbol: string;
  side: "BUY" | "SELL";
  tokenAmount: number;
  quoteAmount: number;
  usdValue: number | null;
  feeUsd?: number | null;
  timestamp: number;
  blockNumber?: number | null;
  eventIndex?: number | null;
};

export type PnlPosition = {
  token: string;
  symbol: string;
  buys: number;
  sells: number;
  bought: number;
  sold: number;
  remainingFromTrades: number;
  remainingCostBasis: number | null;
  realizedPnl: number | null;
  buyVolumeUsd: number | null;
  sellVolumeUsd: number | null;
  unmatchedSellAmount: number;
  missingPriceTrades: number;
  missingFeeTrades: number;
  historyComplete: boolean;
};

export type PnlSummary = {
  positions: PnlPosition[];
  realizedPnl: number | null;
  totalBuyVolumeUsd: number | null;
  totalSellVolumeUsd: number | null;
  historyComplete: boolean;
};

type Lot = {
  quantity: number;
  costUsd: number | null;
};

const EPSILON = 1e-12;

function validPositive(value: number): boolean {
  return Number.isFinite(value) && value > 0;
}

function normalizeToken(value: string): string {
  return value.trim().toLowerCase();
}

function tradeOrder(a: PnlTrade, b: PnlTrade): number {
  return (
    a.timestamp - b.timestamp ||
    (a.blockNumber ?? 0) - (b.blockNumber ?? 0) ||
    (a.eventIndex ?? 0) - (b.eventIndex ?? 0) ||
    String(a.id ?? "").localeCompare(String(b.id ?? ""))
  );
}

/**
 * Calculates wallet P&L using FIFO cost-basis accounting.
 *
 * Unknown USD prices remain unknown. They are never silently treated as zero.
 * Fees are included only when supplied as verified USD amounts.
 */
export function calculatePnl(trades: PnlTrade[]): PnlSummary {
  const grouped = new Map<string, PnlTrade[]>();

  for (const trade of trades) {
    const token = normalizeToken(trade.token);

    if (!token || !validPositive(trade.tokenAmount)) continue;
    if (!validPositive(trade.quoteAmount)) continue;
    if (trade.side !== "BUY" && trade.side !== "SELL") continue;

    const current = grouped.get(token) ?? [];
    current.push(trade);
    grouped.set(token, current);
  }

  const positions: PnlPosition[] = [];

  for (const [token, tokenTrades] of grouped) {
    tokenTrades.sort(tradeOrder);

    const lots: Lot[] = [];

    let buys = 0;
    let sells = 0;
    let bought = 0;
    let sold = 0;
    let realizedPnl = 0;
    let realizedComplete = true;
    let buyVolumeUsd = 0;
    let sellVolumeUsd = 0;
    let buyVolumeComplete = true;
    let sellVolumeComplete = true;
    let unmatchedSellAmount = 0;
    let missingPriceTrades = 0;
    let missingFeeTrades = 0;

    const symbol = tokenTrades[0]?.symbol ?? token;

    for (const trade of tokenTrades) {
      const quantity = trade.tokenAmount;
      const grossUsd = trade.usdValue;
      const feeUsd = trade.feeUsd;

      const hasPrice =
        grossUsd !== null &&
        Number.isFinite(grossUsd) &&
        grossUsd >= 0;

      const hasFee =
        feeUsd !== undefined &&
        feeUsd !== null &&
        Number.isFinite(feeUsd) &&
        feeUsd >= 0;

      if (!hasPrice) missingPriceTrades++;
      if (feeUsd === undefined || feeUsd === null) missingFeeTrades++;

      if (trade.side === "BUY") {
        buys++;
        bought += quantity;

        if (hasPrice) {
          buyVolumeUsd += grossUsd;
        } else {
          buyVolumeComplete = false;
        }

        lots.push({
          quantity,
          costUsd: hasPrice
            ? grossUsd + (hasFee ? feeUsd : 0)
            : null,
        });

        if (!hasPrice) {
          realizedComplete = false;
        }

        continue;
      }

      sells++;
      sold += quantity;

      if (hasPrice) {
        sellVolumeUsd += grossUsd;
      } else {
        sellVolumeComplete = false;
      }

      const netProceeds =
        hasPrice
          ? grossUsd - (hasFee ? feeUsd : 0)
          : null;

      if (!hasPrice) {
        realizedComplete = false;
      }

      let remainingToMatch = quantity;
      let allocatedCost = 0;
      let allocatedCostComplete = true;
      let matchedQuantity = 0;

      while (remainingToMatch > EPSILON && lots.length > 0) {
        const lot = lots[0];
        const matched = Math.min(remainingToMatch, lot.quantity);

        if (lot.costUsd === null) {
          allocatedCostComplete = false;
        } else {
          allocatedCost += lot.costUsd * (matched / lot.quantity);
        }

        lot.quantity -= matched;

        if (lot.costUsd !== null) {
          lot.costUsd -= lot.costUsd * (matched / (lot.quantity + matched));
        }

        remainingToMatch -= matched;
        matchedQuantity += matched;

        if (lot.quantity <= EPSILON) {
          lots.shift();
        }
      }

      if (remainingToMatch > EPSILON) {
        unmatchedSellAmount += remainingToMatch;
        realizedComplete = false;
      }

      if (
        netProceeds !== null &&
        allocatedCostComplete &&
        matchedQuantity > EPSILON &&
        remainingToMatch <= EPSILON
      ) {
        realizedPnl += netProceeds - allocatedCost;
      } else {
        realizedComplete = false;
      }
    }

    let remainingFromTrades = 0;
    let remainingCostBasis = 0;
    let remainingCostComplete = true;

    for (const lot of lots) {
      remainingFromTrades += lot.quantity;

      if (lot.costUsd === null) {
        remainingCostComplete = false;
      } else {
        remainingCostBasis += lot.costUsd;
      }
    }

    positions.push({
      token,
      symbol,
      buys,
      sells,
      bought,
      sold,
      remainingFromTrades,
      remainingCostBasis: remainingCostComplete
        ? remainingCostBasis
        : null,
      realizedPnl: realizedComplete ? realizedPnl : null,
      buyVolumeUsd: buyVolumeComplete ? buyVolumeUsd : null,
      sellVolumeUsd: sellVolumeComplete ? sellVolumeUsd : null,
      unmatchedSellAmount,
      missingPriceTrades,
      missingFeeTrades,
      historyComplete:
        realizedComplete &&
        remainingCostComplete &&
        unmatchedSellAmount <= EPSILON &&
        missingPriceTrades === 0 &&
        missingFeeTrades === 0,
    });
  }

  const realizedPositions = positions.filter(
    (position) => position.realizedPnl !== null,
  );

  const realizedPnl =
    realizedPositions.length === positions.length
      ? realizedPositions.reduce(
          (total, position) => total + (position.realizedPnl ?? 0),
          0,
        )
      : null;

  const totalBuyVolumeUsd = positions.every(
    (position) => position.buyVolumeUsd !== null,
  )
    ? positions.reduce(
        (total, position) => total + (position.buyVolumeUsd ?? 0),
        0,
      )
    : null;

  const totalSellVolumeUsd = positions.every(
    (position) => position.sellVolumeUsd !== null,
  )
    ? positions.reduce(
        (total, position) => total + (position.sellVolumeUsd ?? 0),
        0,
      )
    : null;

  return {
    positions,
    realizedPnl,
    totalBuyVolumeUsd,
    totalSellVolumeUsd,
    historyComplete: positions.every(
      (position) => position.historyComplete,
    ),
  };
}
