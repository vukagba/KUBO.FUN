import { afterEach, describe, expect, it } from "vitest";
import {
  decryptSessionPrivateKey,
  encryptSessionPrivateKey,
  generateSessionEncryptionKey,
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
    const encrypted = encryptSessionPrivateKey("0x123abc", context);
    expect(() =>
      decryptSessionPrivateKey(encrypted, { ...context, userId: "other-user" }),
    ).toThrow("Session-key decryption failed.");
  });

  it("rejects modified ciphertext", () => {
    configureKeyring();
    const encrypted = encryptSessionPrivateKey("0x123abc", context);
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
    const encrypted = encryptSessionPrivateKey("0x123abc", context);
    const rotated = {
      ...encrypted,
      keyId: "test-v0",
      iv: encrypted.iv,
    };
    const legacyCiphertext = (() => {
      const crypto = require("node:crypto");
      const cipher = crypto.createCipheriv("aes-256-gcm", Buffer.from("22".repeat(32), "hex"), Buffer.from(encrypted.iv, "hex"));
      cipher.setAAD(Buffer.from(JSON.stringify([
        context.userId,
        context.accountAddress.toLowerCase(),
        context.chainId,
        context.publicKey.toLowerCase(),
      ])));
      const body = Buffer.concat([cipher.update("0x123abc", "utf8"), cipher.final()]);
      return { ...rotated, ciphertext: body.toString("hex"), authTag: cipher.getAuthTag().toString("hex") };
    })();

    expect(decryptSessionPrivateKey(legacyCiphertext, context)).toBe("0x123abc");
  });

  it("fails closed when the encryption keyring is missing", () => {
    delete process.env.KUBOFUN_SESSION_KEY_ENCRYPTION_KEYS;
    delete process.env.KUBOFUN_SESSION_KEY_ENCRYPTION_ACTIVE_ID;
    expect(() => encryptSessionPrivateKey("0x123abc", context)).toThrow(
      "Session-key encryption is not configured.",
    );
  });
});
