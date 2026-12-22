import { describe, it, expect, vi } from "vitest";
import { createLeaseManager } from "./lease.mjs";

function makeDb() {
  let owner = null;
  const calls = [];

  const db = vi.fn(async (path, options = {}) => {
    calls.push({ path, options });

    if (options.method === "PATCH" && path.includes("&or=(")) {
      if (owner !== null) return [];

      owner = JSON.parse(options.body).lease_owner;
      return [{ lease_owner: owner }];
    }

    if (path.includes("select=lease_owner")) {
      return owner ? [{ lease_owner: owner }] : [];
    }

    if (options.method === "PATCH" && path.includes("lease_owner=eq.")) {
      const requestedOwner = decodeURIComponent(
        path.split("lease_owner=eq.")[1].split("&")[0]
      );

      if (owner !== requestedOwner) return [];

      const body = JSON.parse(options.body);

      if (body.lease_owner === null) {
        owner = null;
        return null;
      }

      return [{ lease_owner: owner }];
    }

    return [];
  });

  return {
    db,
    calls,
    getOwner: () => owner,
    setOwner: (value) => {
      owner = value;
    },
  };
}

function createTestLease(mock, owner = "worker-one") {
  return createLeaseManager({
    db: mock.db,
    adapterId: "test-adapter",
    owner,
    onError: vi.fn(),
  });
}

describe("BuyBot worker lease", () => {
  it("acquires an available lease", async () => {
    const mock = makeDb();
    const lease = createTestLease(mock);

    await expect(lease.acquire()).resolves.toBe(true);
    expect(mock.getOwner()).toBe("worker-one");
  });

  it("refuses a lease already held by another worker", async () => {
    const mock = makeDb();
    mock.setOwner("worker-two");

    const lease = createTestLease(mock);

    await expect(lease.acquire()).resolves.toBe(false);
    expect(mock.getOwner()).toBe("worker-two");
  });

  it("confirms current ownership", async () => {
    const mock = makeDb();
    const lease = createTestLease(mock);

    await lease.acquire();
    await expect(lease.assertOwned()).resolves.toBeUndefined();
  });

  it("detects when another worker takes ownership", async () => {
    const mock = makeDb();
    const lease = createTestLease(mock);

    await lease.acquire();
    mock.setOwner("worker-two");

    await expect(lease.assertOwned()).rejects.toThrow(
      /ownership check failed/
    );
    expect(lease.isLost).toBe(true);
  });

  it("renews a lease while ownership is retained", async () => {
    const mock = makeDb();
    const lease = createTestLease(mock);

    await lease.acquire();
    await expect(lease.renew()).resolves.toBeUndefined();

    expect(mock.getOwner()).toBe("worker-one");
  });

  it("refuses renewal after ownership changes", async () => {
    const mock = makeDb();
    const lease = createTestLease(mock);

    await lease.acquire();
    mock.setOwner("worker-two");

    await expect(lease.renew()).rejects.toThrow(/lease was lost/);
    expect(lease.isLost).toBe(true);
  });

  it("releases its own lease", async () => {
    const mock = makeDb();
    const lease = createTestLease(mock);

    await lease.acquire();
    await lease.release();

    expect(mock.getOwner()).toBe(null);
  });

  it("does not release another worker's lease", async () => {
    const mock = makeDb();
    const lease = createTestLease(mock);

    await lease.acquire();
    mock.setOwner("worker-two");

    await lease.release();

    expect(mock.getOwner()).toBe("worker-two");
  });
});
