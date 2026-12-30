import { calculatePairTvlUsd, formatLiquidityUsd, resolveTokenMarketData } from "./market-data.ts";
function eq(actual:unknown,expected:unknown,label:string){if(actual!==expected)throw new Error(`${label}: expected ${String(expected)}, got ${String(actual)}`);}
Deno.test("pair TVL sums both priced reserves",()=>eq(calculatePairTvlUsd([{token:"0x1",balance:"100"},{token:"0x2",balance:"20"}],new Map([["0x1",0.01],["0x2",0.5]])),11,"TVL"));
Deno.test("pair TVL stays unavailable if one reserve is unpriced",()=>eq(calculatePairTvlUsd([{token:"0x1",balance:"100"},{token:"0x2",balance:"20"}],new Map([["0x1",0.01]])),null,"TVL"));
Deno.test("DexScreener price has priority",()=>{const x=resolveTokenMarketData({dexData:{price:2},ekuboPrice:1.5,executionPrice:1,tokenDecimals:18});eq(x.tokenPrice,2,"price");eq(x.tokenPriceSource,"dexscreener","source");});
Deno.test("zero DexScreener liquidity falls back to positive Ekubo TVL",()=>{const x=resolveTokenMarketData({dexData:{liquidity:0},ekuboLiquidity:1250,tokenDecimals:18});eq(x.liquidityUsd,1250,"liquidity");eq(x.liquiditySource,"ekubo","source");});
Deno.test("zero liquidity from both providers remains unavailable",()=>{const x=resolveTokenMarketData({dexData:{liquidity:0},ekuboLiquidity:0,tokenDecimals:18});eq(x.liquidityUsd,null,"liquidity");eq(x.liquiditySource,"unavailable","source");});
Deno.test("positive DexScreener liquidity remains preferred",()=>{const x=resolveTokenMarketData({dexData:{liquidity:250},ekuboLiquidity:1250,tokenDecimals:18});eq(x.liquidityUsd,250,"liquidity");eq(x.liquiditySource,"dexscreener","source");});
Deno.test("Ekubo price is second priority",()=>{const x=resolveTokenMarketData({ekuboPrice:0.25,executionPrice:0.2,tokenDecimals:18});eq(x.tokenPrice,0.25,"price");eq(x.tokenPriceSource,"ekubo","source");});
Deno.test("execution price is clearly labelled as fallback",()=>{const x=resolveTokenMarketData({executionPrice:0.125,tokenDecimals:18});eq(x.tokenPrice,0.125,"price");eq(x.tokenPriceSource,"trade_execution","source");});
Deno.test("Factory supply creates an explicitly estimated FDV",()=>{const x=resolveTokenMarketData({ekuboPrice:0.25,totalSupplyRaw:(1000n*10n**18n).toString(),tokenDecimals:18});eq(x.marketCapUsd,"250.00000000","FDV");eq(x.marketCapSource,"factory_total_supply_estimate","source");});
Deno.test("DexScreener market cap remains authoritative",()=>{const x=resolveTokenMarketData({dexData:{price:2,marketCap:12345},ekuboPrice:1,totalSupplyRaw:(1000n*10n**18n).toString(),tokenDecimals:18});eq(x.marketCapUsd,"12345","market cap");eq(x.marketCapSource,"dexscreener","source");});

Deno.test("tiny token prices retain significant digits in Telegram output", async () => {
  const { formatTokenPrice } = await import("./market-data.ts");
  eq(formatTokenPrice("0.0000000000123456789"), "$0.000000000012345679", "tiny price");
});

Deno.test("tiny positive liquidity is not displayed as zero", () => eq(formatLiquidityUsd("0.000000004"), "<$0.01", "tiny liquidity"));
Deno.test("zero liquidity is shown as unavailable, not a false $0.00", () => eq(formatLiquidityUsd(0), "N/A", "zero liquidity"));
Deno.test("missing liquidity remains unavailable", () => eq(formatLiquidityUsd(null), "N/A", "missing liquidity"));
