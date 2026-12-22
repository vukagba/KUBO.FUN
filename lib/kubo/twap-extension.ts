import type { RpcProvider } from "starknet";

const CACHE_TTL_MS = 5 * 60 * 1000;
const extensionCache = new Map<
  string,
  { address: string; expiresAt: number }
>();
const extensionRequests = new Map<string, Promise<string>>();

function normalizeAddress(value: string) {
  return `0x${BigInt(value).toString(16)}`;
}

function isTransientRpcError(error: unknown) {
  const message = error instanceof Error ? error.message : String(error);
  return /-32007|-32011|busy|too many requests|request too fast|cu limit|\b429\b|\b502\b|\b503\b|timeout|timed out|econnreset|fetch failed/i.test(
    message,
  );
}

function wait(milliseconds: number) {
  return new Promise((resolve) => setTimeout(resolve, milliseconds));
}

export async function getCachedTwapExtension(
  provider: RpcProvider,
  factoryAddress: string,
) {
  const cacheKey = normalizeAddress(factoryAddress);
  const cached = extensionCache.get(cacheKey);
  if (cached && cached.expiresAt > Date.now()) return cached.address;

  const pending = extensionRequests.get(cacheKey);
  if (pending) return pending;

  const request = (async () => {
    let lastError: unknown;

    for (let attempt = 0; attempt < 3; attempt += 1) {
      try {
        const result = await provider.callContract(
          {
            contractAddress: factoryAddress,
            entrypoint: "get_twap_extension",
            calldata: [],
          },
          "latest",
        );

        const address = normalizeAddress(String(result[0] ?? "0x0"));
        if (BigInt(address) === 0n) {
          throw new Error("KuboFun factory returned no TWAP extension.");
        }

        extensionCache.set(cacheKey, {
          address,
          expiresAt: Date.now() + CACHE_TTL_MS,
        });
        return address;
      } catch (error) {
        lastError = error;
        if (!isTransientRpcError(error) || attempt === 2) throw error;
        await wait(300 * 2 ** attempt);
      }
    }

    throw lastError instanceof Error
      ? lastError
      : new Error("Could not read the KuboFun TWAP extension.");
  })();

  extensionRequests.set(cacheKey, request);
  try {
    return await request;
  } finally {
    extensionRequests.delete(cacheKey);
  }
}
