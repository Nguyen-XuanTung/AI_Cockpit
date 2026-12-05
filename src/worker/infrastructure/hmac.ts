import { base64UrlEncode, timingSafeEqualStrings } from './accessKey';

export async function signHmacSha256Hex(secret: string, message: string): Promise<string> {
  const key = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  );
  const sig = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(message));
  const bytes = new Uint8Array(sig);
  let hex = '';
  for (let i = 0; i < bytes.length; i += 1) {
    hex += bytes[i]!.toString(16).padStart(2, '0');
  }
  return hex;
}

export async function verifyHmacSha256Hex(
  secret: string,
  message: string,
  providedHex: string,
): Promise<boolean> {
  const expected = await signHmacSha256Hex(secret, message);
  return timingSafeEqualStrings(expected.toLowerCase(), providedHex.trim().toLowerCase());
}

export async function sha256Base64Url(input: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(input));
  return base64UrlEncode(new Uint8Array(digest));
}
