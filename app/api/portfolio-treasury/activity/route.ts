import { NextRequest, NextResponse } from "next/server";
import { hash, RpcProvider } from "starknet";
import { KUBO_CHAIN_CONFIG } from "@/lib/kubo/network-config";
import { getPortfolioManagerAddress } from "@/lib/portfolio-treasury/client";


const DEPLOYMENT_TX =
  "0x04fa71566811f3873599870cdaade93bcf93aa74dcfd77ccf4c9ccbe4dc5a2d8";
const ADDRESS_PATTERN = /^0x[0-9a-f]{1,64}$/i;
const CHUNK_SIZE = 100;
const MAX_PAGES_PER_CONTRACT = 100;

type ChainEvent = {
  keys: string[];
  data: string[];
  block_number: number;
  transaction_hash: string;
  from_address: string;
};

function validAddress(value: string) {
  return ADDRESS_PATTERN.test(value) && !/^0x0+$/i.test(value);
}

function sameAddress(a: string, b: string) {
  try {
    return BigInt(a) === BigInt(b);
  } catch {
    return false;
  }
}

function numberValue(value?: string) {
  return value ? Number(BigInt(value)) : 0;
}

function shortAddress(value: string) {
  return `${value.slice(0, 8)}…${value.slice(-6)}`;
}

function canonicalFelt(value: string | number | bigint, label: string) {
  const felt = BigInt(value);
  const hex = felt.toString(16);
  if (felt < 0n || hex.length > 64) {
    throw new Error(`Invalid ${label} in the activity request.`);
  }
  return `0x${hex}`;
}

function eventKey(name: string) {
  return canonicalFelt(hash.starknetKeccak(name).toString(), "event selector");
}

const selectors = {
  WalletCreated: eventKey("WalletCreated"),
  Deposited: eventKey("Deposited"),
  Recovery: eventKey("Recovery"),
  Withdrawn: eventKey("Withdrawn"),
  TradeExecuted: eventKey("TradeExecuted"),
};

function normalizeSelector(value?: string) {
  return value ? BigInt(value).toString() : "";
}

async function readEvents(
  provider: RpcProvider,
  address: string,
  fromBlock: number,
  eventNames: string[],
) {
  const wantedKeys = eventNames.map((name) => selectors[name as keyof typeof selectors]);
  const wanted = new Set(wantedKeys.map(normalizeSelector));
  const collected: ChainEvent[] = [];
  let continuationToken: string | undefined;

  for (let page = 0; page < MAX_PAGES_PER_CONTRACT; page++) {
    const result = await provider.getEvents({
      address: canonicalFelt(address, "contract address"),
      from_block: { block_number: canonicalFelt(fromBlock, "starting block") },
      to_block: "latest",
      // Each selector is a canonical Starknet felt. The inner array means
      // any of the requested event selectors may match the first key.
      keys: [wantedKeys.map((key) => canonicalFelt(key, "event key"))],
      chunk_size: CHUNK_SIZE,
      ...(continuationToken ? { continuation_token: continuationToken } : {}),
    });

    collected.push(...(result.events as ChainEvent[]));
    continuationToken = result.continuation_token;

    if (!continuationToken) break;
    if (page === MAX_PAGES_PER_CONTRACT - 1) {
      throw new Error("Activity history is larger than the safe retrieval limit. Please try again later.");
    }
  }

  return {
    events: collected.filter((event) => wanted.has(normalizeSelector(event.keys[0]))),
    hasMore: false,
  };
}

