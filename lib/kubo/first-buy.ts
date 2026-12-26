import { CallData, byteArray, hash, num } from "starknet";

// Builds the calls that let a creator buy in the same transaction as the launch,
// so nobody can get in between. If any part fails, the whole launch is undone.
export const EKUBO_ROUTER = "0x0199741822c2dc722f6f605204f35e56dbc23bceed54818168c4c49e4fb8737e";
const UPPER_BOUND = 0x7ffffffffffffffffffffffffffffffffffffffffffffffffffffffffffff00n;
const SUPPLY = 1_000_000_000n;
const TOKEN_UNIT = 10n ** 18n;
export const OPENING_VALUE = { STRK: 50_000n * 10n ** 18n, USDC: 2_300n * 10n ** 6n };

export function parseAmount(text: string, decimals: number): bigint {
  const clean = text.trim();
  if (!clean) return 0n;
  if (!new RegExp(`^\\d{1,12}(\\.\\d{1,${decimals}})?$`).test(clean)) throw new Error("Enter the first buy amount as a number, for example 100.");
  const [whole, part = ""] = clean.split(".");
  return BigInt(whole) * 10n ** BigInt(decimals) + BigInt(part.padEnd(decimals, "0"));
}

// Tokens received from the brand new pool, after the 1% fee and including price impact.
export function estimateTokens(spend: bigint, quote: "STRK" | "USDC"): bigint {
  const net = (spend * 99n) / 100n;
  return (SUPPLY * TOKEN_UNIT * net) / (OPENING_VALUE[quote] + net);
}

// The factory's own rule for the next token address (salt goes up until it sorts before the quote token).
export function predictToken(args: { factory: string; classHash: string; custody: string; name: string; symbol: string; salt: string; quoteAddress: string }) {
  const calldata = CallData.compile([byteArray.byteArrayFromString(args.name), byteArray.byteArrayFromString(args.symbol), args.factory, args.custody]);
  const calldataHash = hash.computePedersenHashOnElements(calldata);
  let salt = BigInt(args.salt);
  for (let attempt = 0; attempt <= 256; attempt++, salt++) {
    const full = BigInt(hash.computePedersenHashOnElements(["0x535441524b4e45545f434f4e54524143545f41444452455353", args.factory, num.toHex(salt), args.classHash, calldataHash]));
    const address = full % UPPER_BOUND;
    if (address < BigInt(args.quoteAddress)) return num.toHex(address);
  }
  throw new Error("Could not prepare the first buy. Try again.");
}

export function firstBuyCalls(args: { token: string; quoteAddress: string; extension: string; spend: bigint; minimum: bigint; recipient: string }) {
  const low = (v: bigint) => (v & ((1n << 128n) - 1n)).toString();
  const high = (v: bigint) => (v >> 128n).toString();
  const fee = ((1n << 128n) / 100n).toString();
  return [
    { contract_address: args.quoteAddress, entry_point: "transfer", calldata: [EKUBO_ROUTER, low(args.spend), high(args.spend)] },
    // one route, one pool: token0, token1, fee, tick spacing, extension, price limit, skip, then the amount paid
    { contract_address: EKUBO_ROUTER, entry_point: "multi_multihop_swap", calldata: ["1", "1", args.token, args.quoteAddress, fee, "1", args.extension, "0", "0", "0", args.quoteAddress, args.spend.toString(), "0"] },
    { contract_address: EKUBO_ROUTER, entry_point: "clear_minimum_to_recipient", calldata: [args.token, low(args.minimum), high(args.minimum), args.recipient] },
    { contract_address: EKUBO_ROUTER, entry_point: "clear_minimum_to_recipient", calldata: [args.quoteAddress, "0", "0", args.recipient] },
  ];
}
