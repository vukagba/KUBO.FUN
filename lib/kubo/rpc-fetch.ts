// Public Starknet RPC nodes can return transient -32001 / -32007 / -32011 / HTTP 429
// errors when reads arrive in bursts. Keep read concurrency low and retry only
// idempotent read methods. Transaction submissions are always sent once.
const READ_ONLY = /^starknet_(call|get|chainId|blockNumber|spec)/;
const MAX_CONCURRENT_READS = 2;
const MAX_READ_ATTEMPTS = 4;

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

function retryDelay(response: Response, attempt: number): number {
  const retryAfter = response.headers.get("retry-after");
  if (retryAfter) {
    const seconds = Number(retryAfter);
    if (Number.isFinite(seconds) && seconds >= 0) {
      return Math.min(seconds * 1000, 6000);
    }
    const date = Date.parse(retryAfter);
    if (Number.isFinite(date)) {
      return Math.min(Math.max(0, date - Date.now()), 6000);
    }
  }
  return Math.min(700 * 2 ** (attempt - 1), 5600) + Math.floor(Math.random() * 350);
}

export const isBusyError = (text: string) =>
  /-32001|-32007|-32011|unable to complete request at this time|cu limit exceeded|request too fast per second|too many requests|method requested busy|\b429\b/i.test(text);

export async function rpcFetch(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
  let method = "";
  try {
    method = JSON.parse(String(init?.body)).method ?? "";
  } catch {
    // Batched or unreadable requests are sent once without retry.
  }

  const isRead = READ_ONLY.test(method);
  const release = isRead ? await acquireReadSlot() : null;

  try {
    for (let attempt = 1; ; attempt++) {
      const response = await fetch(input, init);
      if (!isRead || attempt >= MAX_READ_ATTEMPTS) return response;

      const busy = response.status === 429 ||
        response.status === 503 ||
        isBusyError(await response.clone().text());
      if (!busy) return response;

      await new Promise((resolve) =>
        setTimeout(resolve, retryDelay(response, attempt)),
      );
    }
  } finally {
    release?.();
  }
}

// Never include RPC payloads or key material in user-facing errors.
export function friendlyMessage(error: unknown, fallback: string, action = false) {
  if (!(error instanceof Error)) return fallback;
  if (!isBusyError(error.message)) return error.message;
  return action
    ? "The network is busy. Check your wallet history before trying again."
    : "The network is busy. Please try again in a moment.";
}
