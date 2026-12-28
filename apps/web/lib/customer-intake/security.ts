import "server-only";

import { createCipheriv, createDecipheriv, createHash, randomBytes } from "node:crypto";

import { env as authEnv } from "@louez/auth/env";

export const createCustomerIntakeToken = () => {
  const token = randomBytes(32).toString("base64url");
  return { token, hash: hashCustomerIntakeToken(token) };
};

export const hashCustomerIntakeToken = (token: string): string =>
  createHash("sha256").update(token).digest("hex");

const documentEncryptionKey = (scope: "customer-intake-documents" | "smtp-config") =>
  createHash("sha256").update("louez-" + scope + ":" + authEnv.AUTH_SECRET).digest();

export const encryptCustomerDocument = (input: Buffer, scope: "customer-intake-documents" | "smtp-config" = "customer-intake-documents"): { encrypted: string; iv: string } => {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", documentEncryptionKey(scope), iv);
  const ciphertext = Buffer.concat([cipher.update(input), cipher.final()]);
  return { encrypted: Buffer.concat([ciphertext, cipher.getAuthTag()]).toString("base64"), iv: iv.toString("base64") };
};

export const decryptCustomerDocument = (encrypted: string, iv: string, scope: "customer-intake-documents" | "smtp-config" = "customer-intake-documents"): Buffer => {
  const data = Buffer.from(encrypted, "base64");
  if (data.length <= 16) throw new Error("Invalid encrypted document");
  const decipher = createDecipheriv("aes-256-gcm", documentEncryptionKey(scope), Buffer.from(iv, "base64"));
  decipher.setAuthTag(data.subarray(data.length - 16));
  return Buffer.concat([decipher.update(data.subarray(0, data.length - 16)), decipher.final()]);
};
