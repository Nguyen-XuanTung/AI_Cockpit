export function base64UrlEncode(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i += 1) {
    binary += String.fromCharCode(bytes[i]!);
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export function timingSafeEqualStrings(a: string, b: string): boolean {
  if (a.length !== b.length || a.length === 0) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i += 1) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return diff === 0;
}

export interface AccessKeyEnv {
  ACCESS_KEY_HASH?: string | undefined;
}

export const MIN_ACCESS_KEY_LENGTH = 22;
export const MAX_ACCESS_KEY_LENGTH = 256;

const SHA256_HASH_PATTERN = /^sha256\$([0-9a-f]{32,128})\$([0-9a-f]{64})$/i;

function bytesToHex(bytes: Uint8Array): string {
  let out = '';
  for (let i = 0; i < bytes.length; i += 1) {
    out += bytes[i]!.toString(16).padStart(2, '0');
  }
  return out;
}

async function sha256Hex(input: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(input));
  return bytesToHex(new Uint8Array(digest));
}

export function generateAccessKey(): string {
  const randomBytes = crypto.getRandomValues(new Uint8Array(24));
  return `ac_${base64UrlEncode(randomBytes)}`;
}

export async function hashAccessKey(accessKey: string, saltHex?: string): Promise<string> {
  const trimmed = accessKey.trim();
  if (trimmed.length < MIN_ACCESS_KEY_LENGTH || trimmed.length > MAX_ACCESS_KEY_LENGTH) {
    throw new Error('Mã truy cập phải có độ dài tối thiểu 22 ký tự.');
  }
  const salt = saltHex
    ? saltHex.trim().toLowerCase()
    : bytesToHex(crypto.getRandomValues(new Uint8Array(16)));
  if (!/^[0-9a-f]{32,128}$/.test(salt)) {
    throw new Error('Salt không hợp lệ.');
  }
  const digest = await sha256Hex(`${salt}:${trimmed}`);
  return `sha256$${salt}$${digest}`;
}

export function parseAccessKeyHash(
  storedHash: string | undefined,
): { saltHex: string; digestHex: string } | null {
  if (!storedHash) return null;
  const match = SHA256_HASH_PATTERN.exec(storedHash.trim());
  if (!match) return null;
  return {
    saltHex: match[1]!.toLowerCase(),
    digestHex: match[2]!.toLowerCase(),
  };
}

export function isAccessKeyConfigured(env: AccessKeyEnv): boolean {
  return parseAccessKeyHash(env.ACCESS_KEY_HASH) !== null;
}

export async function computeAccessKeyFingerprint(env: AccessKeyEnv): Promise<string | null> {
  const parsed = parseAccessKeyHash(env.ACCESS_KEY_HASH);
  if (!parsed) return null;
  const full = await sha256Hex(`ac-key-fp:${parsed.saltHex}:${parsed.digestHex}`);
  return full.slice(0, 24);
}

export async function verifyAccessKey(candidate: string, env: AccessKeyEnv): Promise<boolean> {
  const parsed = parseAccessKeyHash(env.ACCESS_KEY_HASH);
  if (!parsed) return false;

  const trimmed = candidate.trim();
  if (trimmed.length < MIN_ACCESS_KEY_LENGTH || trimmed.length > MAX_ACCESS_KEY_LENGTH) {
    await sha256Hex(`${parsed.saltHex}:invalid-length-padding`);
    return false;
  }

  const candidateDigest = await sha256Hex(`${parsed.saltHex}:${trimmed}`);
  return timingSafeEqualStrings(candidateDigest.toLowerCase(), parsed.digestHex);
}
