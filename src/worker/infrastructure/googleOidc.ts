const GOOGLE_JWKS_URL = 'https://www.googleapis.com/oauth2/v3/certs';
const GOOGLE_ISSUERS = new Set(['https://accounts.google.com', 'accounts.google.com']);

interface GoogleJwk extends JsonWebKey {
  kid?: string;
  use?: string;
  alg?: string;
}

interface JwksCache {
  keys: GoogleJwk[];
  expiresAtMs: number;
}

let cachedJwks: JwksCache | null = null;

function decodeBase64UrlToBytes(input: string): Uint8Array {
  const padded = input.replace(/-/g, '+').replace(/_/g, '/').padEnd(Math.ceil(input.length / 4) * 4, '=');
  const bin = atob(padded);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i += 1) {
    bytes[i] = bin.charCodeAt(i);
  }
  return bytes;
}

function decodeBase64UrlJson(input: string): Record<string, unknown> | null {
  try {
    const bytes = decodeBase64UrlToBytes(input);
    const jsonText = new TextDecoder().decode(bytes);
    const parsed = JSON.parse(jsonText) as unknown;
    return parsed && typeof parsed === 'object' ? (parsed as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

async function fetchGoogleJwks(forceRefresh = false): Promise<GoogleJwk[]> {
  if (!forceRefresh && cachedJwks && cachedJwks.expiresAtMs > Date.now()) {
    return cachedJwks.keys;
  }
  const res = await fetch(GOOGLE_JWKS_URL);
  if (!res.ok) {
    throw new Error('Không thể tải khóa công khai JWKS từ Google');
  }
  const cacheControl = res.headers.get('Cache-Control') ?? '';
  const maxAgeMatch = /max-age=(\d+)/i.exec(cacheControl);
  const ttlMs = maxAgeMatch ? Math.max(60, Number(maxAgeMatch[1])) * 1000 : 300_000;
  const data = (await res.json()) as { keys?: GoogleJwk[] };
  const keys = Array.isArray(data.keys) ? data.keys : [];
  cachedJwks = { keys, expiresAtMs: Date.now() + ttlMs };
  return keys;
}

export interface VerifiedGoogleIdentity {
  sub: string;
  email: string;
  name: string | null;
  picture: string | null;
}

export async function verifyGoogleIdToken(params: {
  idToken: string;
  clientId: string;
  expectedOwnerEmail: string;
}): Promise<{ ok: true; identity: VerifiedGoogleIdentity } | { ok: false; code: string; message: string }> {
  const parts = params.idToken.trim().split('.');
  if (parts.length !== 3) {
    return { ok: false, code: 'INVALID_ID_TOKEN', message: 'ID token Google không đúng định dạng JWT' };
  }

  const header = decodeBase64UrlJson(parts[0]!);
  const payload = decodeBase64UrlJson(parts[1]!);
  if (!header || !payload) {
    return { ok: false, code: 'INVALID_ID_TOKEN', message: 'Không giải mã được ID token Google' };
  }

  const alg = typeof header['alg'] === 'string' ? header['alg'] : '';
  const kid = typeof header['kid'] === 'string' ? header['kid'] : '';
  if (alg !== 'RS256' || !kid) {
    return { ok: false, code: 'INVALID_ID_TOKEN', message: 'Thuật toán hoặc khóa ID token không hợp lệ' };
  }

  let keys = await fetchGoogleJwks(false);
  let jwk = keys.find((k) => k.kid === kid && k.kty === 'RSA');
  if (!jwk) {
    keys = await fetchGoogleJwks(true);
    jwk = keys.find((k) => k.kid === kid && k.kty === 'RSA');
  }
  if (!jwk) {
    return { ok: false, code: 'INVALID_ID_TOKEN', message: 'Không tìm thấy khóa công khai Google phù hợp' };
  }

  const cryptoKey = await crypto.subtle.importKey(
    'jwk',
    jwk,
    { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' },
    false,
    ['verify'],
  );
  const sigBytes = decodeBase64UrlToBytes(parts[2]!);
  const signingInput = new TextEncoder().encode(`${parts[0]}.${parts[1]}`);
  const validSig = await crypto.subtle.verify(
    { name: 'RSASSA-PKCS1-v1_5' },
    cryptoKey,
    sigBytes,
    signingInput,
  );
  if (!validSig) {
    return { ok: false, code: 'INVALID_ID_TOKEN', message: 'Chữ ký ID token Google không hợp lệ' };
  }

  const iss = typeof payload['iss'] === 'string' ? payload['iss'] : '';
  const aud = typeof payload['aud'] === 'string' ? payload['aud'] : '';
  const exp = typeof payload['exp'] === 'number' ? payload['exp'] : 0;
  const sub = typeof payload['sub'] === 'string' ? payload['sub'].trim() : '';
  const email = typeof payload['email'] === 'string' ? payload['email'].trim().toLowerCase() : '';
  const emailVerified = payload['email_verified'] === true;

  if (!GOOGLE_ISSUERS.has(iss) || aud !== params.clientId.trim()) {
    return { ok: false, code: 'INVALID_ID_TOKEN', message: 'Issuer hoặc Audience của ID token không khớp' };
  }
  const nowSec = Math.floor(Date.now() / 1000);
  if (!Number.isFinite(exp) || exp <= nowSec) {
    return { ok: false, code: 'TOKEN_EXPIRED', message: 'Phiên đăng nhập Google đã hết hạn' };
  }
  if (!sub || !email || !emailVerified) {
    return { ok: false, code: 'UNVERIFIED_EMAIL', message: 'Email Google chưa được xác minh' };
  }
  if (email !== params.expectedOwnerEmail.trim().toLowerCase()) {
    return {
      ok: false,
      code: 'FORBIDDEN_OWNER',
      message: 'Tài khoản Google này không khớp với chủ sở hữu được cấp quyền.',
    };
  }

  return {
    ok: true,
    identity: {
      sub,
      email,
      name: typeof payload['name'] === 'string' ? payload['name'].trim() : null,
      picture: typeof payload['picture'] === 'string' ? payload['picture'].trim() : null,
    },
  };
}
