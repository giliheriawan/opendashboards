import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";

import { assertSecretSize, SecretUnreadableError, type SecretBox, type SecretContext } from "./types";

const contextBytes = ({ purpose, userId, connectionId }: SecretContext) =>
  Buffer.from(JSON.stringify([purpose, userId, connectionId]));

export function createLocalSecretBox(keyHex: string): SecretBox {
  const key = Buffer.from(keyHex, "hex");
  return {
    provider: "local-encrypted",
    async seal(value, context) {
      assertSecretSize(value);
      const iv = randomBytes(12);
      const cipher = createCipheriv("aes-256-gcm", key, iv);
      cipher.setAAD(contextBytes(context));
      const ciphertext = Buffer.concat([cipher.update(value, "utf8"), cipher.final()]);
      return {
        v: 1,
        provider: "local-encrypted",
        iv: iv.toString("base64"),
        tag: cipher.getAuthTag().toString("base64"),
        ciphertext: ciphertext.toString("base64"),
      };
    },
    async open(sealed, context) {
      if (sealed.provider !== "local-encrypted") throw new SecretUnreadableError();
      try {
        const decipher = createDecipheriv("aes-256-gcm", key, Buffer.from(sealed.iv, "base64"), { authTagLength: 16 });
        decipher.setAAD(contextBytes(context));
        decipher.setAuthTag(Buffer.from(sealed.tag, "base64"));
        return Buffer.concat([decipher.update(Buffer.from(sealed.ciphertext, "base64")), decipher.final()]).toString("utf8");
      } catch (cause) {
        throw new SecretUnreadableError({ cause });
      }
    },
  };
}
