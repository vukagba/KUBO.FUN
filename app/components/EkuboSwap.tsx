"use client";

import Image from "next/image";

import { useEffect, useMemo, useState } from "react";
import { RpcProvider } from "starknet";
import type { Call } from "@starknet-io/types-js";
import { useWallet } from "./WalletProvider";
import WalletConnect from "./WalletConnect";
import TokenLogo from "./TokenLogo";
import { submitWalletTransaction } from "@/lib/starknet/wallet-transactions";
import { KUBO_CHAIN_CONFIG } from "@/lib/kubo/network-config";

type EkuboSwapProps = {
  initialTokenAddress?: string;
  initialTokenSymbol?: string;
  initialTokenName?: string;
  initialTokenDecimals?: number;
  initialQuoteSymbol?: "STRK" | "USDC";
  inline?: boolean;
};

const RPC_URL = KUBO_CHAIN_CONFIG.mainnet.rpcUrl;
const ROUTER = "0x0199741822c2dc722f6f605204f35e56dbc23bceed54818168c4c49e4fb8737e";
const STRK = KUBO_CHAIN_CONFIG.mainnet.strk;
const USDC = KUBO_CHAIN_CONFIG.mainnet.usdc;
const ETH = "0x49d36570d4e46f48e99674bd3fcc84644ddd6b96f7c741b1562b82f9e004dc7";
const OFFICIAL_KUBO = "0x2323bf6affe6b9b694a8a8be7fd8994683101347f18c6c619e43197d7a49ca4";
const OFFICIAL_KUBO_LOGO = "https://mfxywhpboodextevcpou.supabase.co/storage/v1/object/public/token-media/logos/d520fcbb1fbc1be42c748d3ede11b072.webp";
const GAS_RESERVE = 10n ** 16n;
const MAX_U128 = (1n << 128n) - 1n;
const STARKNET_MAINNET_CHAIN_IDS = new Set([
  "sn_main",
  "0x534e5f4d41494e",
  "23448594291968334",
]);

function assertMainnetAccount(account: { chains?: readonly string[] }) {
  const chains = account.chains ?? [];
  if (chains.length === 0) return;
  const isMainnet = chains.some((chain) => {
    const normalized = chain.trim().toLowerCase();
    const chainId = normalized.includes(":")
      ? normalized.slice(normalized.lastIndexOf(":") + 1)
      : normalized;
    return STARKNET_MAINNET_CHAIN_IDS.has(chainId);
  });
  if (!isMainnet) {
    throw new Error(
      `Wallet network not recognised as Starknet Mainnet (reported: ${chains.join(", ")}). Switch to Starknet Mainnet in your wallet and reconnect.`,
    );
  }
}

type Token = {
  address: string;
  name: string;
  symbol: string;
  decimals: number;
  logo_url?: string | null;
  usd_price?: number | null;
};

type RouteNode = {
  pool_key: {
    token0: string;
    token1: string;
    fee: string;
    tick_spacing: number | string;
    extension: string;
  };
  sqrt_ratio_limit: string;
  skip_ahead: number | string;
};

type QuoteSplit = {
  amount_specified: string;
  amount_calculated: string;
  route: RouteNode[];
};

type EkuboQuote = {
  block_number: number;
  quote_timestamp: number;
  total_calculated: string;
  estimated_gas_cost?: number;
  price_impact?: number;
  splits: QuoteSplit[];
};

function parseAmount(value: string, decimals: number): bigint {
  if (!/^\d+(\.\d*)?$/.test(value)) throw new Error("Enter a valid amount.");
  const [whole, fraction = ""] = value.split(".");
  if (fraction.length > decimals) throw new Error("Too many decimal places.");
  return BigInt(whole) * 10n ** BigInt(decimals) +
    BigInt((fraction + "0".repeat(decimals)).slice(0, decimals) || "0");
}

function formatAmount(value: bigint, decimals: number, places = 6): string {
  const unit = 10n ** BigInt(decimals);
  const whole = value / unit;
  const fraction = (value % unit).toString().padStart(decimals, "0")
    .slice(0, places).replace(/0+$/, "");
  return fraction ? `${whole}.${fraction}` : whole.toString();
}

function splitU256(value: bigint): [string, string] {
  if (value < 0n || value >= 1n << 256n) throw new Error("Invalid u256 route value.");
  return [(value & MAX_U128).toString(), (value >> 128n).toString()];
}

function readU256(data: string[]): bigint {
  return BigInt(data[0] ?? "0") + (BigInt(data[1] ?? "0") << 128n);
}

function normalizeAddress(value: string): string {
  if (!/^0x[0-9a-f]{1,64}$/i.test(value)) throw new Error("Ekubo returned an invalid token address.");
  return `0x${BigInt(value).toString(16)}`;
}

function validateRouteNode(node: RouteNode, currentToken: string) {
  const key = node.pool_key;
  if (!key || !key.token0 || !key.token1 || !key.fee || key.tick_spacing === undefined || !key.extension) {
    throw new Error("Ekubo returned an unsupported route node. No transaction was sent.");
  }
  const token0 = normalizeAddress(key.token0);
  const token1 = normalizeAddress(key.token1);
  if (BigInt(token0) >= BigInt(token1)) throw new Error("Invalid Ekubo pool token ordering.");
  const nextToken = currentToken.toLowerCase() === token0.toLowerCase()
    ? token1
    : currentToken.toLowerCase() === token1.toLowerCase()
      ? token0
      : "";
  if (!nextToken) throw new Error("The quoted route does not connect to the selected input token.");
  const fee = BigInt(key.fee);
  const tickSpacing = BigInt(key.tick_spacing);
  const skipAhead = BigInt(node.skip_ahead);
  const sqrtLimit = BigInt(node.sqrt_ratio_limit);
  if (fee < 0n || fee > MAX_U128 || tickSpacing <= 0n || tickSpacing > MAX_U128 ||
      skipAhead < 0n || skipAhead > MAX_U128 || sqrtLimit < 0n || sqrtLimit >= 1n << 256n) {
    throw new Error("Ekubo returned invalid pool parameters.");
  }
  return { token0, token1, fee, tickSpacing, extension: normalizeAddress(key.extension),
    sqrtLimit, skipAhead, nextToken };
}

