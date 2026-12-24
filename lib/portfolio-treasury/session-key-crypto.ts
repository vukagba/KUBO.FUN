import { ec } from "starknet";
import {
  createCipheriv,
  createDecipheriv,
  randomBytes,
} from "node:crypto";

export type SessionKeyContext = {
  userId: string;
  accountAddress: string;
  chainId: string;
  publicKey: string;
};

export type EncryptedSessionKey = {
  version: 1;
  keyId: string;
  iv: string;
  authTag: string;
  ciphertext: string;
};

type EncryptionKeyring = {
  activeId: string;
  keys: Record<string, Buffer>;
};

function readKeyring(): EncryptionKeyring {
  const activeId = process.env.KUBOFUN_SESSION_KEY_ENCRYPTION_ACTIVE_ID;
  const rawKeys = process.env.KUBOFUN_SESSION_KEY_ENCRYPTION_KEYS;

  if (!activeId || !rawKeys) {
    throw new Error("Session-key encryption is not configured.");
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(rawKeys);
  } catch {
    throw new Error("Session-key encryption configuration is invalid.");
  }

  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw new Error("Session-key encryption configuration is invalid.");
  }

  const keys: Record<string, Buffer> = {};
  for (const [keyId, encoded] of Object.entries(parsed)) {
    if (
      !keyId ||
      typeof encoded !== "string" ||
      !/^[0-9a-fA-F]{64}$/.test(encoded)
    ) {
      throw new Error("Session-key encryption configuration is invalid.");
    }
    keys[keyId] = Buffer.from(encoded, "hex");
  }

  if (!keys[activeId]) {
    throw new Error("Active session-key encryption key is unavailable.");
  }

  return { activeId, keys };
}

function associatedData(context: SessionKeyContext): Buffer {
  const values = [
    context.userId,
    context.accountAddress.toLowerCase(),
    context.chainId,
    context.publicKey.toLowerCase(),
  ];

  if (values.some((value) => typeof value !== "string" || value.length === 0)) {
    throw new Error("Session-key binding information is incomplete.");
  }

  return Buffer.from(JSON.stringify(values), "utf8");
}

export function encryptSessionPrivateKey(
  privateKey: string,
  context: SessionKeyContext,
): EncryptedSessionKey {
  if (typeof privateKey !== "string" || !/^0x[0-9a-fA-F]{1,64}$/.test(privateKey)) {
    throw new Error("Session private key format is invalid.");
  }

  const keyring = readKeyring();
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", keyring.keys[keyring.activeId], iv);
  cipher.setAAD(associatedData(context));

  const ciphertext = Buffer.concat([
    cipher.update(privateKey, "utf8"),
    cipher.final(),
  ]);

  return {
    version: 1,
    keyId: keyring.activeId,
    iv: iv.toString("hex"),
    authTag: cipher.getAuthTag().toString("hex"),
    ciphertext: ciphertext.toString("hex"),
  };
}

export function decryptSessionPrivateKey(
  encrypted: EncryptedSessionKey,
  context: SessionKeyContext,
): string {
  if (
    !encrypted ||
    encrypted.version !== 1 ||
    typeof encrypted.keyId !== "string" ||
    !/^[0-9a-f]{24}$/.test(encrypted.iv) ||
    !/^[0-9a-f]{32}$/.test(encrypted.authTag) ||
    !/^(?:[0-9a-f]{2})+$/.test(encrypted.ciphertext)
  ) {
    throw new Error("Encrypted session-key record is invalid.");
  }

  const keyring = readKeyring();
  const key = keyring.keys[encrypted.keyId];
  if (!key) {
    throw new Error("Session-key encryption key is unavailable.");
  }

  try {
    const decipher = createDecipheriv(
      "aes-256-gcm",
      key,
      Buffer.from(encrypted.iv, "hex"),
    );
    decipher.setAAD(associatedData(context));
    decipher.setAuthTag(Buffer.from(encrypted.authTag, "hex"));

    const plaintext = Buffer.concat([
      decipher.update(Buffer.from(encrypted.ciphertext, "hex")),
      decipher.final(),
    ]).toString("utf8");

    if (!/^0x[0-9a-fA-F]{1,64}$/.test(plaintext)) {
      throw new Error("Session private key format is invalid.");
    }
    return plaintext;
  } catch {
    throw new Error("Session-key decryption failed.");
  }
}

export function generateSessionEncryptionKey(): string {
  return randomBytes(32).toString("hex");
}

export function generateStarknetSessionKeyPair(): {
  privateKey: string;
  publicKey: string;
} {
  const privateKey = `0x${Buffer.from(ec.starkCurve.utils.randomPrivateKey()).toString("hex")}`;
  const publicKey = ec.starkCurve.getStarkKey(privateKey);
  return { privateKey, publicKey };
}
