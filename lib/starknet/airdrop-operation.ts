import type { ParsedAirdropRecipient } from "./airdrop";

export type AirdropRecipientStatus = "pending" | "submitted" | "confirmed" | "failed";

export type PersistedAirdropToken = {
  address: string;
  name: string;
  symbol: string;
  decimals: number;
  logo_url?: string | null;
  logoUrl?: string | null;
};

export type PersistedAirdropOperation = {
  version: 1;
  sender: string;
  tokenAddress: string;
  token: PersistedAirdropToken;
  recipients: Array<{
    line: number;
    address: string;
    amount: string;
    rawAmount: string;
  }>;
  statuses: Record<string, AirdropRecipientStatus>;
  recipientInput: string;
  fileName: string;
  gasReserve: string;
  transactionHash: string;
  pendingHash: string;
  pendingAddresses: string[];
  pendingFeeIncluded: boolean;
  serviceFeePaid: boolean;
};

export type RestoredAirdropOperation = Omit<PersistedAirdropOperation, "recipients"> & {
  recipients: ParsedAirdropRecipient[];
};

const VALID_STATUSES = new Set<AirdropRecipientStatus>([
  "pending",
  "submitted",
  "confirmed",
  "failed",
]);

export function airdropOperationStorageKey(sender: string): string {
  const normalized = sender.toLowerCase();
  if (!/^0x[0-9a-f]{1,64}$/.test(normalized)) {
    throw new Error("Cannot save an airdrop for an invalid Starknet wallet address.");
  }
  return `kubofun:airdrop-operation:v1:${normalized}`;
}

export function serializeAirdropOperation(operation: PersistedAirdropOperation): string {
  return JSON.stringify(operation);
}

export function restoreAirdropOperation(
  raw: string,
  expectedSender: string,
): RestoredAirdropOperation | null {
  try {
    const value = JSON.parse(raw) as Partial<PersistedAirdropOperation>;
    if (
      value.version !== 1 ||
      typeof value.sender !== "string" ||
      value.sender.toLowerCase() !== expectedSender.toLowerCase() ||
      typeof value.tokenAddress !== "string" ||
      !/^0x[0-9a-f]{1,64}$/i.test(value.tokenAddress) ||
      !value.token ||
      typeof value.token.address !== "string" ||
      value.token.address.toLowerCase() !== value.tokenAddress.toLowerCase() ||
      !Number.isInteger(value.token.decimals) ||
      value.token.decimals < 0 ||
      value.token.decimals > 36 ||
      !Array.isArray(value.recipients) ||
      value.recipients.length < 1 ||
      value.recipients.length > 1000 ||
      !value.statuses ||
      typeof value.statuses !== "object" ||
      typeof value.recipientInput !== "string" ||
      typeof value.fileName !== "string" ||
      typeof value.gasReserve !== "string" ||
      typeof value.transactionHash !== "string" ||
      typeof value.pendingHash !== "string" ||
      !Array.isArray(value.pendingAddresses) ||
      typeof value.pendingFeeIncluded !== "boolean" ||
      typeof value.serviceFeePaid !== "boolean"
    ) return null;

    const recipients = value.recipients.map((recipient) => {
      if (
        !recipient ||
        !Number.isSafeInteger(recipient.line) ||
        recipient.line < 1 ||
        typeof recipient.address !== "string" ||
        !/^0x[0-9a-f]{1,64}$/i.test(recipient.address) ||
        typeof recipient.amount !== "string" ||
        typeof recipient.rawAmount !== "string" ||
        !/^\d+$/.test(recipient.rawAmount) ||
        BigInt(recipient.rawAmount) <= 0n
      ) throw new Error("Invalid saved recipient.");
      return { ...recipient, rawAmount: BigInt(recipient.rawAmount) };
    });

    const recipientAddresses = new Set(recipients.map((recipient) => recipient.address.toLowerCase()));
    const statuses = Object.fromEntries(
      Object.entries(value.statuses).map(([address, status]) => {
        if (!recipientAddresses.has(address.toLowerCase()) || !VALID_STATUSES.has(status)) {
          throw new Error("Invalid saved recipient status.");
        }
        return [address, status];
      }),
    ) as Record<string, AirdropRecipientStatus>;

    if (
      value.pendingHash &&
      (!/^0x[0-9a-f]{1,64}$/i.test(value.pendingHash) ||
        value.pendingAddresses.length === 0 ||
        value.pendingAddresses.some((address) => !recipientAddresses.has(String(address).toLowerCase())))
    ) return null;

    if (!value.pendingHash && (value.pendingAddresses.length > 0 || value.pendingFeeIncluded)) {
      return null;
    }

    return { ...value, recipients, statuses } as RestoredAirdropOperation;
  } catch {
    return null;
  }
}
