import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { rpcFetch } from "./rpc-fetch";

const readBody = JSON.stringify({
  jsonrpc: "2.0",
  id: 1,
  method: "starknet_getBlockNumber",
  params: [],
});

beforeEach(() => {
  vi.stubEnv("KUBO_RPC_FALLBACK_URLS", "https://backup.example/rpc");
  vi.stubGlobal("fetch", vi.fn());
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

describe("rpcFetch", () => {
  it("fails over a rate-limited read to an independent provider", async () => {
    const fetchMock = vi.mocked(fetch);
    fetchMock
      .mockResolvedValueOnce(new Response(JSON.stringify({
        jsonrpc: "2.0",
        id: 1,
        error: { code: -32007, message: "too many requests" },
      }), { status: 200 }))
      .mockResolvedValueOnce(new Response(JSON.stringify({
        jsonrpc: "2.0",
        id: 1,
        result: 123,
      }), { status: 200 }));

    const response = await rpcFetch("https://alchemy.example/rpc", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: readBody,
    });

    expect(response.status).toBe(200);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(fetchMock.mock.calls[0][0]).toBe("https://alchemy.example/rpc");
    expect(fetchMock.mock.calls[1][0]).toBe("https://backup.example/rpc");
  });

  it("fails over when the primary provider has a network error", async () => {
    const fetchMock = vi.mocked(fetch);
    fetchMock
      .mockRejectedValueOnce(new Error("ECONNRESET"))
      .mockResolvedValueOnce(new Response(JSON.stringify({
        jsonrpc: "2.0",
        id: 1,
        result: 123,
      }), { status: 200 }));

    const response = await rpcFetch("https://alchemy.example/rpc", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: readBody,
    });

    expect(response.status).toBe(200);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(fetchMock.mock.calls[1][0]).toBe("https://backup.example/rpc");
  });

  it("never retries transaction submissions", async () => {
    const fetchMock = vi.mocked(fetch);
    fetchMock.mockResolvedValueOnce(new Response("rate limited", { status: 429 }));

    const response = await rpcFetch("https://alchemy.example/rpc", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 2,
        method: "starknet_addInvokeTransaction",
        params: [],
      }),
    });

    expect(response.status).toBe(429);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});