function buildRouterSwaps(quote: EkuboQuote, tokenIn: Token, tokenOut: Token, inputAmount: bigint): string[] {
  if (!Array.isArray(quote.splits) || quote.splits.length === 0) {
    throw new Error("Ekubo did not return an executable route.");
  }
  let specifiedTotal = 0n;
  let calculatedTotal = 0n;
  const swaps: string[] = [quote.splits.length.toString()];

  for (const split of quote.splits) {
    const specified = BigInt(split.amount_specified);
    const calculated = BigInt(split.amount_calculated);
    if (specified <= 0n || specified > MAX_U128 || calculated <= 0n) {
      throw new Error("Ekubo returned an invalid split amount.");
    }
    if (!Array.isArray(split.route) || split.route.length === 0) {
      throw new Error("Ekubo returned an empty route.");
    }
    specifiedTotal += specified;
    calculatedTotal += calculated;

    swaps.push(split.route.length.toString());
    let currentToken = normalizeAddress(tokenIn.address);
    for (const rawNode of split.route) {
      const node = validateRouteNode(rawNode, currentToken);
      const [sqrtLow, sqrtHigh] = splitU256(node.sqrtLimit);
      swaps.push(
        node.token0, node.token1, node.fee.toString(), node.tickSpacing.toString(),
        node.extension, sqrtLow, sqrtHigh, node.skipAhead.toString(),
      );
      currentToken = node.nextToken;
    }
    if (currentToken.toLowerCase() !== normalizeAddress(tokenOut.address).toLowerCase()) {
      throw new Error("The quoted route does not end at the selected output token.");
    }
    swaps.push(tokenIn.address, specified.toString(), "0");
  }

  if (specifiedTotal !== inputAmount) {
    throw new Error("The quoted route amount does not match your input. Refresh the quote.");
  }
  if (calculatedTotal !== BigInt(quote.total_calculated)) {
    throw new Error("Ekubo's split totals do not match its quoted output.");
  }
  return swaps;
}

function parseSlippage(value: string): bigint {
  if (!/^\d{1,2}(\.\d{1,2})?$/.test(value)) {
    throw new Error("Slippage must be between 0.01% and 49%.");
  }
  const [whole, fraction = ""] = value.split(".");
  const bps = BigInt(whole) * 100n + BigInt((fraction + "00").slice(0, 2));
  if (bps < 1n || bps > 4900n) throw new Error("Slippage must be between 0.01% and 49%.");
  return bps;
}

