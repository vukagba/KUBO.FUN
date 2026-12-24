import { afterEach, describe, expect, it } from "vitest";
import {
  decryptSessionPrivateKey,
  encryptSessionPrivateKey,
  generateSessionEncryptionKey,
  generateStarknetSessionKeyPair,
  type EncryptedSessionKey,
  type SessionKeyContext,
} from "./session-key-crypto";

const context: SessionKeyContext = {
  userId: "user-123",
  accountAddress: "0x1234",
  chainId: "SN_MAIN",
  publicKey: "0x5678",
};

const originalKeys = process.env.KUBOFUN_SESSION_KEY_ENCRYPTION_KEYS;
const originalActiveId = process.env.KUBOFUN_SESSION_KEY_ENCRYPTION_ACTIVE_ID;

function configureKeyring() {
  process.env.KUBOFUN_SESSION_KEY_ENCRYPTION_ACTIVE_ID = "test-v1";
  process.env.KUBOFUN_SESSION_KEY_ENCRYPTION_KEYS = JSON.stringify({
    "test-v1": "11".repeat(32),
    "test-v0": "22".repeat(32),
  });
}

afterEach(() => {
  if (originalKeys === undefined) delete process.env.KUBOFUN_SESSION_KEY_ENCRYPTION_KEYS;
  else process.env.KUBOFUN_SESSION_KEY_ENCRYPTION_KEYS = originalKeys;
  if (originalActiveId === undefined) delete process.env.KUBOFUN_SESSION_KEY_ENCRYPTION_ACTIVE_ID;
  else process.env.KUBOFUN_SESSION_KEY_ENCRYPTION_ACTIVE_ID = originalActiveId;
});

describe("server-side session key encryption", () => {
  it("generates a valid independent Stark curve keypair", () => {
    const first = generateStarknetSessionKeyPair();
    const second = generateStarknetSessionKeyPair();
    expect(first.privateKey).toMatch(/^0x[0-9a-f]{64}$/);
    expect(first.publicKey).toMatch(/^0x[0-9a-f]+$/);
    expect(second.privateKey).not.toBe(first.privateKey);
    expect(second.publicKey).not.toBe(first.publicKey);
  });

  it("generates a 256-bit encryption key", () => {
    expect(generateSessionEncryptionKey()).toMatch(/^[0-9a-f]{64}$/);
  });

  it("encrypts and decrypts a session private key with its account binding", () => {
    configureKeyring();
    const privateKey = "0x" + "ab".repeat(32);
    const encrypted = encryptSessionPrivateKey(privateKey, context);

    expect(encrypted.version).toBe(1);
    expect(encrypted.keyId).toBe("test-v1");
    expect(encrypted.ciphertext).not.toContain(privateKey.slice(2));
    expect(decryptSessionPrivateKey(encrypted, context)).toBe(privateKey);
  });

  it("rejects decryption when the user/account/public-key binding changes", () => {
    configureKeyring();
    const encrypted = encryptSessionPrivateKey("0x" + "12".repeat(32), context);
    expect(() =>
      decryptSessionPrivateKey(encrypted, { ...context, userId: "other-user" }),
    ).toThrow("Session-key decryption failed.");
  });

  it("rejects modified ciphertext", () => {
    configureKeyring();
    const encrypted = encryptSessionPrivateKey("0x" + "12".repeat(32), context);
    const tampered: EncryptedSessionKey = {
      ...encrypted,
      ciphertext: encrypted.ciphertext.replace(/^../, "ff"),
    };
    expect(() => decryptSessionPrivateKey(tampered, context)).toThrow(
      "Session-key decryption failed.",
    );
  });

  it("supports decrypting records with a retained previous key", () => {
    configureKeyring();
    process.env.KUBOFUN_SESSION_KEY_ENCRYPTION_ACTIVE_ID = "test-v0";
    const encrypted = encryptSessionPrivateKey("0x" + "12".repeat(32), context);
    process.env.KUBOFUN_SESSION_KEY_ENCRYPTION_ACTIVE_ID = "test-v1";

    expect(decryptSessionPrivateKey(encrypted, context)).toBe("0x" + "12".repeat(32));
  });

  it("fails closed when the encryption keyring is missing", () => {
    delete process.env.KUBOFUN_SESSION_KEY_ENCRYPTION_KEYS;
    delete process.env.KUBOFUN_SESSION_KEY_ENCRYPTION_ACTIVE_ID;
    expect(() => encryptSessionPrivateKey("0x" + "12".repeat(32), context)).toThrow(
      "Session-key encryption is not configured.",
    );
  });
});
