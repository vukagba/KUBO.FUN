import type { Call } from "@starknet-io/types-js";

const MAX_U128 = (1n << 128n) - 1n;
const MAX_U256 = 1n << 256n;
const MAX_STARKNET_ADDRESS = 1n << 251n;

export const AIRDROP_SERVICE_FEE_BASE = 10n * 10n ** 18n;
export const AIRDROP_SERVICE_FEE_PER_RECIPIENT = 2n * 10n ** 17n;

export function calculateAirdropServiceFee(recipientCount: number): bigint {
  if (!Number.isInteger(recipientCount) || recipientCount < 1 || recipientCount > 1000) throw new Error("Recipient count must be between 1 and 1,000.");
  return AIRDROP_SERVICE_FEE_BASE + AIRDROP_SERVICE_FEE_PER_RECIPIENT * BigInt(recipientCount);
}

export type ParsedAirdropRecipient = {
  line: number;
  address: string;
  amount: string;
  rawAmount: bigint;
};

export function normalizeRecipientAddress(value: string): string {
  const input = value.trim();
  if (!/^0x[0-9a-f]{1,64}$/i.test(input)) {
    throw new Error("Enter a valid Starknet address beginning with 0x.");
  }
  const parsed = BigInt(input);
  if (parsed <= 0n || parsed >= MAX_STARKNET_ADDRESS) {
    throw new Error("The recipient address is outside the valid Starknet address range.");
  }
  return `0x${parsed.toString(16)}`;
}

export function parseTokenAmount(value: string, decimals: number): bigint {
  const input = value.trim();
  if (!Number.isInteger(decimals) || decimals < 0 || decimals > 36) {
    throw new Error("The selected token has an unsupported decimal configuration.");
  }
  if (!/^\d+(?:\.\d*)?$/.test(input)) {
    throw new Error("Enter a valid positive token amount.");
  }
  const [whole, fraction = ""] = input.split(".");
  if (fraction.length > decimals) {
    throw new Error(`This token supports up to ${decimals} decimal places.`);
  }
  const amount =
    BigInt(whole) * 10n ** BigInt(decimals) +
    BigInt((fraction + "0".repeat(decimals)).slice(0, decimals) || "0");
  if (amount <= 0n || amount >= MAX_U256) {
    throw new Error("Each transfer amount must be greater than zero and fit within u256.");
  }
  return amount;
}

function parseCsvRow(row: string): string[] {
  const columns: string[] = [];
  let value = "";
  let quoted = false;
  for (let index = 0; index < row.length; index += 1) {
    const character = row[index];
    if (character === '"') {
      if (quoted && row[index + 1] === '"') {
        value += '"';
        index += 1;
      } else {
        quoted = !quoted;
      }
    } else if (character === "," && !quoted) {
      columns.push(value.trim());
      value = "";
    } else {
      value += character;
    }
  }
  if (quoted) throw new Error("This CSV row contains an unclosed quote.");
  columns.push(value.trim());
  return columns;
}

export function parseAirdropRecipients(
  input: string,
  decimals: number,
  senderAddress?: string,
): ParsedAirdropRecipient[] {
  const rows = input.replace(/^\uFEFF/, "").split(/\r?\n/);
  const recipients: ParsedAirdropRecipient[] = [];
  const seen = new Set<string>();
  const sender = senderAddress ? normalizeRecipientAddress(senderAddress).toLowerCase() : null;
  let firstNonEmptyRow = true;

  for (let index = 0; index < rows.length; index += 1) {
    const row = rows[index].trim();
    if (!row) continue;
    let columns: string[];
    try {
      columns = parseCsvRow(row);
    } catch (error) {
      const message = error instanceof Error ? error.message : "Invalid CSV row.";
      throw new Error(`Line ${index + 1}: ${message}`);
    }
    if (
      firstNonEmptyRow &&
      columns.length >= 2 &&
      columns[0].toLowerCase() === "address" &&
      columns[1].toLowerCase() === "amount"
    ) {
      firstNonEmptyRow = false;
      continue;
    }
    firstNonEmptyRow = false;
    if (columns.length !== 2) {
      throw new Error(`Line ${index + 1}: use the format address,amount.`);
    }

    let address: string;
    let rawAmount: bigint;
    try {
      address = normalizeRecipientAddress(columns[0]);
      rawAmount = parseTokenAmount(columns[1], decimals);
    } catch (error) {
      const message = error instanceof Error ? error.message : "Invalid recipient row.";
      throw new Error(`Line ${index + 1}: ${message}`);
    }

    const key = address.toLowerCase();
    if (sender && key === sender) {
      throw new Error(`Line ${index + 1}: you cannot send tokens to the connected wallet itself.`);
    }
    if (seen.has(key)) {
      throw new Error(`Line ${index + 1}: this recipient address appears more than once.`);
    }
    seen.add(key);
    recipients.push({ line: index + 1, address, amount: columns[1], rawAmount });
  }

  if (recipients.length === 0) {
    throw new Error("Add at least one recipient before creating a preview.");
  }
  if (recipients.length > 1000) {
    throw new Error("A single airdrop can contain at most 1,000 recipients.");
  }
  return recipients;
}

export function buildErc20TransferCall(
  tokenAddress: string,
  recipientAddress: string,
  amount: bigint,
): Call {
  const token = normalizeRecipientAddress(tokenAddress);
  const recipient = normalizeRecipientAddress(recipientAddress);
  if (amount <= 0n || amount >= MAX_U256) {
    throw new Error("Transfer amount is outside the supported u256 range.");
  }
  const low = amount & MAX_U128;
  const high = amount >> 128n;
  return {
    contract_address: token,
    entry_point: "transfer",
    calldata: [recipient, low.toString(), high.toString()],
  };
}

export function formatTokenAmount(value: bigint, decimals: number, places = 6): string {
  const safeDecimals = Math.max(0, Math.min(decimals, 36));
  const scale = 10n ** BigInt(safeDecimals);
  const whole = value / scale;
  const fraction = safeDecimals > 0
    ? (value % scale).toString().padStart(safeDecimals, "0").slice(0, places).replace(/0+$/, "")
    : "";
  return fraction ? `${whole.toLocaleString()}.${fraction}` : whole.toLocaleString();
}