export default function EkuboSwap({
  initialTokenAddress,
  initialTokenSymbol = "TOKEN",
  initialTokenName = "Selected token",
  initialTokenDecimals = 18,
  initialQuoteSymbol = "STRK",
  inline = false,
}: EkuboSwapProps) {
  const initialQuoteAddress = initialQuoteSymbol === "USDC" ? USDC : STRK;
  const [inlineSide, setInlineSide] = useState<"buy" | "sell">("buy");
  type FactoryLaunch = {
    token: string;
    name: string;
    symbol: string;
    decimals: number;
    blockNumber: number;
    logoUrl?: string | null;
    logo_url?: string | null;
  };

  const [factoryLaunches, setFactoryLaunches] = useState<FactoryLaunch[]>([]);
  const { wallet, account } = useWallet();
  const [tokens, setTokens] = useState<Token[]>([]);
  const [tokenInAddress, setTokenInAddress] = useState<string>(
    inline && initialTokenAddress ? initialQuoteAddress : STRK
  );
  const [tokenOutAddress, setTokenOutAddress] = useState<string>(
    inline && initialTokenAddress ? normalizeAddress(initialTokenAddress) : OFFICIAL_KUBO
  );
  const [amount, setAmount] = useState("1");
  const [quote, setQuote] = useState<EkuboQuote | null>(null);
  const [quoteLoading, setQuoteLoading] = useState(false);
  const [quoteRefreshTick, setQuoteRefreshTick] = useState(0);
  const [quoteError, setQuoteError] = useState("");
  const [slippageMode, setSlippageMode] = useState<"0.5" | "1" | "5" | "custom">("1");
  const [customSlippage, setCustomSlippage] = useState("1");
  const [balances, setBalances] = useState<Record<string, bigint>>({});
  const [balanceRefreshTick, setBalanceRefreshTick] = useState(0);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [txHash, setTxHash] = useState("");
  const [selectorOpen, setSelectorOpen] = useState<"in" | "out" | null>(null);
  const [tokenSearch, setTokenSearch] = useState("");
  const [resolvingToken, setResolvingToken] = useState(false);

  useEffect(() => {
    let active = true;
    const loadFactoryLaunches = async () => {
      try {
        const response = await fetch("/api/launches", { cache: "no-store" });
        const data = await response.json();
        if (!response.ok || !data.success || !Array.isArray(data.launches)) return;
        const launches: FactoryLaunch[] = data.launches
          .filter((launch: Partial<FactoryLaunch>) =>
            typeof launch.token === "string" &&
            typeof launch.name === "string" &&
            typeof launch.symbol === "string"
          )
          .map((launch: Partial<FactoryLaunch>) => ({
            token: normalizeAddress(launch.token as string),
            name: launch.name as string,
            symbol: launch.symbol as string,
            decimals: 18,
            blockNumber: Number.isSafeInteger(launch.blockNumber) ? launch.blockNumber as number : 0,
            logoUrl: typeof (launch.logo_url || launch.logoUrl) === "string" ? (launch.logo_url || launch.logoUrl) as string : null,
          }));
        if (active) setFactoryLaunches(launches);
      } catch {
        // Factory launches are supplemental token metadata; the Ekubo token
        // registry remains usable if the factory event feed is temporarily down.
      }
    };
    void loadFactoryLaunches();
    const refresh = window.setInterval(() => void loadFactoryLaunches(), 60_000);
    return () => {
      active = false;
      window.clearInterval(refresh);
    };
  }, []);

  const tokenIn = useMemo(() => tokens.find(t => t.address.toLowerCase() === tokenInAddress.toLowerCase()) ??
    (() => {
      const launched = factoryLaunches.find(t => t.token.toLowerCase() === tokenInAddress.toLowerCase());
      if (launched) return { address: normalizeAddress(launched.token), name: launched.name, symbol: launched.symbol, decimals: launched.decimals, logo_url: launched.logoUrl ?? null };
      return tokenInAddress === STRK ? { address: STRK, name: "Starknet Token", symbol: "STRK", decimals: 18, logo_url: "/tokens/strk.png" } :
        tokenInAddress === USDC ? { address: USDC, name: "USD Coin", symbol: "USDC", decimals: 6, logo_url: "/tokens/usdc.png" } :
        tokenInAddress === ETH ? { address: ETH, name: "Ether", symbol: "ETH", decimals: 18 } : null;
    })(), [tokens, tokenInAddress, factoryLaunches]);
  const tokenOut = useMemo(() => tokens.find(t => t.address.toLowerCase() === tokenOutAddress.toLowerCase()) ??
    (() => {
      const launched = factoryLaunches.find(t => t.token.toLowerCase() === tokenOutAddress.toLowerCase());
      if (launched) return { address: normalizeAddress(launched.token), name: launched.name, symbol: launched.symbol, decimals: launched.decimals, logo_url: launched.logoUrl ?? null };
      return tokenOutAddress === STRK ? { address: STRK, name: "Starknet Token", symbol: "STRK", decimals: 18, logo_url: "/tokens/strk.png" } :
        tokenOutAddress === USDC ? { address: USDC, name: "USD Coin", symbol: "USDC", decimals: 6, logo_url: "/tokens/usdc.png" } :
        tokenOutAddress === OFFICIAL_KUBO ? { address: OFFICIAL_KUBO, name: "KUBOFUN", symbol: "KUBO", decimals: 18, logo_url: OFFICIAL_KUBO_LOGO } :
        tokenOutAddress === ETH ? { address: ETH, name: "Ether", symbol: "ETH", decimals: 18 } : null;
    })(), [tokens, tokenOutAddress, factoryLaunches]);

  // Factory event data adds KuboFun tokens to the selector; a fresh Ekubo quote is still required to trade them.
  const tokenInLaunch = factoryLaunches.find(
    launch => launch.token.toLowerCase() === tokenInAddress.toLowerCase()
  ) ?? null;
  const tokenOutLaunch = factoryLaunches.find(
    launch => launch.token.toLowerCase() === tokenOutAddress.toLowerCase()
  ) ?? null;
  const tokenInName = tokenInLaunch?.name || tokenIn?.name || "Token";
  const tokenInSymbol = tokenInLaunch?.symbol || tokenIn?.symbol || "TOKEN";
  const tokenInLogo = tokenInLaunch?.logoUrl || tokenIn?.logo_url || null;
  const tokenOutName = tokenOutLaunch?.name || tokenOut?.name || "Token";
  const tokenOutSymbol = tokenOutLaunch?.symbol || tokenOut?.symbol || "TOKEN";
  const tokenOutLogo = tokenOutLaunch?.logoUrl || tokenOut?.logo_url || null;


  const inputAmount = useMemo(() => {
    try { return tokenIn && amount ? parseAmount(amount, tokenIn.decimals) : 0n; }
    catch { return 0n; }
  }, [amount, tokenIn]);

  // KuboFun launch fees are embedded in the pool fee; no second app surcharge.
  const routerInputAmount = inputAmount;

  const activeSlippage = slippageMode === "custom" ? customSlippage : slippageMode;
  const slippageBps = useMemo(() => {
    try { return parseSlippage(activeSlippage); } catch { return null; }
  }, [activeSlippage]);

  const outputAmount = quote ? BigInt(quote.total_calculated) : 0n;
  const minimumOutput = slippageBps !== null ? outputAmount * (10000n - slippageBps) / 10000n : 0n;
  const formattedOutput = tokenOut && outputAmount > 0n ? formatAmount(outputAmount, tokenOut.decimals) : "—";
  const formattedMinimum = tokenOut && minimumOutput > 0n ? formatAmount(minimumOutput, tokenOut.decimals) : "—";

  useEffect(() => {
    let active = true;
    fetch("/api/ekubo/tokens", { cache: "no-store" })
      .then(r => r.json())
      .then(data => {
        if (!active || !data.success || !Array.isArray(data.tokens)) return;
        const next = data.tokens.filter((t: Token) => t.address && Number.isInteger(t.decimals))
          .map((t: Token) => ({ ...t, address: normalizeAddress(t.address) }))
          .sort((a: Token, b: Token) => (b.usd_price ?? 0) - (a.usd_price ?? 0));
        if (inline && initialTokenAddress) {
          const normalized = normalizeAddress(initialTokenAddress);
          if (!next.some((t: Token) => t.address.toLowerCase() === normalized.toLowerCase())) {
            next.unshift({
              address: normalized,
              name: initialTokenName,
              symbol: initialTokenSymbol,
              decimals: initialTokenDecimals,
            });
          }
          setTokenInAddress(initialQuoteAddress);
          setTokenOutAddress(normalized);
        } else {
          const params = new URLSearchParams(window.location.search);
          const presetIn = params.get("tokenIn");
          const presetOut = params.get("tokenOut");
          const quoteAsset = params.get("quoteAsset") === "USDC" ? USDC : STRK;
          const presetAddress = presetIn || presetOut;
          if (presetAddress && /^0x[0-9a-fA-F]{1,64}$/.test(presetAddress)) {
            const normalized = normalizeAddress(presetAddress);
            if (!next.some((t: Token) => t.address.toLowerCase() === normalized.toLowerCase())) {
              const decimalsValue = Number(params.get("tokenDecimals") ?? "18");
              const decimals = Number.isInteger(decimalsValue) && decimalsValue >= 0 && decimalsValue <= 255 ? decimalsValue : 18;
              next.unshift({
                address: normalized,
                name: params.get("tokenName") || "Selected token",
                symbol: params.get("tokenSymbol") || "TOKEN",
                decimals,
              });
            }
            if (presetIn) {
              setTokenInAddress(normalized);
              setTokenOutAddress(quoteAsset);
            } else if (presetOut) {
              setTokenInAddress(quoteAsset);
              setTokenOutAddress(normalized);
            }
          }
        }
        setTokens(next);
      })
      .catch(() => { if (active) setQuoteError("Could not load Ekubo's Starknet token list."); });
    return () => { active = false; };
  }, []);

  useEffect(() => {
    const refreshTimer = window.setInterval(() => setQuoteRefreshTick(value => value + 1), 15000);
    return () => window.clearInterval(refreshTimer);
  }, []);

  useEffect(() => {
    if (!tokenIn || !tokenOut || inputAmount <= 0n || tokenIn.address.toLowerCase() === tokenOut.address.toLowerCase()) {
      setQuote(null);
      setQuoteError("");
      return;
    }
    const controller = new AbortController();
    const timer = window.setTimeout(async () => {
      setQuoteLoading(true);
      setQuoteError("");
      try {
        const response = await fetch(
          `/api/ekubo/quote?tokenIn=${encodeURIComponent(tokenIn.address)}&tokenOut=${encodeURIComponent(tokenOut.address)}&amount=${inputAmount}`,
          { cache: "no-store", signal: controller.signal },
        );
        const data = await response.json();
        if (!response.ok || !data.success) throw new Error(data.error || "Could not get a quote.");
        setQuote(data.quote as EkuboQuote);
      } catch (error) {
        if (!controller.signal.aborted) {
          setQuote(null);
          setQuoteError(error instanceof Error ? error.message : "Quote failed.");
        }
      } finally {
        if (!controller.signal.aborted) setQuoteLoading(false);
      }
    }, 500);
    return () => { window.clearTimeout(timer); controller.abort(); };
  }, [tokenIn, tokenOut, inputAmount, quoteRefreshTick]);

  useEffect(() => {
    if (!txHash) return;
    let active = true;
    const provider = new RpcProvider({ nodeUrl: RPC_URL });
    provider.waitForTransaction(txHash, { retryInterval: 3000 })
      .then(receipt => {
        if (!active) return;
        const executionStatus = "execution_status" in receipt ? receipt.execution_status : undefined;
        if (executionStatus === "REVERTED") {
          setMessage("The swap transaction was included but reverted. Open Voyager for the revert details.");
        } else {
          setMessage("Swap confirmed on Starknet.");
        }
      })
      .catch(() => {
        if (active) setMessage("Swap submitted. Confirmation lookup is temporarily unavailable; use the Voyager link to check its status.");
      });
    return () => { active = false; };
  }, [txHash]);

  useEffect(() => {
    if (!account?.address || !tokenIn) { setBalances({}); return; }
    let active = true;
    const provider = new RpcProvider({ nodeUrl: RPC_URL });
    const addresses = Array.from(new Set([tokenIn.address, tokenOut?.address ?? "", STRK].filter(Boolean)));
    Promise.all(addresses.map(async address => {
      const data = await provider.callContract({
        contractAddress: address,
        entrypoint: "balance_of",
        calldata: [account.address],
      });
      return [address.toLowerCase(), readU256(data)] as const;
    })).then(rows => {
      if (active) setBalances(Object.fromEntries(rows));
    }).catch(() => { if (active) setBalances({}); });
    return () => { active = false; };
  }, [account?.address, tokenIn, tokenOut, balanceRefreshTick]);

  useEffect(() => {
    const timer = window.setInterval(() => setBalanceRefreshTick(value => value + 1), 15000);
    return () => window.clearInterval(timer);
  }, []);

  function setInputPercentage(percentage: 25 | 50 | 75 | 100) {
    if (!tokenIn || !account?.address) {
      setMessage("Connect your wallet and wait for your token balance to load.");
      return;
    }
    const balance = balances[tokenIn.address.toLowerCase()];
    if (balance === undefined) {
      setMessage("Your token balance is still loading. Try again in a moment.");
      return;
    }
    // Preserve the 0.01 STRK network-fee reserve when STRK is the input token.
    const spendable = tokenIn.address.toLowerCase() === STRK.toLowerCase()
      ? (balance > GAS_RESERVE ? balance - GAS_RESERVE : 0n)
      : balance;
    const selected = spendable * BigInt(percentage) / 100n;
    setAmount(formatAmount(selected, tokenIn.decimals, tokenIn.decimals));
    setQuote(null);
    setMessage("");
  }

  function flipTokens() {
    setTokenInAddress(tokenOutAddress);
    setTokenOutAddress(tokenInAddress);
    setAmount("");
    setQuote(null);
    setTxHash("");
    setMessage("");
  }

  async function executeSwap() {
    setMessage("");
    setTxHash("");
    if (!wallet || !account?.address) { setMessage("Connect your Starknet wallet first."); return; }
    try {
      assertMainnetAccount(account);
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "Switch your wallet to Starknet Mainnet before swapping.");
      return;
    }
    if (!tokenIn || !tokenOut || !quote || inputAmount <= 0n || outputAmount <= 0n) {
      setMessage("Enter an amount and wait for a valid Ekubo quote."); return;
    }
    if (slippageBps === null) { setMessage("Enter a valid slippage tolerance."); return; }
    if (!quote.quote_timestamp || Math.floor(Date.now() / 1000) - quote.quote_timestamp > 30) {
      setMessage("This quote is stale or missing its timestamp. Wait for a fresh quote before swapping."); return;
    }
    if (minimumOutput <= 0n) {
      setMessage("The minimum received amount is below one base unit. Increase the trade size or adjust slippage."); return;
    }
    if (inputAmount > (balances[tokenIn.address.toLowerCase()] ?? 0n)) {
      setMessage(`Insufficient ${tokenIn.symbol} balance.`); return;
    }
    const requiredStrk = GAS_RESERVE + (tokenIn.address.toLowerCase() === STRK.toLowerCase() ? inputAmount : 0n);
    if ((balances[STRK.toLowerCase()] ?? 0n) < requiredStrk) {
      setMessage(tokenIn.address.toLowerCase() === STRK.toLowerCase()
        ? "Your STRK balance must cover the swap amount plus 0.01 STRK reserved for gas."
        : "Keep at least 0.01 STRK in your wallet for network fees.");
      return;
    }
    if (inputAmount > MAX_U128) { setMessage("This trade is larger than the router's supported input size."); return; }

    setBusy(true);
    try {
      const provider = new RpcProvider({ nodeUrl: RPC_URL });
      const [inputDust, outputDust] = await Promise.all([
        provider.callContract({ contractAddress: tokenIn.address, entrypoint: "balance_of", calldata: [ROUTER] }),
        provider.callContract({ contractAddress: tokenOut.address, entrypoint: "balance_of", calldata: [ROUTER] }),
      ]);
      if (readU256(inputDust) !== 0n || readU256(outputDust) !== 0n) {
        throw new Error("The Ekubo router has a pre-existing token balance. Swap paused to protect against sweeping unrelated router funds.");
      }

      if (routerInputAmount <= 0n) {
        throw new Error("Enter a valid swap amount.");
      }
      const routerSwapData = buildRouterSwaps(quote, tokenIn, tokenOut, routerInputAmount);
      const [inputLow, inputHigh] = splitU256(routerInputAmount);
      const [minimumLow, minimumHigh] = splitU256(minimumOutput);
      const deadline = BigInt(quote.quote_timestamp + 30);
      const calls: Call[] = [
        {
          contract_address: ROUTER,
          entry_point: "expires",
          calldata: [deadline.toString()],
        },
        {
          contract_address: tokenIn.address,
          entry_point: "transfer",
          calldata: [ROUTER, inputLow, inputHigh],
        },
        {
          contract_address: ROUTER,
          entry_point: "multi_multihop_swap",
          calldata: routerSwapData,
        },
        {
          contract_address: ROUTER,
          entry_point: "clear_minimum_to_recipient",
          calldata: [tokenOut.address, minimumLow, minimumHigh, account.address],
        },
        {
          contract_address: ROUTER,
          entry_point: "clear_minimum_to_recipient",
          calldata: [tokenIn.address, "0", "0", account.address],
        },
      ];
      const hash = await submitWalletTransaction(wallet, calls);
      setTxHash(hash);
      setBalanceRefreshTick(value => value + 1);
      setMessage("Swap submitted. Waiting for Starknet confirmation.");
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "Swap could not be submitted.");
    } finally {
      setBusy(false);
    }
  }

  const selectClass = "w-full appearance-none rounded-lg border border-white/15 bg-[#182333] px-3 py-3 text-sm font-semibold text-[#F3F0E8] outline-none focus:border-[#D6B66C]";
  const pinnedTokens: Token[] = [
    { address: STRK, name: "Starknet Token", symbol: "STRK", decimals: 18, logo_url: "/tokens/strk.png" },
    { address: USDC, name: "USD Coin", symbol: "USDC", decimals: 6, logo_url: "/tokens/usdc.png" },
    { address: OFFICIAL_KUBO, name: "KUBOFUN", symbol: "KUBO", decimals: 18, logo_url: OFFICIAL_KUBO_LOGO },
    { address: ETH, name: "Ether", symbol: "ETH", decimals: 18 },
  ];
  // Enrich existing Ekubo tokens with verified factory metadata.
  // Do not add factory-only tokens to the executable Ekubo token list.
  const factoryTokens: Token[] = factoryLaunches.map(launch => ({
    address: normalizeAddress(launch.token),
    name: launch.name,
    symbol: launch.symbol,
    decimals: launch.decimals,
    logo_url: launch.logoUrl || null,
  }));
  const availableTokens = [...tokens, ...factoryTokens];
  const uniqueTokens = availableTokens.filter((token, index, all) =>
    all.findIndex(candidate =>
      candidate.address.toLowerCase() === token.address.toLowerCase()
    ) === index
  );
  const displayTokens = [
    ...pinnedTokens.filter(pinned =>
      !uniqueTokens.some(token => token.address.toLowerCase() === pinned.address.toLowerCase())
    ),
    ...uniqueTokens,
  ].map(token => {
    const launch = factoryLaunches.find(
      item => item.token.toLowerCase() === token.address.toLowerCase()
    );

    return launch ? {
      ...token,
      name: launch.name || token.name,
      symbol: launch.symbol || token.symbol,
      logo_url: launch.logoUrl || token.logo_url || null,
    } : token;
  });


  async function resolveTokenAddress(side: "in" | "out", addressInput?: string) {
    const raw = (addressInput ?? tokenSearch).trim();
    if (!/^0x[0-9a-fA-F]{1,64}$/.test(raw)) {
      setMessage("Paste a valid Starknet token contract address.");
      return;
    }

    try {
      setResolvingToken(true);
      setMessage("");
      const response = await fetch(
        `/api/ekubo/token?address=${encodeURIComponent(raw)}`,
        { cache: "no-store" }
      );
      const data = await response.json();

      if (!response.ok || !data.success || !data.token) {
        throw new Error(data.error || "Could not read token metadata from Starknet.");
      }

      const resolved: Token = {
        address: normalizeAddress(data.token.address),
        name: data.token.name,
        symbol: data.token.symbol,
        decimals: data.token.decimals,
      };

      setTokens(current => [
        resolved,
        ...current.filter(token =>
          token.address.toLowerCase() !== resolved.address.toLowerCase()
        ),
      ]);

      if (side === "in") setTokenInAddress(resolved.address);
      else setTokenOutAddress(resolved.address);

      setQuote(null);
      setSelectorOpen(null);
      setTokenSearch("");
      setMessage(`Loaded ${resolved.name} (${resolved.symbol}). A live Ekubo route is still required to trade it.`);
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "Token address could not be resolved.");
    } finally {
      setResolvingToken(false);
    }
  }

  function renderTokenSelector(side: "in" | "out") {
    const selectedAddress = side === "in" ? tokenInAddress : tokenOutAddress;
    const selectedToken = displayTokens.find(token =>
      token.address.toLowerCase() === selectedAddress.toLowerCase()
    );
    const query = tokenSearch.trim().toLowerCase();
    const filtered = displayTokens.filter(token =>
      !query ||
      token.name.toLowerCase().includes(query) ||
      token.symbol.toLowerCase().includes(query) ||
      token.address.toLowerCase().includes(query)
    ).sort((a, b) =>
      Number(b.address.toLowerCase() === OFFICIAL_KUBO) - Number(a.address.toLowerCase() === OFFICIAL_KUBO)
    ).slice(0, 80);

    const rawAddress = tokenSearch.trim();
    const isAddress = /^0x[0-9a-fA-F]{1,64}$/.test(rawAddress);
    const addressAlreadyListed = isAddress && displayTokens.some(token =>
      token.address.toLowerCase() === normalizeAddress(rawAddress).toLowerCase()
    );

    return (
      <div className="relative w-full min-w-[170px] sm:w-[220px]">
        <button
          type="button"
          onClick={() => {
            setSelectorOpen(selectorOpen === side ? null : side);
            setTokenSearch("");
          }}
          className={`${selectClass} flex items-center justify-between gap-2 text-left`}
          aria-label={side === "in" ? "Choose token to sell" : "Choose token to buy"}
          aria-expanded={selectorOpen === side}
        >
          <span className="flex min-w-0 items-center gap-2">
            {selectedToken && (
              <TokenLogo
                src={selectedToken.logo_url}
                symbol={selectedToken.symbol}
                className="h-7 w-7 border border-white/10"
              />
            )}
            <span className="truncate">
              {selectedToken ? `${selectedToken.name} (${selectedToken.symbol})` : selectedAddress}
            </span>
          </span>
          <span className="shrink-0 text-[#D6B66C]">⌄</span>
        </button>

        {selectorOpen === side && (
          <div className="absolute left-0 top-full z-50 mt-2 w-[min(88vw,360px)] rounded-xl border border-white/15 bg-[#101A2A] p-3 shadow-2xl">
            <input
              autoFocus
              value={tokenSearch}
              onChange={event => setTokenSearch(event.target.value)}
              onPaste={event => {
                const pasted = event.clipboardData.getData("text").trim();
                if (!/^0x[0-9a-fA-F]{1,64}$/.test(pasted)) return;

                event.preventDefault();
                setTokenSearch(pasted);

                const normalized = normalizeAddress(pasted);
                const existing = displayTokens.find(token =>
                  token.address.toLowerCase() === normalized.toLowerCase()
                );

                if (existing) {
                  if (side === "in") setTokenInAddress(existing.address);
                  else setTokenOutAddress(existing.address);
                  setQuote(null);
                  setSelectorOpen(null);
                  setTokenSearch("");
                  setMessage("");
                } else {
                  void resolveTokenAddress(side, pasted);
                }
              }}
              onKeyDown={event => {
                if (event.key === "Enter" && isAddress && !addressAlreadyListed) {
                  event.preventDefault();
                  void resolveTokenAddress(side);
                }
                if (event.key === "Escape") setSelectorOpen(null);
              }}
              placeholder="Search name, symbol or paste address"
              className="w-full rounded-lg border border-white/15 bg-[#202E40] px-3 py-3 text-sm text-white outline-none focus:border-[#D6B66C]"
            />

            {resolvingToken && (
              <p className="mt-2 rounded-lg bg-[#26364B] px-3 py-3 text-sm text-[#D6B66C]">
                Reading token contract metadata…
              </p>
            )}

            <div className="mt-2 max-h-64 overflow-y-auto">
              {filtered.map(token => (
                <button
                  type="button"
                  key={token.address}
                  onClick={() => {
                    if (side === "in") setTokenInAddress(token.address);
                    else setTokenOutAddress(token.address);
                    setQuote(null);
                    setSelectorOpen(null);
                    setTokenSearch("");
                    setMessage("");
                  }}
                  className="flex w-full items-center justify-between gap-3 rounded-lg px-3 py-3 text-left text-sm hover:bg-[#26364B]"
                >
                  <span className="flex min-w-0 items-center gap-3">
                    <TokenLogo
                      src={token.logo_url}
                      symbol={token.symbol}
                      className="h-9 w-9 border border-white/10"
                    />
                    <span className="min-w-0">
                    <span className="block truncate font-semibold text-[#F3F0E8]">
                      {token.name} <span className="text-[#D6B66C]">{token.symbol}</span>
                    </span>
                    <span className="block truncate font-mono text-[10px] text-slate-400">
                      {token.address}
                    </span>
                    </span>
                  </span>
                  {selectedAddress.toLowerCase() === token.address.toLowerCase() && (
                    <span className="text-[#D6B66C]">✓</span>
                  )}
                </button>
              ))}
              {filtered.length === 0 && !isAddress && (
                <p className="px-3 py-4 text-xs text-slate-400">
                  No matching indexed token. Paste a contract address to resolve it.
                </p>
              )}
            </div>
          </div>
        )}
      </div>
    );
  }

  return (
    <>
      {!inline && <section className="kubofun-trade-surface border-b border-white/10 bg-[#101A2A] px-4 py-7 text-white sm:px-8">
        <div className="mx-auto max-w-[1120px]">
          <p className="text-[11px] font-semibold uppercase tracking-[0.22em] text-[#D6B66C]">
            Starknet trading
          </p>
          <div className="mt-2 flex flex-wrap items-end justify-between gap-4">
            <div>
              <div className="flex items-center gap-3">
                <Image src="/kubofun-logo-transparent.png" alt="KuboFun" width={44} height={44} className="h-11 w-11 shrink-0 object-contain" />
                <h1 className="text-3xl font-semibold tracking-tight">Swap</h1>
              </div>
              <p className="mt-2 text-sm text-slate-400">
                Trade tokens through Ekubo pools with live split routing and on-chain execution checks.
              </p>
            </div>

          </div>
        </div>
      </section>}

          <main className={`kubofun-trade-surface bg-[#101A2A] text-[#F3F0E8] ${inline ? "px-0 py-0" : "min-h-screen px-4 py-8 sm:px-8"}`}>
      <div className="mx-auto max-w-[1120px]">
        {!inline && <div className="mb-8 flex flex-wrap items-end justify-between gap-4">
          <div>
            <p className="text-[11px] font-semibold uppercase tracking-[0.22em] text-[#D6B66C]">Starknet · Ekubo liquidity</p>
            <h1 className="mt-2 text-3xl font-semibold tracking-tight">Swap</h1>
            <p className="mt-2 max-w-xl text-sm text-slate-300">Trade tokens through Ekubo pools with live split routing and an on-chain minimum received check.</p>
          </div>
          <a href="/discover" className="text-sm font-medium text-slate-300 underline underline-offset-4 hover:text-[#D6B66C]">Back to Discover</a>
        </div>}

        <div className={`grid gap-6 ${inline ? "grid-cols-1" : "lg:grid-cols-[minmax(0,1fr)_340px]"}`}>
          <section className={`rounded-2xl border border-white/10 bg-[#202E40] p-5 shadow-sm ${inline ? "" : "sm:p-7"}`}>
            <div className="mb-5 flex items-center justify-between">
              <h2 className="text-sm font-semibold">{inline ? `${inlineSide === "buy" ? "Buy" : "Sell"} ${initialTokenSymbol}` : "Market swap"}</h2>
              {!inline && <span className="rounded-full border border-white/15 px-3 py-1 text-[10px] font-medium uppercase tracking-wider text-slate-300">Ekubo router V3.0.13</span>}
            </div>

            {inline && <div className="mb-4 grid grid-cols-2 gap-2 rounded-xl border border-white/10 bg-[#182333] p-1">
              <button type="button" onClick={() => { setInlineSide("buy"); setTokenInAddress(initialQuoteAddress); setTokenOutAddress(normalizeAddress(initialTokenAddress!)); setAmount("1"); setQuote(null); setMessage(""); setTxHash(""); }} className={`rounded-lg px-3 py-3 text-sm font-semibold ${inlineSide === "buy" ? "kubo-primary-cta" : "text-slate-300"}`}>Buy {initialTokenSymbol}</button>
              <button type="button" onClick={() => { setInlineSide("sell"); setTokenInAddress(normalizeAddress(initialTokenAddress!)); setTokenOutAddress(initialQuoteAddress); setAmount("1"); setQuote(null); setMessage(""); setTxHash(""); }} className={`rounded-lg px-3 py-3 text-sm font-semibold ${inlineSide === "sell" ? "kubo-primary-cta" : "text-slate-300"}`}>Sell {initialTokenSymbol}</button>
            </div>}
            <div className="rounded-xl border border-white/10 bg-[#182333] p-4">
              <div className="mb-3 flex items-center justify-between">
                <label className="text-xs text-slate-300">You pay</label>
                <span className="text-[11px] text-slate-400">
                  Balance: {tokenIn ? balances[tokenIn.address.toLowerCase()] !== undefined
                    ? `${formatAmount(balances[tokenIn.address.toLowerCase()], tokenIn.decimals)} ${tokenIn.symbol}` : "—" : "—"}
                </span>
              </div>
              <div className="flex flex-wrap items-center gap-3">
                <input value={amount} onChange={e => setAmount(e.target.value)} inputMode="decimal" placeholder="0.0"
                  className="min-w-0 flex-1 bg-transparent text-3xl font-medium outline-none placeholder:text-gray-300" />
                {!inline ? renderTokenSelector("in") : (
                  <span className="rounded-lg border border-white/10 px-3 py-2 text-sm font-semibold">{tokenInSymbol}</span>
                )}
              </div>
              <div className="mt-3 flex items-center gap-2 rounded-lg border border-white/10 bg-[#182333] px-3 py-2">
                <TokenLogo
                  src={tokenInLogo}
                  symbol={tokenInSymbol}
                  className="h-8 w-8 border border-white/10"
                />
                <span className="min-w-0">
                  <span className="block truncate text-xs font-semibold text-[#F3F0E8]">{tokenInName}</span>
                  <span className="block text-[10px] text-[#D6B66C]">{tokenInSymbol}</span>
                </span>
              </div>
              <div className="mt-4 flex items-center justify-between gap-2">
                <span className="text-[10px] font-medium uppercase tracking-wider text-slate-400">Use balance</span>
                <div className="grid grid-cols-4 gap-2">
                  {([25, 50, 75, 100] as const).map(percentage => (
                    <button
                      key={percentage}
                      type="button"
                      onClick={() => setInputPercentage(percentage)}
                      disabled={!account?.address || balances[tokenIn?.address.toLowerCase() ?? ""] === undefined ||
                        (tokenIn?.address.toLowerCase() === STRK.toLowerCase() &&
                          (balances[STRK.toLowerCase()] ?? 0n) <= GAS_RESERVE)}
                      className="min-w-[52px] rounded-lg border border-white/15 bg-[#26364B] px-2 py-2 text-xs font-semibold text-slate-200 transition hover:border-[#D6B66C] hover:text-[#D6B66C] disabled:cursor-not-allowed disabled:opacity-40"
                    >
                      {percentage}%
                    </button>
                  ))}
                </div>
              </div>
            </div>

            {!inline && <div className="relative z-10 -my-2 flex justify-center">
              <button onClick={flipTokens} aria-label="Switch tokens" className="flex h-10 w-10 items-center justify-center rounded-xl border border-white/15 bg-[#202E40] text-lg text-[#D6B66C] shadow-sm transition hover:border-[#D6B66C]">↓↑</button>
            </div>}

            <div className="rounded-xl border border-white/10 bg-[#182333] p-4">
              <div className="mb-3 flex items-center justify-between">
                <label className="text-xs text-slate-300">You receive</label>
                <span className="text-[11px] text-slate-400">
                  Balance: {tokenOut ? balances[tokenOut.address.toLowerCase()] !== undefined
                    ? `${formatAmount(balances[tokenOut.address.toLowerCase()], tokenOut.decimals)} ${tokenOut.symbol}` : "—" : "—"}
                </span>
              </div>
              <div className="flex flex-wrap items-center gap-3">
                <div className="min-w-0 flex-1 truncate text-3xl font-medium text-[#F3F0E8]">{quoteLoading ? "…" : formattedOutput}</div>
                {!inline ? renderTokenSelector("out") : (
                  <span className="rounded-lg border border-white/10 px-3 py-2 text-sm font-semibold">{tokenOutSymbol}</span>
                )}
              </div>
              <div className="mt-3 flex items-center gap-2 rounded-lg border border-white/10 bg-[#182333] px-3 py-2">
                <TokenLogo
                  src={tokenOutLogo}
                  symbol={tokenOutSymbol}
                  className="h-8 w-8 border border-white/10"
                />
                <span className="min-w-0">
                  <span className="block truncate text-xs font-semibold text-[#F3F0E8]">{tokenOutName}</span>
                  <span className="block text-[10px] text-[#D6B66C]">{tokenOutSymbol}</span>
                </span>
              </div>
            </div>

            <div className="mt-6 rounded-xl border border-white/10 bg-[#202E40] p-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <span className="text-xs font-semibold">Slippage tolerance</span>
                <span className="text-[10px] text-slate-400">Maximum 49%</span>
              </div>
              <div className="mt-3 grid grid-cols-4 gap-2">
                {(["0.5", "1", "5", "custom"] as const).map(value => (
                  <button key={value} onClick={() => setSlippageMode(value)}
                    className={`rounded-lg border py-2.5 text-xs font-semibold ${slippageMode === value ? "border-[#D6B66C] bg-[#D6B66C] text-[#101A2A]" : "border-white/15 bg-[#182333] text-slate-200 hover:border-[#D6B66C]"}`}>
                    {value === "custom" ? "Custom" : `${value}%`}
                  </button>
                ))}
              </div>
              {slippageMode === "custom" && <input value={customSlippage} onChange={e => setCustomSlippage(e.target.value)}
                inputMode="decimal" aria-label="Custom slippage percentage" placeholder="0.01–49%"
                className="mt-3 w-full rounded-lg border border-white/15 bg-[#182333] px-3 py-2 text-sm text-white outline-none focus:border-[#D6B66C]" />}
            </div>

            {quoteError && <p className="mt-4 rounded-lg border border-red-200 bg-red-50 p-3 text-xs text-red-700">{quoteError}</p>}
            {message && <p className="mt-4 break-all rounded-lg border border-white/10 bg-[#182333] p-3 text-xs text-slate-200">{message}</p>}
            {txHash && <a href={`https://voyager.online/tx/${txHash}`} target="_blank" rel="noreferrer" className="mt-3 block break-all text-xs font-medium text-blue-700 underline">View transaction on Voyager</a>}

            {!wallet ? <div className="mt-5"><WalletConnect /></div> : (
              <button onClick={executeSwap} disabled={busy || quoteLoading || !quote || !amount || !slippageBps}
                className="kubo-primary-cta mt-5 w-full rounded-xl px-4 py-4 text-sm transition">
                {busy ? "Confirm in wallet…" : quoteLoading ? "Getting best route…" : "Swap"}
              </button>
            )}
            <p className="mt-3 text-center text-[10px] leading-5 text-slate-400">Ekubo routing, the on-chain minimum-output check and unused-input refund are submitted together in one wallet transaction.</p>
          </section>

          {!inline && <aside className="space-y-4">
            <section className="rounded-2xl border border-white/10 bg-[#202E40] p-5 shadow-sm">
              <h3 className="text-sm font-semibold">Trade details</h3>
              <div className="mt-4 space-y-4 text-xs">
                <div className="flex justify-between gap-3"><span className="text-slate-400">Rate</span><span className="text-right font-medium">{tokenIn && tokenOut && outputAmount > 0n && inputAmount > 0n
                  ? `1 ${tokenIn.symbol} = ${(Number(outputAmount) / Number(inputAmount) * 10 ** (tokenIn.decimals - tokenOut.decimals)).toFixed(6)} ${tokenOut.symbol}` : "—"}</span></div>
                <div className="flex justify-between gap-3"><span className="text-slate-400">Minimum received</span><span className="text-right font-medium">{formattedMinimum} {tokenOut?.symbol ?? ""}</span></div>
                <div className="flex justify-between gap-3"><span className="text-slate-400">Amount routed to Ekubo</span><span className="text-right font-medium">{tokenIn && inputAmount > 0n ? formatAmount(routerInputAmount, tokenIn.decimals) + " " + tokenIn.symbol : "—"}</span></div>
                <div className="flex justify-between gap-3"><span className="text-slate-400">Price impact</span><span className="text-right font-medium">{quote?.price_impact !== undefined ? `${(quote.price_impact * 100).toFixed(3)}%` : "—"}</span></div>
                <div className="flex justify-between gap-3"><span className="text-slate-400">Estimated gas</span><span className="text-right font-medium">{quote?.estimated_gas_cost?.toLocaleString() ?? "—"} units</span></div>
                <div className="flex justify-between gap-3"><span className="text-slate-400">Quote block</span><span className="text-right font-medium">{quote?.block_number?.toLocaleString() ?? "—"}</span></div>
                <div className="flex justify-between gap-3"><span className="text-slate-400">Route splits</span><span className="text-right font-medium">{quote?.splits?.length ?? "—"}</span></div>
              </div>
              {quote?.splits?.length ? <div className="mt-5 border-t border-white/10 pt-4">
                <p className="mb-2 text-[10px] font-semibold uppercase tracking-wider text-slate-400">Route pools</p>
                {quote.splits.map((split, index) => <div key={index} className="mb-2 rounded-lg bg-[#182333] p-3">
                  <p className="text-[11px] font-semibold">Split {index + 1} · {formatAmount(BigInt(split.amount_specified), tokenIn?.decimals ?? 18)} {tokenIn?.symbol}</p>
                  <p className="mt-1 break-all font-mono text-[9px] leading-4 text-slate-400">{split.route.map(node => `${node.pool_key.token0.slice(0, 8)}…/${node.pool_key.token1.slice(0, 8)}…`).join(" → ")}</p>
                </div>)}
              </div> : null}
            </section>
            <section className="rounded-2xl border border-white/10 bg-[#202E40] p-5 text-xs leading-5 text-slate-300">
              <p className="font-semibold text-[#D6B66C]">Execution safety</p>
              <p className="mt-2">Click Swap to send the complete transaction to your connected wallet for approval. The transaction enforces your minimum received amount on-chain and returns unused input tokens. Your wallet will show the transaction details before you sign.</p>
            </section>
          </aside>}
        </div>
      </div>
    </main>
    </>
  );
}
