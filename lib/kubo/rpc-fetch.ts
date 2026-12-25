// The public Starknet node rejects requests that arrive too fast, so reads
// are quietly retried. Anything that submits a transaction is never repeated.
const READ_ONLY = /^starknet_(call|get|chainId|blockNumber|spec)/;

export const isBusyError = (text: string) => /-32007|too many requests|method requested busy|\b429\b/i.test(text);

export async function rpcFetch(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
  let method = "";
  try {
    method = JSON.parse(String(init?.body)).method ?? "";
  } catch {
    // Batched or unreadable requests are sent once.
  }
  for (let attempt = 1; ; attempt++) {
    const response = await fetch(input, init);
    if (attempt >= 4 || !READ_ONLY.test(method)) return response;
    const busy = response.status === 429 || isBusyError(await response.clone().text());
    if (!busy) return response;
    await new Promise((resolve) => setTimeout(resolve, attempt * 700 + Math.random() * 400));
  }
}

// A plain sentence in place of the raw network error.
export function friendlyMessage(error: unknown, fallback: string, action = false) {
  if (!(error instanceof Error)) return fallback;
  if (!isBusyError(error.message)) return error.message;
  return action
    ? "The network is busy. Check your wallet history before trying again."
    : "The network is busy. Please try again in a moment.";
}
