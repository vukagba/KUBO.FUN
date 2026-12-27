// Starknet public RPCs can rate-limit or temporarily fail during bursts.
// Route idempotent reads through independent providers; never retry writes.
const READ_ONLY = /^starknet_(call|get|chainId|blockNumber|spec)/;
const MAX_CONCURRENT_READS = 2;
const MAX_READ_ATTEMPTS = 4;
const DEFAULT_FALLBACK_RPC_URL =
  "https://api.zan.top/public/starknet-mainnet/rpc/v0_10";

let activeReadRequests = 0;
const readWaiters: Array<() => void> = [];

async function acquireReadSlot(): Promise<() => void> {
  if (activeReadRequests < MAX_CONCURRENT_READS) {
    activeReadRequests++;
  } else {
    await new Promise<void>((resolve) => readWaiters.push(resolve));
  }

  let released = false;
  return () => {
    if (released) return;
    released = true;
    const next = readWaiters.shift();
    if (next) next();
    else activeReadRequests = Math.max(0, activeReadRequests - 1);
  };
}

function requestUrl(input: RequestInfo | URL): string {
  if (typeof Request !== "undefined" && input instanceof Request) return input.url;
  return input instanceof URL ? input.toString() : String(input);
}

async function requestBody(input: RequestInfo | URL, init?: RequestInit): Promise<string | null> {
  if (typeof init?.body === "string") return init.body;
  if (typeof Request !== "undefined" && input instanceof Request) {
    try {
      return await input.clone().text();
    } catch {
      return null;
    }
  }
  return null;
}

function isReadOnlyBody(body: string | null): boolean {
  if (!body) return false;
  try {
    const parsed = JSON.parse(body);
    const requests = Array.isArray(parsed) ? parsed : [parsed];
    return requests.length > 0 && requests.every((item) =>
      typeof item?.method === "string" && READ_ONLY.test(item.method)
    );
  } catch {
    return false;
  }
}

function getProviderUrls(primaryUrl: string): string[] {
  const configured = typeof process !== "undefined"
    ? process.env.KUBO_RPC_FALLBACK_URLS ?? ""
    : "";
  const fallbacks = configured
    .split(",")
    .map((value) => value.trim())
    .filter(Boolean);
  const configuredPrimary = typeof process !== "undefined"
    ? process.env.NEXT_PUBLIC_STARKNET_RPC_URL ?? ""
    : "";
  if (configuredPrimary) fallbacks.push(configuredPrimary);
  fallbacks.push(DEFAULT_FALLBACK_RPC_URL);

  return [...new Set([primaryUrl, ...fallbacks])];
}

function makeInputForEndpoint(
  input: RequestInfo | URL,
  endpoint: string,
): RequestInfo | URL {
  if (typeof Request !== "undefined" && input instanceof Request) {
    return new Request(endpoint, input.clone());
  }
  return endpoint;
}

function retryDelay(attempt: number): number {
  return Math.min(150 * 2 ** (attempt - 1), 900) + Math.floor(Math.random() * 100);
}

function safeProviderHost(value: string): string {
  try {
    return new URL(value).host;
  } catch {
    return "configured-rpc";
  }
}

export const isBusyError = (text: string) =>
  /-32007|-32011|too many requests|method requested busy|rate.?limit|temporarily unavailable|\b429\b|\b502\b|\b503\b|\b504\b/i.test(text);

export async function rpcFetch(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
  const body = await requestBody(input, init);
  const isRead = isReadOnlyBody(body);
  if (!isRead) return fetch(input, init);

  const release = await acquireReadSlot();
  const endpoints = getProviderUrls(requestUrl(input));
  let lastResponse: Response | null = null;
  let lastError: unknown = null;
  let primaryFailureReason: string | null = null;

  try {
    for (let attempt = 1; attempt <= MAX_READ_ATTEMPTS; attempt++) {
      const endpoint = endpoints[(attempt - 1) % endpoints.length];
      try {
        const response = await fetch(makeInputForEndpoint(input, endpoint), init);
        const busy =
          response.status === 429 ||
          response.status === 500 ||
          response.status === 502 ||
          response.status === 503 ||
          response.status === 504 ||
          isBusyError(await response.clone().text());

        if (!busy) {
          if (
            attempt > 1 &&
            endpoint !== endpoints[0] &&
            primaryFailureReason &&
            typeof window === "undefined"
          ) {
            console.warn("Kubo RPC failover succeeded:", {
              primary: safeProviderHost(endpoints[0]),
              fallback: safeProviderHost(endpoint),
              reason: primaryFailureReason,
            });
          }
          return response;
        }
        if (attempt === 1) {
          primaryFailureReason = "HTTP " + response.status + " or provider rate limit";
        }
        lastResponse = response;
      } catch (error) {
        if (attempt === 1) primaryFailureReason = "network error";
        lastError = error;
      }

      if (attempt < MAX_READ_ATTEMPTS) {
        await new Promise((resolve) => setTimeout(resolve, retryDelay(attempt)));
      }
    }

    if (lastResponse) return lastResponse;
    throw lastError instanceof Error
      ? lastError
      : new Error("All configured Starknet RPC providers failed.");
  } finally {
    release();
  }
}

// Never include RPC payloads or key material in user-facing errors.
export function friendlyMessage(error: unknown, fallback: string, action = false) {
  if (!(error instanceof Error)) return fallback;
  if (!isBusyError(error.message) && !/fetch failed|failed to fetch|econnreset|etimedout|network error/i.test(error.message)) {
    return error.message;
  }
  return action
    ? "The network is temporarily busy. Check your wallet history before trying again."
    : "The network is temporarily busy. Please try again in a moment.";
}
