import { calculateUsd } from "./money.ts";
function normalizedAddress(value: unknown): string { try { return `0x${BigInt(String(value)).toString(16)}`.toLowerCase(); } catch { return ""; } }
function positiveNumber(value: unknown): number | null { const n=Number(value); return Number.isFinite(n)&&n>0?n:null; }
function nonNegativeNumber(value: unknown): number | null { const n=Number(value); return Number.isFinite(n)&&n>=0?n:null; }
/** Ekubo pair TVL balances are display-unit amounts. Require a USD price for every non-zero reserve so we never silently understate TVL. */
export function calculatePairTvlUsd(tvlByToken: unknown, usdPrices: Map<string, number>): number | null {
  if (!Array.isArray(tvlByToken)||tvlByToken.length===0) return null;
  let totalUsd=0, valuedTokens=0;
  for (const entry of tvlByToken as Array<Record<string,unknown>>) {
    const token=normalizedAddress(entry?.token), balance=nonNegativeNumber(entry?.balance);
    if (!token||balance===null) return null;
    if (balance===0) continue;
    const price=positiveNumber(usdPrices.get(token));
    if (price===null) return null;
    totalUsd+=balance*price; valuedTokens++;
  }
  return valuedTokens>0&&Number.isFinite(totalUsd)&&totalUsd>0?totalUsd:null;
}
export function formatTokenPrice(value: unknown): string {
  if (value === null || value === undefined || value === "") return "Not available";
  const amount = Number(value);
  if (!Number.isFinite(amount) || amount <= 0) return "Not available";
  return "$" + amount.toLocaleString("en-US", { maximumSignificantDigits: 8 });
}

export function resolveTokenMarketData({dexData,ekuboPrice,ekuboLiquidity,executionPrice,totalSupplyRaw,tokenDecimals}:{
  dexData?:{price?:unknown;marketCap?:unknown;liquidity?:unknown}|null; ekuboPrice?:unknown; ekuboLiquidity?:unknown; executionPrice?:unknown; totalSupplyRaw?:string|bigint|null; tokenDecimals:number;
}) {
  const dexPrice=positiveNumber(dexData?.price), indexedEkuboPrice=positiveNumber(ekuboPrice), swapExecutionPrice=positiveNumber(executionPrice);
  const tokenPrice=dexPrice??indexedEkuboPrice??swapExecutionPrice;
  const tokenPriceSource=dexPrice!==null?"dexscreener":indexedEkuboPrice!==null?"ekubo":swapExecutionPrice!==null?"trade_execution":"unavailable";
  const dexMarketCap=positiveNumber(dexData?.marketCap);
  let marketCapUsd:string|null=dexMarketCap!==null?dexMarketCap.toString():null;
  let marketCapSource=dexMarketCap!==null?"dexscreener":"unavailable";
  if(marketCapUsd===null&&tokenPrice!==null&&totalSupplyRaw!==null&&totalSupplyRaw!==undefined){
    try { const supply=BigInt(totalSupplyRaw); if(supply>0n&&Number.isInteger(tokenDecimals)&&tokenDecimals>=0&&tokenDecimals<=78){marketCapUsd=calculateUsd(supply,tokenDecimals,tokenPrice).formatted;marketCapSource="factory_total_supply_estimate";} } catch { /* Never guess a cap from malformed supply. */ }
  }
  const dexLiquidity=nonNegativeNumber(dexData?.liquidity), indexedEkuboLiquidity=nonNegativeNumber(ekuboLiquidity);
  const liquidityUsd=dexLiquidity??indexedEkuboLiquidity;
  const liquiditySource=dexLiquidity!==null?"dexscreener":indexedEkuboLiquidity!==null?"ekubo":"unavailable";
  return {tokenPrice,tokenPriceSource,marketCapUsd,marketCapSource,liquidityUsd,liquiditySource};
}

/** Preserve tiny positive liquidity values instead of rounding them down to a misleading $0.00. */
export function formatLiquidityUsd(value: unknown): string {
  if (value === null || value === undefined || value === "") return "N/A";
  const amount = Number(value);
  if (!Number.isFinite(amount) || amount < 0) return "N/A";
  if (amount > 0 && amount < 0.005) return "<$0.01";
  return "$" + amount.toLocaleString("en-US", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
}
