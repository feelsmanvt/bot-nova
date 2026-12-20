import crypto from "node:crypto";
import { config } from "../config";
import { db } from "../db";

const SECRET_KEY = "backup_delete_totp";
const LAST_STEP_KEY = "backup_delete_totp_last_step";
const BASE32 = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";

function setting(key: string): string | null {
  const row = db().prepare("SELECT value FROM bot_settings WHERE key = ?").get(key) as { value: string } | undefined;
  return row?.value ?? null;
}

function saveSetting(key: string, value: string): void {
  db().prepare("INSERT INTO bot_settings (key, value, updated_at) VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at")
    .run(key, value, Date.now());
}

function encryptionKey(): Buffer {
  if (config.web.sessionSecret.length < 32) throw new Error("SESSION_SECRET must contain at least 32 characters to encrypt backup MFA data.");
  return crypto.scryptSync(config.web.sessionSecret, "nova-backup-delete-totp-v1", 32);
}

function encodeBase32(bytes: Buffer): string {
  let bits = 0;
  let value = 0;
  let output = "";
  for (const byte of bytes) {
    value = (value << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      output += BASE32[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits) output += BASE32[(value << (5 - bits)) & 31];
  return output;
}

function decodeBase32(text: string): Buffer {
  let bits = 0;
  let value = 0;
  const output: number[] = [];
  for (const char of text.replace(/=+$/g, "").toUpperCase()) {
    const digit = BASE32.indexOf(char);
    if (digit < 0) throw new Error("Invalid stored TOTP secret.");
    value = (value << 5) | digit;
    bits += 5;
    if (bits >= 8) {
      output.push((value >>> (bits - 8)) & 255);
      bits -= 8;
    }
  }
  return Buffer.from(output);
}

function encrypt(secret: string): string {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv("aes-256-gcm", encryptionKey(), iv);
  const data = Buffer.concat([cipher.update(secret, "utf8"), cipher.final()]);
  return JSON.stringify({ iv: iv.toString("base64"), tag: cipher.getAuthTag().toString("base64"), data: data.toString("base64") });
}

function decrypt(value: string): string {
  const saved = JSON.parse(value) as { iv: string; tag: string; data: string };
  const decipher = crypto.createDecipheriv("aes-256-gcm", encryptionKey(), Buffer.from(saved.iv, "base64"));
  decipher.setAuthTag(Buffer.from(saved.tag, "base64"));
  return Buffer.concat([decipher.update(Buffer.from(saved.data, "base64")), decipher.final()]).toString("utf8");
}

export function backupTotpSecret(): string | null {
  const value = setting(SECRET_KEY);
  return value ? decrypt(value) : null;
}

export function configureBackupTotp(): string {
  const existing = backupTotpSecret();
  if (existing) return existing;
  const secret = encodeBase32(crypto.randomBytes(20));
  saveSetting(SECRET_KEY, encrypt(secret));
  saveSetting(LAST_STEP_KEY, "-1");
  return secret;
}

export function totpCodeAtStep(secret: string, step: number): string {
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(step));
  const digest = crypto.createHmac("sha1", decodeBase32(secret)).update(counter).digest();
  const offset = digest[digest.length - 1] & 15;
  const binary = ((digest[offset] & 127) << 24) | ((digest[offset + 1] & 255) << 16) | ((digest[offset + 2] & 255) << 8) | (digest[offset + 3] & 255);
  return String(binary % 1_000_000).padStart(6, "0");
}

export function consumeBackupTotp(code: string, now = Date.now()): boolean {
  const secret = backupTotpSecret();
  if (!secret || !/^\d{6}$/.test(code)) return false;
  const currentStep = Math.floor(now / 30_000);
  const matchedStep = [currentStep, currentStep - 1, currentStep + 1].find((step) => {
    const expected = Buffer.from(totpCodeAtStep(secret, step));
    const supplied = Buffer.from(code);
    return crypto.timingSafeEqual(expected, supplied);
  });
  if (matchedStep === undefined) return false;

  const database = db();
  database.exec("BEGIN IMMEDIATE");
  try {
    const lastUsed = Number(setting(LAST_STEP_KEY) ?? "-1");
    if (matchedStep <= lastUsed) {
      database.exec("COMMIT");
      return false;
    }
    saveSetting(LAST_STEP_KEY, String(matchedStep));
    database.exec("COMMIT");
    return true;
  } catch (error) {
    database.exec("ROLLBACK");
    throw error;
  }
}
