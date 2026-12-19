"use client";

import { useEffect, useMemo, useState } from "react";
import { RpcProvider } from "starknet";
import type { Call } from "@starknet-io/types-js";
import { useWallet } from "../components/WalletProvider";
import WalletConnect from "../components/WalletConnect";
import { submitWalletTransaction } from "@/lib/starknet/wallet-transactions";
import BondingCurveTrade from "@/app/components/BondingCurveTrade";

const RPC_URL = "https://api.zan.top/public/starknet-mainnet/rpc/v0_10";
const ROUTER = "0x0199741822c2dc722f6f605204f35e56dbc23bceed54818168c4c49e4fb8737e";
const SWAP_FEE_TREASURY = "0x00fc36a3bd9046dcb0a091683095e429f41fcea19f40ec1068521c40820d7203";
const PLATFORM_FEE_BPS = 25n;
const STRK = "0x4718f5a0fc34cc1af16a1cdee98ffb20c31f5cd61d6ab07201858f4287c938d";
const ETH = "0x49d36570d4e46f48e99674bd3fcc84644ddd6b96f7c741b1562b82f9e004dc7";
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

export default function SwapPage() {
  type FactoryLaunch = {
    token: string;
    sale: string;
    name: string;
    symbol: string;
    decimals: number;
    blockNumber: number;
    logoUrl?: string | null;
  };

  const [swapMode, setSwapMode] = useState<"pad" | "ekubo">("ekubo");
  const [factoryLaunches, setFactoryLaunches] = useState<FactoryLaunch[]>([]);
  const [selectedLaunchAddress, setSelectedLaunchAddress] = useState("");
  const [launchesLoading, setLaunchesLoading] = useState(false);
  const [launchesError, setLaunchesError] = useState("");

  useEffect(() => {
    let active = true;

    async function loadFactoryLaunches() {
      setLaunchesLoading(true);
      setLaunchesError("");

      try {
        const response = await fetch("/api/launches", { cache: "no-store", signal: AbortSignal.timeout(15000) });
        const data = await response.json();
        const expectedFactory =
          "0x0543c0ed48dd86a9da4cc9936650766e65d5e95c1f01914ee8182d8728784b5b";
        const verifiedFactories = Array.isArray(data?.factories)
          ? data.factories.map((address: string) => String(address).toLowerCase())
          : [];

        if (
          !response.ok ||
          !data?.success ||
          !Array.isArray(data.launches) ||
          !verifiedFactories.includes(expectedFactory)
        ) {
          throw new Error(
            data?.error || "Could not verify the StarkLaunch Factory launches."
          );
        }

        if (!active) return;
        const launches = data.launches as FactoryLaunch[];
        setFactoryLaunches(launches);
        setSelectedLaunchAddress((current) =>
          launches.some((launch) => launch.token.toLowerCase() === current.toLowerCase())
            ? current
            : launches[0]?.token || ""
        );
      } catch (error) {
        if (active) {
          setLaunchesError(
            error instanceof Error ? error.message : "Could not load Factory launches."
          );
        }
      } finally {
        if (active) setLaunchesLoading(false);
      }
    }

    void loadFactoryLaunches();
    return () => {
      active = false;
    };
  }, []);

  const selectedLaunch =
    factoryLaunches.find(
      (launch) => launch.token.toLowerCase() === selectedLaunchAddress.toLowerCase()
    ) ?? null;
  const { wallet, account } = useWallet();
  const [tokens, setTokens] = useState<Token[]>([]);
  const [tokenInAddress, setTokenInAddress] = useState(STRK);
  const [tokenOutAddress, setTokenOutAddress] = useState(ETH);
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
  const [simulatedKey, setSimulatedKey] = useState("");

  const tokenIn = useMemo(() => tokens.find(t => t.address.toLowerCase() === tokenInAddress.toLowerCase()) ??
    (tokenInAddress === STRK ? { address: STRK, name: "Starknet Token", symbol: "STRK", decimals: 18 } :
      tokenInAddress === ETH ? { address: ETH, name: "Ether", symbol: "ETH", decimals: 18 } : null), [tokens, tokenInAddress]);
  const tokenOut = useMemo(() => tokens.find(t => t.address.toLowerCase() === tokenOutAddress.toLowerCase()) ??
    (tokenOutAddress === STRK ? { address: STRK, name: "Starknet Token", symbol: "STRK", decimals: 18 } :
      tokenOutAddress === ETH ? { address: ETH, name: "Ether", symbol: "ETH", decimals: 18 } : null), [tokens, tokenOutAddress]);

  // Factory metadata is for display only. Ekubo routing still uses `tokens`.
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

  const platformFeeAmount = inputAmount * PLATFORM_FEE_BPS / 10_000n;
  const routerInputAmount = inputAmount - platformFeeAmount;

  const activeSlippage = slippageMode === "custom" ? customSlippage : slippageMode;
  const slippageBps = useMemo(() => {
    try { return parseSlippage(activeSlippage); } catch { return null; }
  }, [activeSlippage]);
  const currentSimulationKey = account?.address && tokenIn && tokenOut && quote
    ? [account.address.toLowerCase(), tokenIn.address.toLowerCase(), tokenOut.address.toLowerCase(),
        amount, activeSlippage, quote.block_number, quote.quote_timestamp].join(":")
    : "";
  const simulationPassed = Boolean(currentSimulationKey && simulatedKey === currentSimulationKey);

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
        const params = new URLSearchParams(window.location.search);
        const presetIn = params.get("tokenIn");
        const presetOut = params.get("tokenOut");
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
            setTokenOutAddress(STRK);
          } else if (presetOut) {
            setTokenInAddress(STRK);
            setTokenOutAddress(normalized);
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
    setSimulatedKey("");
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

  async function simulateSwap() {
    setMessage("");
    setTxHash("");
    if (!wallet || !account?.address) { setMessage("Connect your Starknet wallet first."); return; }
    try {
      assertMainnetAccount(account);
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "Switch your wallet to Starknet Mainnet before simulating.");
      return;
    }
    if (!tokenIn || !tokenOut || !quote || inputAmount <= 0n || slippageBps === null) {
      setMessage("Enter a valid amount, select two tokens and wait for a fresh quote."); return;
    }
    setBusy(true);
    setSimulatedKey("");
    try {
      const response = await fetch("/api/ekubo/verify-route", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          account: account.address,
          tokenIn: tokenIn.address,
          tokenOut: tokenOut.address,
          amount: inputAmount.toString(),
          slippageBps: slippageBps.toString(),
        }),
      });
      const data = await response.json();
      if (!response.ok || !data.success || !data.simulated || !data.quote) {
        throw new Error(data.error || "Starknet could not simulate this swap.");
      }
      setQuote(data.quote as EkuboQuote);
      setSimulatedKey([
        account.address.toLowerCase(), tokenIn.address.toLowerCase(), tokenOut.address.toLowerCase(),
        amount, activeSlippage, data.quote.block_number, data.quote.quote_timestamp,
      ].join(":"));
      const fee = data.estimatedFee ? ` Estimated fee: ${data.estimatedFee} ${data.feeUnit ?? "units"}.` : "";
      setMessage(`Simulation passed at Starknet block ${data.simulationBlock}.${fee} Review the quote, then press Swap to submit it.`);
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "Swap simulation failed.");
    } finally {
      setBusy(false);
    }
  }

  async function executeSwap() {
    setMessage("");
    setTxHash("");
    if (!simulationPassed) { setMessage("Simulate this exact quote before submitting the swap."); return; }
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

      if (platformFeeAmount <= 0n || routerInputAmount <= 0n) {
        throw new Error("This swap is too small to cover the 0.25% STARKLAUNCH fee. Increase the amount.");
      }
      const routerSwapData = buildRouterSwaps(quote, tokenIn, tokenOut, routerInputAmount);
      const [feeLow, feeHigh] = splitU256(platformFeeAmount);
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
          calldata: [SWAP_FEE_TREASURY, feeLow, feeHigh],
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
      setSimulatedKey("");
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
    { address: STRK, name: "Starknet Token", symbol: "STRK", decimals: 18 },
    { address: ETH, name: "Ether", symbol: "ETH", decimals: 18 },
  ];
  // Enrich existing Ekubo tokens with verified factory metadata.
  // Do not add factory-only tokens to the executable Ekubo token list.
  const displayTokens = [
    ...pinnedTokens.filter(pinned =>
      !tokens.some(token => token.address.toLowerCase() === pinned.address.toLowerCase())
    ),
    ...tokens,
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

  return (
    <>
      <section className="border-b border-white/10 bg-[#101A2A] px-4 py-7 text-white sm:px-8">
        <div className="mx-auto max-w-[1120px]">
          <p className="text-[11px] font-semibold uppercase tracking-[0.22em] text-[#D6B66C]">
            Starknet trading
          </p>
          <div className="mt-2 flex flex-wrap items-end justify-between gap-4">
            <div>
              <h1 className="text-3xl font-semibold tracking-tight">Swap</h1>
              <p className="mt-2 text-sm text-slate-400">
                Trade StarkLaunch bonding-curve tokens or swap through Ekubo liquidity.
              </p>
            </div>
            <div className="flex rounded-xl border border-white/10 bg-[#17263A]/[0.04] p-1">
              <button
                type="button"
                onClick={() => setSwapMode("pad")}
                className={`rounded-lg px-5 py-2.5 text-sm font-semibold transition ${
                  swapMode === "pad"
                    ? "bg-gradient-to-r from-[#C7A45A] to-[#8E6B2E] text-[#100E09]"
                    : "text-slate-400 hover:text-white"
                }`}
              >
                StarkLaunch Pad
              </button>
              <button
                type="button"
                onClick={() => setSwapMode("ekubo")}
                className={`rounded-lg px-5 py-2.5 text-sm font-semibold transition ${
                  swapMode === "ekubo"
                    ? "bg-gradient-to-r from-[#C7A45A] to-[#8E6B2E] text-[#100E09]"
                    : "text-slate-400 hover:text-white"
                }`}
              >
                Ekubo
              </button>
            </div>
          </div>
        </div>
      </section>

      {swapMode === "pad" ? (
        <main className="min-h-screen bg-[#101A2A] px-4 py-8 text-white sm:px-8">
          <div className="mx-auto max-w-[760px]">
            <section className="rounded-2xl border border-white/10 bg-[#17263A]/[0.04] p-5 sm:p-7">
              <h2 className="text-lg font-semibold">StarkLaunch bonding curve</h2>
              <p className="mt-1 text-sm text-slate-400">
                Select a verified StarkLaunch Factory launch to buy or sell through its bonding curve.
              </p>

              <label className="mt-6 block text-xs font-semibold text-slate-300">
                Select launched token
              </label>
              <select
                value={selectedLaunchAddress}
                onChange={(event) => setSelectedLaunchAddress(event.target.value)}
                disabled={launchesLoading || factoryLaunches.length === 0}
                className="mt-2 h-12 w-full rounded-xl border border-white/10 bg-[#111827] px-3 text-sm text-white outline-none focus:border-[#C7A45A] disabled:opacity-50"
              >
                {factoryLaunches.length === 0 && (
                  <option value="">
                    {launchesLoading ? "Loading verified launches…" : "No verified launches available"}
                  </option>
                )}
                {factoryLaunches.map((launch) => (
                  <option key={launch.token} value={launch.token}>
                    {launch.name} ({launch.symbol})
                  </option>
                ))}
              </select>

              {launchesError && (
                <p className="mt-3 rounded-lg border border-red-400/20 bg-red-400/10 p-3 text-xs text-red-200">
                  {launchesError}
                </p>
              )}

              {selectedLaunch ? (
                <div className="mt-5">
                  <div className="mb-4 rounded-xl border border-white/10 bg-[#0D192A]/60 p-3">
                    <p className="text-sm font-semibold">{selectedLaunch.name} · {selectedLaunch.symbol}</p>
                    <p className="mt-1 break-all text-[10px] text-slate-500">
                      Token: {selectedLaunch.token}
                    </p>
                  </div>
                  <BondingCurveTrade
                    key={selectedLaunch.token}
                    saleAddress={selectedLaunch.sale}
                    tokenAddress={selectedLaunch.token}
                    tokenSymbol={selectedLaunch.symbol}
                    tokenDecimals={selectedLaunch.decimals ?? 18}
                    launchBlock={selectedLaunch.blockNumber}
                  />
                </div>
              ) : (
                <p className="mt-5 rounded-xl border border-white/10 bg-[#0D192A]/60 p-5 text-center text-sm text-slate-400">
                  {launchesLoading
                    ? "Loading Factory launches…"
                    : "No verified StarkLaunch tokens are available to trade yet."}
                </p>
              )}
            </section>
          </div>
        </main>
      ) : (
    <main className="min-h-screen bg-[#101A2A] px-4 py-8 text-[#F3F0E8] sm:px-8">
      <div className="mx-auto max-w-[1120px]">
        <div className="mb-8 flex flex-wrap items-end justify-between gap-4">
          <div>
            <p className="text-[11px] font-semibold uppercase tracking-[0.22em] text-[#D6B66C]">Starknet · Ekubo liquidity</p>
            <h1 className="mt-2 text-3xl font-semibold tracking-tight">Swap</h1>
            <p className="mt-2 max-w-xl text-sm text-slate-300">Trade tokens through Ekubo pools with live split routing and an on-chain minimum received check.</p>
          </div>
          <a href="/discover" className="text-sm font-medium text-slate-300 underline underline-offset-4 hover:text-[#D6B66C]">Back to Discover</a>
        </div>

        <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_340px]">
          <section className="rounded-2xl border border-white/10 bg-[#202E40] p-5 shadow-sm sm:p-7">
            <div className="mb-5 flex items-center justify-between">
              <h2 className="text-sm font-semibold">Market swap</h2>
              <span className="rounded-full border border-white/15 px-3 py-1 text-[10px] font-medium uppercase tracking-wider text-slate-300">Ekubo router V3.0.13</span>
            </div>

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
                <select value={tokenInAddress} onChange={e => { setTokenInAddress(e.target.value); setQuote(null); }}
                  className={selectClass + " w-[170px]"} aria-label="Token to sell">
                  {displayTokens.map(t => <option key={t.address} value={t.address}>{t.name} ({t.symbol})</option>)}
                </select>
              </div>
              <div className="mt-3 flex items-center gap-2 rounded-lg border border-white/10 bg-[#182333] px-3 py-2">
                {tokenInLogo ? (
                  <img src={tokenInLogo} alt="" className="h-8 w-8 rounded-full border border-white/10 object-cover" />
                ) : (
                  <span className="flex h-8 w-8 items-center justify-center rounded-full border border-[#C49A35]/40 bg-[#26364B] text-xs font-bold text-[#D6B66C]">{tokenInSymbol.slice(0, 1)}</span>
                )}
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

            <div className="relative z-10 -my-2 flex justify-center">
              <button onClick={flipTokens} aria-label="Switch tokens" className="flex h-10 w-10 items-center justify-center rounded-xl border border-white/15 bg-[#202E40] text-lg text-[#D6B66C] shadow-sm transition hover:border-[#D6B66C]">↓↑</button>
            </div>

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
                <select value={tokenOutAddress} onChange={e => { setTokenOutAddress(e.target.value); setQuote(null); }}
                  className={selectClass + " w-[170px]"} aria-label="Token to buy">
                  {displayTokens.map(t => <option key={t.address} value={t.address}>{t.name} ({t.symbol})</option>)}
                </select>
              </div>
              <div className="mt-3 flex items-center gap-2 rounded-lg border border-white/10 bg-[#182333] px-3 py-2">
                {tokenOutLogo ? (
                  <img src={tokenOutLogo} alt="" className="h-8 w-8 rounded-full border border-white/10 object-cover" />
                ) : (
                  <span className="flex h-8 w-8 items-center justify-center rounded-full border border-[#C49A35]/40 bg-[#26364B] text-xs font-bold text-[#D6B66C]">{tokenOutSymbol.slice(0, 1)}</span>
                )}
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
              <button onClick={simulationPassed ? executeSwap : simulateSwap} disabled={busy || quoteLoading || !quote || !amount || !slippageBps}
                className="stark-primary-cta mt-5 w-full rounded-xl px-4 py-4 text-sm transition">
                {busy ? (simulationPassed ? "Confirm in wallet…" : "Simulating swap…") : quoteLoading ? "Getting best route…" : simulationPassed ? "Swap" : "Simulate swap"}
              </button>
            )}
            <p className="mt-3 text-center text-[10px] leading-5 text-slate-400">The 0.25% StarkLaunch fee, Ekubo swap, minimum-output check and unused-input refund are submitted together in one wallet transaction.</p>
          </section>

          <aside className="space-y-4">
            <section className="rounded-2xl border border-white/10 bg-[#202E40] p-5 shadow-sm">
              <h3 className="text-sm font-semibold">Trade details</h3>
              <div className="mt-4 space-y-4 text-xs">
                <div className="flex justify-between gap-3"><span className="text-slate-400">Rate</span><span className="text-right font-medium">{tokenIn && tokenOut && outputAmount > 0n && inputAmount > 0n
                  ? `1 ${tokenIn.symbol} = ${(Number(outputAmount) / Number(inputAmount) * 10 ** (tokenIn.decimals - tokenOut.decimals)).toFixed(6)} ${tokenOut.symbol}` : "—"}</span></div>
                <div className="flex justify-between gap-3"><span className="text-slate-400">Minimum received</span><span className="text-right font-medium">{formattedMinimum} {tokenOut?.symbol ?? ""}</span></div>
                <div className="flex justify-between gap-3"><span className="text-slate-400">STARKLAUNCH fee (0.25%)</span><span className="text-right font-medium">{tokenIn && inputAmount > 0n ? formatAmount(platformFeeAmount, tokenIn.decimals) + " " + tokenIn.symbol : "—"}</span></div>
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
              <p className="mt-2">Before enabling the Swap button, StarkLaunch simulates the complete wallet multicall on Starknet Mainnet: fee transfer, Ekubo routed swap, on-chain minimum received check and unused-input refund.</p>
            </section>
          </aside>
        </div>
      </div>
    </main>
      )}
    </>
  );
}