export async function GET(request: NextRequest) {
  try {
    const owner = request.nextUrl.searchParams.get("owner") ?? "";
    if (!validAddress(owner)) {
      return NextResponse.json({ error: "A valid connected wallet is required." }, { status: 400 });
    }

    const manager = getPortfolioManagerAddress();
    if (!manager || !validAddress(manager)) {
      return NextResponse.json({ error: "Portfolio Manager is not configured." }, { status: 503 });
    }

    const provider = new RpcProvider({ nodeUrl: KUBO_CHAIN_CONFIG.mainnet.rpcUrl });

    const [countResult, deploymentReceipt] = await Promise.all([
      provider.callContract({
        contractAddress: manager,
        entrypoint: "get_wallet_count",
        calldata: [owner],
      }),
      provider.getTransactionReceipt(DEPLOYMENT_TX),
    ]);

    const count = Number(BigInt(countResult[0] ?? "0"));
    if (!Number.isSafeInteger(count) || count < 0 || count > 100) {
      throw new Error("The wallet count is outside the supported range.");
    }

    const deploymentBlock = (deploymentReceipt as { block_number?: number }).block_number;
    if (typeof deploymentBlock !== "number" || !Number.isSafeInteger(deploymentBlock) || deploymentBlock < 0) {
      throw new Error("Could not determine the manager deployment block.");
    }

    const wallets = await Promise.all(
      Array.from({ length: count }, async (_, index) => {
        const result = await provider.callContract({
          contractAddress: manager,
          entrypoint: "get_wallet",
          calldata: [owner, String(index + 1)],
        });
        const address = result[0];
        if (!address || BigInt(address) === 0n) {
          throw new Error(`Wallet ${index + 1} returned an invalid address.`);
        }
        return { id: index + 1, address };
      }),
    );

    const walletIds = new Map(wallets.map((wallet) => [BigInt(wallet.address).toString(), wallet.id]));
    const managerResult = await readEvents(
      provider,
      manager,
      deploymentBlock,
      ["WalletCreated", "Deposited", "Recovery"],
    );

    const childResults: Awaited<ReturnType<typeof readEvents>>[] = [];
    for (let start = 0; start < wallets.length; start += 8) {
      const batch = wallets.slice(start, start + 8);
      const results = await Promise.all(
        batch.map((wallet) =>
          readEvents(provider, wallet.address, deploymentBlock, ["Withdrawn", "TradeExecuted"]),
        ),
      );
      childResults.push(...results);
    }

    const items: Array<Record<string, string | number>> = [];

    for (const event of managerResult.events) {
      const data = event.data;
      const eventName = normalizeSelector(event.keys[0]) === normalizeSelector(selectors.WalletCreated)
        ? "Wallet created"
        : normalizeSelector(event.keys[0]) === normalizeSelector(selectors.Deposited)
          ? "Deposit"
          : "Recovery";

      if (!data.length || !sameAddress(data[0], owner)) continue;

      const walletId = numberValue(data[1]);
      const item: Record<string, string | number> = {
        type: eventName,
        walletId,
        block: event.block_number,
        transactionHash: event.transaction_hash,
      };

      if (eventName === "Wallet created") {
        item.wallet = data[2] ?? "";
      } else {
        item.token = data[2] ?? "";
        item.amount = data[3] ?? "0";
      }

      items.push(item);
    }

    for (const result of childResults) {
      for (const event of result.events) {
        const walletId = walletIds.get(BigInt(event.from_address).toString());
        if (!walletId) continue;

        const isTrade = normalizeSelector(event.keys[0]) === normalizeSelector(selectors.TradeExecuted);
        const data = event.data;

        const item: Record<string, string | number> = {
          type: isTrade ? "Trade" : "Withdrawal",
          walletId,
          block: event.block_number,
          transactionHash: event.transaction_hash,
        };

        if (isTrade) {
          item.inputToken = data[0] ?? "";
          item.outputToken = data[1] ?? "";
          item.grossInput = data[2] ?? "0";
          item.fee = data[3] ?? "0";
          item.netInput = data[4] ?? "0";
          item.outputReceived = data[5] ?? "0";
        } else {
          item.token = data[0] ?? "";
          item.amount = data[1] ?? "0";
        }

        items.push(item);
      }
    }

    items.sort((a, b) => Number(b.block) - Number(a.block));

    return NextResponse.json({
      events: items.slice(0, 200),
      hasMore: items.length > 200,
      walletCount: count,
    });
  } catch (error) {
    return NextResponse.json(
      { error: error instanceof Error ? error.message : "Could not load Starknet activity." },
      { status: 502 },
    );
  }
}
