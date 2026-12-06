import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { getPlatformProxy } from 'wrangler';
import { dispatchAlertToLifehub } from '../../src/worker/application/quotaIngestionService';
import { runRetentionAndHealthTick } from '../../src/worker/application/retentionService';
import type { Env } from '../../src/worker/env';
import worker from '../../src/worker/index';
import {
  base64UrlEncode,
  generateAccessKey,
  hashAccessKey,
} from '../../src/worker/infrastructure/accessKey';
import {
  buildDeviceSyncCanonicalMessage,
  sha256Base64Url,
  sha256Hex,
} from '../../src/worker/infrastructure/hmac';

let proxy: Awaited<ReturnType<typeof getPlatformProxy<Env>>>;
let env: Env;
let lifehubServiceToken = '';

interface EcKeyMaterial {
  privateKey: CryptoKey;
  publicKeyJwk: { kty: 'EC'; crv: 'P-256'; x: string; y: string };
}

async function generateDeviceSigningKey(): Promise<EcKeyMaterial> {
  const pair = (await crypto.subtle.generateKey(
    { name: 'ECDSA', namedCurve: 'P-256' },
    true,
    ['sign', 'verify'],
  )) as CryptoKeyPair;
  const exported = (await crypto.subtle.exportKey('jwk', pair.publicKey)) as {
    kty: 'EC';
    crv: 'P-256';
    x: string;
    y: string;
  };
  return {
    privateKey: pair.privateKey,
    publicKeyJwk: { kty: 'EC', crv: 'P-256', x: exported.x, y: exported.y },
  };
}

async function signDeviceRequest(params: {
  method: string;
  path: string;
  deviceId: string;
  deviceToken: string;
  keyMaterial: EcKeyMaterial;
  rawBody: string;
  nonce?: string;
  tsSec?: string;
}): Promise<Record<string, string>> {
  const tsSec = params.tsSec ?? String(Math.floor(Date.now() / 1000));
  const nonce = params.nonce ?? `n_${crypto.randomUUID().replace(/-/g, '')}`;
  const bodyHashHex = await sha256Hex(params.rawBody);
  const canonical = buildDeviceSyncCanonicalMessage(
    params.method,
    params.path,
    tsSec,
    nonce,
    bodyHashHex,
  );
  const sigBuf = await crypto.subtle.sign(
    { name: 'ECDSA', hash: 'SHA-256' },
    params.keyMaterial.privateKey,
    new TextEncoder().encode(canonical),
  );
  return {
    Authorization: `Bearer ${params.deviceToken}`,
    'X-Device-Id': params.deviceId,
    'X-Sync-Timestamp': tsSec,
    'X-Sync-Nonce': nonce,
    'X-Sync-Signature': base64UrlEncode(new Uint8Array(sigBuf)),
    'Content-Type': 'application/json',
  };
}

async function applySqlFile(db: D1Database, filePath: string) {
  const sql = readFileSync(filePath, 'utf8');
  const statements = sql
    .split(';')
    .map((s) => s.trim())
    .filter((s) => s.length > 0 && !s.toUpperCase().startsWith('PRAGMA'));
  for (const stmt of statements) {
    await db.prepare(stmt).run();
  }
}

beforeAll(async () => {
  proxy = await getPlatformProxy<Env>({ persist: false });
  lifehubServiceToken = 'lh_svc_test_token_12345678901234567890';
  const serviceHash = await sha256Base64Url(lifehubServiceToken);
  const accessHash = await hashAccessKey(generateAccessKey());

  env = {
    ...proxy.env,
    ENVIRONMENT: 'development',
    AUTH_DEV_BYPASS_ENABLED: 'true',
    DEFAULT_TIMEZONE: 'Asia/Ho_Chi_Minh',
    ACCESS_KEY_HASH: accessHash,
    LIFEHUB_SERVICE_TOKEN_HASH: serviceHash,
    ALLOWED_ORIGINS: 'https://lifehub.hanpath.workers.dev',
    ASSETS: {
      fetch: async () => new Response('<html></html>', { status: 200 }),
    } as unknown as Fetcher,
  };

  await applySqlFile(env.DB, resolve(process.cwd(), 'migrations/0001_initial_schema.sql'));
  await applySqlFile(env.DB, resolve(process.cwd(), 'migrations/0002_v1_0_1_hardening.sql'));
  await applySqlFile(env.DB, resolve(process.cwd(), 'migrations/0003_v1_1_0_connection_actions.sql'));
});

afterAll(async () => {
  await proxy.dispose();
});

function extractCookiesAndCsrf(res: Response): { cookieHeader: string; csrfToken: string } {
  const hdrs = res.headers as unknown as { getSetCookie?: () => string[] };
  const rawList =
    typeof hdrs.getSetCookie === 'function'
      ? hdrs.getSetCookie()
      : (res.headers.get('Set-Cookie') ?? '').split(/,(?=\s*ac_)/);
  const pairs: string[] = [];
  let csrf = '';
  for (const raw of rawList) {
    const firstPart = raw.split(';')[0]?.trim() ?? '';
    if (!firstPart.includes('=')) continue;
    pairs.push(firstPart);
    if (firstPart.startsWith('ac_csrf=')) {
      csrf = decodeURIComponent(firstPart.slice('ac_csrf='.length));
    }
  }
  return { cookieHeader: pairs.join('; '), csrfToken: csrf };
}

describe('AI Cockpit Worker, Security, Sync & Performance Integration Suite (v1.1.0)', () => {
  let pairedDeviceId = '';
  let pairedDeviceToken = '';
  let deviceKey!: EcKeyMaterial;
  let ownerCookieHeader = '';
  let ownerCsrfToken = '';

  function authedHeaders(extra?: Record<string, string>): HeadersInit {
    return {
      Origin: 'http://127.0.0.1:8788',
      ...(ownerCookieHeader ? { Cookie: ownerCookieHeader } : {}),
      ...(ownerCsrfToken ? { 'X-CSRF-Token': ownerCsrfToken } : {}),
      ...extra,
    };
  }

  it('enforces fail-closed auth (401) on anonymous requests, rejects access-key (410), validates dev-login & CSRF', async () => {
    // Unauthenticated probes on all sensitive endpoints must fail closed (401)
    for (const [method, path, body] of [
      ['GET', '/api/v1/overview', undefined],
      ['GET', '/api/v1/accounts', undefined],
      ['POST', '/api/v1/accounts', JSON.stringify({ displayName: 'Anon' })],
      ['DELETE', '/api/v1/accounts/fake-1', undefined],
      ['GET', '/api/v1/export?format=csv&range=7d', undefined],
      ['GET', '/api/v1/history?range=7d', undefined],
      ['GET', '/api/v1/devices', undefined],
      ['POST', '/api/v1/devices/pair-code', '{}'],
      ['POST', '/api/v1/devices/commands', JSON.stringify({ commandType: 'connect_google_account' })],
      ['GET', '/api/v1/settings', undefined],
    ] as const) {
      const res = await worker.fetch(
        new Request(`http://127.0.0.1:8788${path}`, {
          method,
          headers: {
            Origin: 'http://127.0.0.1:8788',
            'Sec-Fetch-Site': 'same-origin',
            ...(body ? { 'Content-Type': 'application/json' } : {}),
          },
          ...(body ? { body } : {}),
        }),
        env,
      );
      expect(res.status, `${method} ${path} should reject anonymous caller`).toBe(401);
      expect(res.headers.get('X-Frame-Options')).toBe('DENY');
    }

    const statusRes = await worker.fetch(new Request('http://127.0.0.1:8788/api/v1/auth/status'), env);
    expect(statusRes.status).toBe(200);
    const statusJson = (await statusRes.json()) as {
      authenticated: boolean;
      accessKeyEnabled: boolean;
    };
    expect(statusJson.authenticated).toBe(false);
    expect(statusJson.accessKeyEnabled).toBe(false);

    const accessKeyDisabled = await worker.fetch(
      new Request('http://127.0.0.1:8788/api/v1/auth/access-key', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ accessKey: 'ac_test_key_should_be_disabled' }),
      }),
      env,
    );
    expect(accessKeyDisabled.status).toBe(410);

    const prodEnv: Env = { ...env, ENVIRONMENT: 'production', AUTH_DEV_BYPASS_ENABLED: 'false' };
    const devLoginProd = await worker.fetch(
      new Request('https://ai-cockpit.example.com/api/v1/auth/dev-login', { method: 'POST' }),
      prodEnv,
    );
    expect(devLoginProd.status).toBe(403);

    const devLoginOk = await worker.fetch(
      new Request('http://127.0.0.1:8788/api/v1/auth/dev-login', {
        method: 'POST',
        headers: { Origin: 'http://127.0.0.1:8788' },
      }),
      env,
    );
    expect(devLoginOk.status).toBe(200);
    const extracted = extractCookiesAndCsrf(devLoginOk);
    expect(extracted.cookieHeader).toContain('ac_session=');
    expect(extracted.csrfToken.length).toBeGreaterThan(10);
    ownerCookieHeader = extracted.cookieHeader;
    ownerCsrfToken = extracted.csrfToken;

    // Authenticated cookie mutation without X-CSRF-Token must fail with 403
    const missingCsrf = await worker.fetch(
      new Request('http://127.0.0.1:8788/api/v1/accounts', {
        method: 'POST',
        headers: {
          Origin: 'http://127.0.0.1:8788',
          Cookie: ownerCookieHeader,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ displayName: 'MissingCsrf' }),
      }),
      env,
    );
    expect(missingCsrf.status).toBe(403);

    const authedStatus = await worker.fetch(
      new Request('http://127.0.0.1:8788/api/v1/auth/status', { headers: authedHeaders() }),
      env,
    );
    const authedJson = (await authedStatus.json()) as { authenticated: boolean };
    expect(authedJson.authenticated).toBe(true);
  });

  it('blocks cross-origin mutations, invalid Bearer tokens, enforces LifeHub service token scope, and supports single-use SSO handoff', async () => {
    const crossOrigin = await worker.fetch(
      new Request('http://127.0.0.1:8788/api/v1/accounts', {
        method: 'POST',
        headers: {
          Origin: 'https://attacker.example',
          Cookie: ownerCookieHeader,
          'X-CSRF-Token': ownerCsrfToken,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ displayName: 'BlockedCrossOrigin' }),
      }),
      env,
    );
    expect(crossOrigin.status).toBe(403);

    const crossSiteFetch = await worker.fetch(
      new Request('http://127.0.0.1:8788/api/v1/accounts', {
        method: 'POST',
        headers: {
          'Sec-Fetch-Site': 'cross-site',
          Cookie: ownerCookieHeader,
          'X-CSRF-Token': ownerCsrfToken,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ displayName: 'BlockedCrossSite' }),
      }),
      env,
    );
    expect(crossSiteFetch.status).toBe(403);

    const invalidBearer = await worker.fetch(
      new Request('http://127.0.0.1:8788/api/v1/accounts', {
        method: 'GET',
        headers: {
          Authorization: 'Bearer invalid_service_token_12345678901234567890',
        },
      }),
      env,
    );
    expect(invalidBearer.status).toBe(401);

    // Service token scope enforcement: cannot access owner session management or browser pair endpoints
    const svcSessionsRes = await worker.fetch(
      new Request('http://127.0.0.1:8788/api/v1/auth/sessions', {
        method: 'GET',
        headers: { Authorization: `Bearer ${lifehubServiceToken}` },
      }),
      env,
    );
    expect(svcSessionsRes.status).toBe(403);

    const svcPairCreateRes = await worker.fetch(
      new Request('http://127.0.0.1:8788/api/v1/auth/pair/create', {
        method: 'POST',
        headers: { Authorization: `Bearer ${lifehubServiceToken}` },
      }),
      env,
    );
    expect(svcPairCreateRes.status).toBe(403);

    const svcAccountsRes = await worker.fetch(
      new Request('http://127.0.0.1:8788/api/v1/accounts', {
        method: 'GET',
        headers: { Authorization: `Bearer ${lifehubServiceToken}` },
      }),
      env,
    );
    expect(svcAccountsRes.status).toBe(200);

    // LifeHub service creates SSO handoff token
    const handoffCreate = await worker.fetch(
      new Request('http://127.0.0.1:8788/api/v1/auth/handoff/create', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${lifehubServiceToken}`,
          'Content-Type': 'application/json',
        },
        body: '{}',
      }),
      env,
    );
    expect(handoffCreate.status).toBe(200);
    const { token } = (await handoffCreate.json()) as { token: string };

    const redeemOk = await worker.fetch(
      new Request('http://127.0.0.1:8788/api/v1/auth/handoff/redeem', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ token }),
      }),
      env,
    );
    expect(redeemOk.status).toBe(200);

    // Replay handoff -> 401
    const redeemReplay = await worker.fetch(
      new Request('http://127.0.0.1:8788/api/v1/auth/handoff/redeem', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ token }),
      }),
      env,
    );
    expect(redeemReplay.status).toBe(401);
  });

  it('pairs with ECDSA P-256, rejects tampering/replay/skew/pair-code reuse, and authorizes only sync routes', async () => {
    deviceKey = await generateDeviceSigningKey();
    const pairCodeRes = await worker.fetch(
      new Request('http://127.0.0.1:8788/api/v1/devices/pair-code', {
        method: 'POST',
        headers: authedHeaders({ 'Content-Type': 'application/json' }),
        body: '{}',
      }),
      env,
    );
    expect(pairCodeRes.status).toBe(200);
    const { pairCode } = (await pairCodeRes.json()) as { pairCode: string };
    expect(pairCode).toMatch(/^WIN-[23456789ABCDEFGHJKMNPQRSTUVWXYZ]{5}-[23456789ABCDEFGHJKMNPQRSTUVWXYZ]{5}$/);

    const pairRes = await worker.fetch(
      new Request('http://127.0.0.1:8788/api/v1/devices/pair', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          pairCode,
          deviceName: 'WIN-TEST-PC',
          platform: 'windows',
          agentVersion: '1.0.1',
          agyCliVersion: '1.5.25',
          publicKeyJwk: deviceKey.publicKeyJwk,
        }),
      }),
      env,
    );
    expect(pairRes.status).toBe(201);
    const pairJson = (await pairRes.json()) as { deviceId: string; deviceToken: string };
    pairedDeviceId = pairJson.deviceId;
    pairedDeviceToken = pairJson.deviceToken;

    // Pairing code reuse must fail 401
    const pairReuseRes = await worker.fetch(
      new Request('http://127.0.0.1:8788/api/v1/devices/pair', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          pairCode,
          deviceName: 'WIN-ATTACK-PC',
          platform: 'windows',
          agentVersion: '1.0.1',
          publicKeyJwk: deviceKey.publicKeyJwk,
        }),
      }),
      env,
    );
    expect(pairReuseRes.status).toBe(401);

    // Device token cannot access owner account mutation endpoints
    const unauthAcct = await worker.fetch(
      new Request('http://127.0.0.1:8788/api/v1/accounts', {
        method: 'POST',
        headers: { Authorization: `Bearer ${pairedDeviceToken}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ displayName: 'UnauthorizedByDevice' }),
      }),
      env,
    );
    expect(unauthAcct.status).toBe(401);

    const nowSec = String(Math.floor(Date.now() / 1000));
    const nonce = 'nonce_unique_ingest_123456';
    const ingestPayload = {
      agentVersion: '1.0.1',
      agyCliVersion: '1.5.25',
      syncedAt: new Date().toISOString(),
      accounts: [
        {
          externalIdentityKey: 'acp:fixture-paid-1',
          displayName: 'Fixture Paid 1',
          shareEmailToCloud: false,
          connectionStatus: 'connected',
          rawAgyUsage: {
            status: 'SUCCESS',
            command: {
              name: 'usage',
              data: {
                groups: [
                  {
                    name: 'Gemini Models',
                    description: 'Models within this group: Gemini 4 Neon, Gemini 4 Hydrogen',
                    buckets: [
                      {
                        id: 'gemini-weekly',
                        name: 'Weekly Limit Remaining',
                        window: 'weekly',
                        remaining_fraction: 0.42,
                        reset_time: '2026-12-10T19:39:31Z',
                      },
                      {
                        id: 'gemini-5h',
                        name: 'Five Hour Limit Remaining',
                        window: '5h',
                        remaining_fraction: 0.15,
                        reset_time: '2026-12-05T13:36:30Z',
                      },
                    ],
                  },
                ],
              },
            },
          },
          rawAgyCredits: {
            status: 'SUCCESS',
            num_turns: 0,
            usage: { total_tokens: 0 },
            command: { name: 'credits', data: { remaining_credits: 50 } },
          },
        },
      ],
    };
    const rawBody = JSON.stringify(ingestPayload);
    const signedHdrs = await signDeviceRequest({
      method: 'POST',
      path: '/api/v1/sync/ingest',
      deviceId: pairedDeviceId,
      deviceToken: pairedDeviceToken,
      keyMaterial: deviceKey,
      rawBody,
      nonce,
      tsSec: nowSec,
    });

    // Request tampering detection: send modified body with valid headers/signature -> 401
    const tamperedBody = JSON.stringify({ ...ingestPayload, agyCliVersion: '9.9.9-tampered' });
    const tamperHeaders = await signDeviceRequest({
      method: 'POST',
      path: '/api/v1/sync/ingest',
      deviceId: pairedDeviceId,
      deviceToken: pairedDeviceToken,
      keyMaterial: deviceKey,
      rawBody,
      nonce: 'nonce_tamper_check_12345',
      tsSec: nowSec,
    });
    const tamperRes = await worker.fetch(
      new Request('http://127.0.0.1:8788/api/v1/sync/ingest', {
        method: 'POST',
        headers: tamperHeaders,
        body: tamperedBody,
      }),
      env,
    );
    expect(tamperRes.status).toBe(401);

    // Valid signed ingest -> 200
    const ingestRes = await worker.fetch(
      new Request('http://127.0.0.1:8788/api/v1/sync/ingest', {
        method: 'POST',
        headers: signedHdrs,
        body: rawBody,
      }),
      env,
    );
    expect(ingestRes.status).toBe(200);

    // Replay same nonce -> 409 REPLAY_DETECTED
    const replayRes = await worker.fetch(
      new Request('http://127.0.0.1:8788/api/v1/sync/ingest', {
        method: 'POST',
        headers: signedHdrs,
        body: rawBody,
      }),
      env,
    );
    expect(replayRes.status).toBe(409);

    // Stale timestamp -> 401
    const staleHeaders = await signDeviceRequest({
      method: 'POST',
      path: '/api/v1/sync/ingest',
      deviceId: pairedDeviceId,
      deviceToken: pairedDeviceToken,
      keyMaterial: deviceKey,
      rawBody,
      nonce: 'nonce_unique_stale_999999',
      tsSec: String(Math.floor(Date.now() / 1000) - 900),
    });
    const staleRes = await worker.fetch(
      new Request('http://127.0.0.1:8788/api/v1/sync/ingest', {
        method: 'POST',
        headers: staleHeaders,
        body: rawBody,
      }),
      env,
    );
    expect(staleRes.status).toBe(401);
  });

  it('enforces email privacy, legacy identity migration, out-of-order guard, bucket pruning, soft-delete tombstones & disconnect', async () => {
    // 1. Create a legacy account in D1 simulating pre-v1.0.1 agy-email key + snapshot
    const legacyAccountId = crypto.randomUUID();
    const nowIso = new Date().toISOString();
    await env.DB.prepare(
      `INSERT INTO ai_accounts (id, external_identity_key, email, share_email_to_cloud, display_name, plan_tier, plan_source, connection_status, created_at, updated_at)
       VALUES (?, ?, ?, 1, 'Legacy Private Account', 'ultra', 'user_declared', 'connected', ?, ?)`,
    )
      .bind(legacyAccountId, 'agy-email:old-legacy@example.invalid', 'old-legacy@example.invalid', nowIso, nowIso)
      .run();

    await env.DB.prepare(
      `INSERT INTO quota_groups (id, account_id, provider_id, quota_category, group_key, group_name, bucket_id, bucket_name, window_type, remaining_percent, data_source, fetched_at)
       VALUES (?, ?, 'antigravity-cli', 'antigravity_quota', 'obsolete-group', 'Obsolete', 'old-bucket', 'Old Bucket', '5h', 50, 'live_cli', ?)`,
    )
      .bind(crypto.randomUUID(), legacyAccountId, '2026-12-05T09:00:00Z')
      .run();

    // User toggles share_email_to_cloud = false on web -> must immediately wipe email column
    const patchPrivacyRes = await worker.fetch(
      new Request(`http://127.0.0.1:8788/api/v1/accounts/${legacyAccountId}`, {
        method: 'PATCH',
        headers: authedHeaders({ 'Content-Type': 'application/json' }),
        body: JSON.stringify({
          shareEmailToCloud: false,
          displayName: 'Renamed On Web',
        }),
      }),
      env,
    );
    expect(patchPrivacyRes.status).toBe(200);
    const patchedJson = (await patchPrivacyRes.json()) as {
      account: { email: string | null; shareEmailToCloud: boolean; planTier: string };
    };
    expect(patchedJson.account.email).toBeNull();
    expect(patchedJson.account.shareEmailToCloud).toBe(false);

    // Companion migrates to opaque acp: identity while reporting previousExternalIdentityKey
    const newerTime = '2026-12-05T11:00:00Z';
    const migrateBody = JSON.stringify({
      agentVersion: '1.0.1',
      syncedAt: newerTime,
      accounts: [
        {
          externalIdentityKey: 'acp:migrated-uuid-1',
          previousExternalIdentityKey: 'agy-email:old-legacy@example.invalid',
          displayName: 'Companion Old Name Ignored',
          email: null,
          shareEmailToCloud: false,
          inferredPlanTier: 'paid',
          connectionStatus: 'connected',
          errorMessage: 'Warning involving old-legacy@example.invalid must be redacted',
          quotas: [
            {
              providerId: 'antigravity-cli',
              quotaCategory: 'antigravity_quota',
              groupKey: 'gemini-models',
              groupName: 'Gemini Models',
              bucketId: 'gemini-5h',
              bucketName: 'Five Hour Limit Remaining',
              windowType: '5h',
              modelNames: ['Gemini 4 Neon'],
              remainingPercent: 72,
              unit: 'percent',
              resetAtUtc: '2026-12-05T16:00:00Z',
              availabilityStatus: 'available',
              dataSource: 'live_cli',
              fetchedAt: newerTime,
              rawDescription: 'Contact old-legacy@example.invalid',
            },
          ],
        },
      ],
    });
    const migRes = await worker.fetch(
      new Request('http://127.0.0.1:8788/api/v1/sync/ingest', {
        method: 'POST',
        headers: await signDeviceRequest({
          method: 'POST',
          path: '/api/v1/sync/ingest',
          deviceId: pairedDeviceId,
          deviceToken: pairedDeviceToken,
          keyMaterial: deviceKey,
          rawBody: migrateBody,
        }),
        body: migrateBody,
      }),
      env,
    );
    expect(migRes.status).toBe(200);
    const migSummary = (await migRes.json()) as {
      summary: { migratedIdentityKeys: number };
    };
    expect(migSummary.summary.migratedIdentityKeys).toBe(1);

    // Verify same accountId retained, planTier user_declared ('ultra') preserved, web displayName preserved, no email leaked, obsolete bucket pruned
    const afterMigRes = await worker.fetch(
      new Request(`http://127.0.0.1:8788/api/v1/accounts/${legacyAccountId}`, {
        headers: authedHeaders(),
      }),
      env,
    );
    expect(afterMigRes.status).toBe(200);
    const afterMig = (await afterMigRes.json()) as {
      account: {
        externalIdentityKey: string;
        displayName: string;
        email: string | null;
        planTier: string;
        lastErrorMessage: string | null;
        quotaGroups: Array<{ bucketId: string; remainingPercent: number; rawDescription: string }>;
      };
    };
    expect(afterMig.account.externalIdentityKey).toBe('acp:migrated-uuid-1');
    expect(afterMig.account.displayName).toBe('Renamed On Web');
    expect(afterMig.account.email).toBeNull();
    expect(afterMig.account.planTier).toBe('ultra');
    expect(afterMig.account.lastErrorMessage).not.toContain('old-legacy@example.invalid');
    expect(afterMig.account.quotaGroups).toHaveLength(1);
    expect(afterMig.account.quotaGroups[0]?.bucketId).toBe('gemini-5h');
    expect(afterMig.account.quotaGroups[0]?.rawDescription).not.toContain('old-legacy@example.invalid');

    // Out-of-order stale report (10:00 < 11:00) must be ignored without overwriting 72%
    const staleOrderBody = JSON.stringify({
      agentVersion: '1.0.1',
      syncedAt: '2026-12-05T10:00:00Z',
      accounts: [
        {
          externalIdentityKey: 'acp:migrated-uuid-1',
          displayName: 'Renamed On Web',
          connectionStatus: 'error',
          errorCode: 'STALE_ERR',
          quotas: [
            {
              providerId: 'antigravity-cli',
              quotaCategory: 'antigravity_quota',
              groupKey: 'gemini-models',
              groupName: 'Gemini Models',
              bucketId: 'gemini-5h',
              bucketName: 'Five Hour Limit Remaining',
              windowType: '5h',
              modelNames: ['Gemini 4 Neon'],
              remainingPercent: 5,
              unit: 'percent',
              availabilityStatus: 'critical',
              dataSource: 'live_cli',
              fetchedAt: '2026-12-05T10:00:00Z',
              rawDescription: '',
            },
          ],
        },
      ],
    });
    const staleOrderRes = await worker.fetch(
      new Request('http://127.0.0.1:8788/api/v1/sync/ingest', {
        method: 'POST',
        headers: await signDeviceRequest({
          method: 'POST',
          path: '/api/v1/sync/ingest',
          deviceId: pairedDeviceId,
          deviceToken: pairedDeviceToken,
          keyMaterial: deviceKey,
          rawBody: staleOrderBody,
        }),
        body: staleOrderBody,
      }),
      env,
    );
    expect(staleOrderRes.status).toBe(200);
    const staleJson = (await staleOrderRes.json()) as {
      summary: { ignoredStaleReports: number };
    };
    expect(staleJson.summary.ignoredStaleReports).toBeGreaterThanOrEqual(1);

    // Companion disconnect preserves history on Web
    const discBody = JSON.stringify({ externalIdentityKeys: ['acp:migrated-uuid-1'] });
    const discRes = await worker.fetch(
      new Request('http://127.0.0.1:8788/api/v1/sync/disconnect', {
        method: 'POST',
        headers: await signDeviceRequest({
          method: 'POST',
          path: '/api/v1/sync/disconnect',
          deviceId: pairedDeviceId,
          deviceToken: pairedDeviceToken,
          keyMaterial: deviceKey,
          rawBody: discBody,
        }),
        body: discBody,
      }),
      env,
    );
    expect(discRes.status).toBe(200);

    // Soft-delete on web -> Companion sync skips it cleanly (no resurrection) -> Restore -> Permanent purge tombstone
    const softDel = await worker.fetch(
      new Request(`http://127.0.0.1:8788/api/v1/accounts/${legacyAccountId}`, {
        method: 'DELETE',
        headers: authedHeaders(),
      }),
      env,
    );
    expect(softDel.status).toBe(200);

    const syncAfterSoftDel = await worker.fetch(
      new Request('http://127.0.0.1:8788/api/v1/sync/ingest', {
        method: 'POST',
        headers: await signDeviceRequest({
          method: 'POST',
          path: '/api/v1/sync/ingest',
          deviceId: pairedDeviceId,
          deviceToken: pairedDeviceToken,
          keyMaterial: deviceKey,
          rawBody: migrateBody,
        }),
        body: migrateBody,
      }),
      env,
    );
    const softDelSyncJson = (await syncAfterSoftDel.json()) as {
      summary: { skippedDeletedAccounts: number };
      deletedIdentityKeys: string[];
    };
    expect(softDelSyncJson.summary.skippedDeletedAccounts).toBe(1);
    expect(softDelSyncJson.deletedIdentityKeys).toContain('acp:migrated-uuid-1');

    const restoreRes = await worker.fetch(
      new Request(`http://127.0.0.1:8788/api/v1/accounts/${legacyAccountId}/restore`, {
        method: 'POST',
        headers: authedHeaders({ 'Content-Type': 'application/json' }),
        body: '{}',
      }),
      env,
    );
    expect(restoreRes.status).toBe(200);

    const purgeRes = await worker.fetch(
      new Request(`http://127.0.0.1:8788/api/v1/accounts/${legacyAccountId}?permanent=true`, {
        method: 'DELETE',
        headers: authedHeaders(),
      }),
      env,
    );
    expect(purgeRes.status).toBe(200);
  });

  it('supports concurrent sync requests, device token rotation, scaling across 1..20 accounts, CSV export & device revocation', async () => {
    // Concurrent heartbeat + token rotation check
    const [hb1, hb2] = await Promise.all([
      worker.fetch(
        new Request('http://127.0.0.1:8788/api/v1/sync/heartbeat', {
          method: 'POST',
          headers: await signDeviceRequest({
            method: 'POST',
            path: '/api/v1/sync/heartbeat',
            deviceId: pairedDeviceId,
            deviceToken: pairedDeviceToken,
            keyMaterial: deviceKey,
            rawBody: '{}',
          }),
          body: '{}',
        }),
        env,
      ),
      worker.fetch(
        new Request('http://127.0.0.1:8788/api/v1/sync/heartbeat', {
          method: 'POST',
          headers: await signDeviceRequest({
            method: 'POST',
            path: '/api/v1/sync/heartbeat',
            deviceId: pairedDeviceId,
            deviceToken: pairedDeviceToken,
            keyMaterial: deviceKey,
            rawBody: '{}',
          }),
          body: '{}',
        }),
        env,
      ),
    ]);
    expect(hb1.status).toBe(200);
    expect(hb2.status).toBe(200);

    // Rotate device token + keypair
    const nextKey = await generateDeviceSigningKey();
    const rotBody = JSON.stringify({ publicKeyJwk: nextKey.publicKeyJwk });
    const rotRes = await worker.fetch(
      new Request('http://127.0.0.1:8788/api/v1/devices/self/rotate-token', {
        method: 'POST',
        headers: await signDeviceRequest({
          method: 'POST',
          path: '/api/v1/devices/self/rotate-token',
          deviceId: pairedDeviceId,
          deviceToken: pairedDeviceToken,
          keyMaterial: deviceKey,
          rawBody: rotBody,
        }),
        body: rotBody,
      }),
      env,
    );
    expect(rotRes.status).toBe(200);
    const oldTokenAttempt = await worker.fetch(
      new Request('http://127.0.0.1:8788/api/v1/sync/heartbeat', {
        method: 'POST',
        headers: await signDeviceRequest({
          method: 'POST',
          path: '/api/v1/sync/heartbeat',
          deviceId: pairedDeviceId,
          deviceToken: pairedDeviceToken,
          keyMaterial: deviceKey,
          rawBody: '{}',
        }),
        body: '{}',
      }),
      env,
    );
    expect(oldTokenAttempt.status).toBe(401);

    const rotJson = (await rotRes.json()) as { deviceToken: string };
    pairedDeviceToken = rotJson.deviceToken;
    deviceKey = nextKey;

    const scales = [1, 5, 10, 20];
    const timings: Record<number, number> = {};

    for (const count of scales) {
      const accounts = Array.from({ length: count }, (_, i) => ({
        externalIdentityKey: `acp:perf-${count}-${i}`,
        displayName: `Perf Fixture ${count}-${i}`,
        shareEmailToCloud: false,
        inferredPlanTier: i % 2 === 0 ? ('paid' as const) : ('free' as const),
        connectionStatus: i % 5 === 0 ? ('needs_reauth' as const) : ('connected' as const),
        quotas: [
          {
            providerId: 'antigravity-cli',
            quotaCategory: 'antigravity_quota' as const,
            groupKey: 'gemini-models',
            groupName: 'Gemini Models',
            bucketId: 'gemini-5h',
            bucketName: 'Five Hour Limit Remaining',
            windowType: '5h' as const,
            modelNames: ['Gemini 4 Neon'],
            remainingPercent: (i * 11 + 25) % 100,
            unit: 'percent' as const,
            resetAtUtc: '2026-12-05T15:00:00Z',
            availabilityStatus: 'available' as const,
            dataSource: 'live_cli' as const,
            fetchedAt: new Date().toISOString(),
            rawDescription: '',
          },
        ],
      }));

      const t0 = performance.now();
      const scaleBody = JSON.stringify({
        agentVersion: '1.0.1',
        syncedAt: new Date().toISOString(),
        accounts,
      });
      const res = await worker.fetch(
        new Request('http://127.0.0.1:8788/api/v1/sync/ingest', {
          method: 'POST',
          headers: await signDeviceRequest({
            method: 'POST',
            path: '/api/v1/sync/ingest',
            deviceId: pairedDeviceId,
            deviceToken: pairedDeviceToken,
            keyMaterial: deviceKey,
            rawBody: scaleBody,
          }),
          body: scaleBody,
        }),
        env,
      );
      expect(res.status).toBe(200);

      const listRes = await worker.fetch(
        new Request('http://127.0.0.1:8788/api/v1/accounts', { headers: authedHeaders() }),
        env,
      );
      expect(listRes.status).toBe(200);
      timings[count] = Math.round(performance.now() - t0);
    }

    expect(Object.keys(timings)).toHaveLength(4);

    // Export CSV check
    const csvRes = await worker.fetch(
      new Request('http://127.0.0.1:8788/api/v1/export?format=csv&range=7d', {
        headers: authedHeaders(),
      }),
      env,
    );
    expect(csvRes.status).toBe(200);
    const csvText = await csvRes.text();
    expect(csvText).toContain('capturedAt,accountId,accountName');

    // Retention tick runs cleanly
    const retention = await runRetentionAndHealthTick(env, {
      nowMs: Date.now() + 200 * 60_000,
    });
    expect(retention.markedOfflineDevices).toBeGreaterThanOrEqual(1);

    // Revoke device -> subsequent sync returns 401
    const revokeRes = await worker.fetch(
      new Request(`http://127.0.0.1:8788/api/v1/devices/${encodeURIComponent(pairedDeviceId)}`, {
        method: 'DELETE',
        headers: authedHeaders(),
      }),
      env,
    );
    expect(revokeRes.status).toBe(200);

    const postRevokeSync = await worker.fetch(
      new Request('http://127.0.0.1:8788/api/v1/sync/heartbeat', {
        method: 'POST',
        headers: await signDeviceRequest({
          method: 'POST',
          path: '/api/v1/sync/heartbeat',
          deviceId: pairedDeviceId,
          deviceToken: pairedDeviceToken,
          keyMaterial: deviceKey,
          rawBody: '{}',
        }),
        body: '{}',
      }),
      env,
    );
    expect(postRevokeSync.status).toBe(401);
  }, 25_000);

  it('handles v1.1.0 command queue (409 offline -> pair -> poll -> status), provider_verified plan & switched_away cache preservation', async () => {
    await env.DB.prepare("UPDATE sync_devices SET status = 'revoked'").run();
    // All previous devices are offline/revoked -> 409 COMPANION_OFFLINE
    const offlineCmd = await worker.fetch(
      new Request('http://127.0.0.1:8788/api/v1/devices/commands', {
        method: 'POST',
        headers: authedHeaders({ 'Content-Type': 'application/json' }),
        body: JSON.stringify({ commandType: 'connect_google_account' }),
      }),
      env,
    );
    expect(offlineCmd.status).toBe(409);

    // Pair fresh v1.1.0 device
    const v11Key = await generateDeviceSigningKey();
    const pcRes = await worker.fetch(
      new Request('http://127.0.0.1:8788/api/v1/devices/pair-code', {
        method: 'POST',
        headers: authedHeaders({ 'Content-Type': 'application/json' }),
        body: '{}',
      }),
      env,
    );
    const { pairCode } = (await pcRes.json()) as { pairCode: string };
    const pairRes = await worker.fetch(
      new Request('http://127.0.0.1:8788/api/v1/devices/pair', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          pairCode,
          deviceName: 'WIN-V11-PC',
          platform: 'windows',
          agentVersion: '1.1.0',
          agyCliVersion: '1.5.25',
          publicKeyJwk: v11Key.publicKeyJwk,
        }),
      }),
      env,
    );
    expect(pairRes.status).toBe(201);
    const { deviceId: dId, deviceToken: dTok } = (await pairRes.json()) as {
      deviceId: string;
      deviceToken: string;
    };

    // LifeHub service token can also enqueue a remote connect command
    const createCmd = await worker.fetch(
      new Request('http://127.0.0.1:8788/api/v1/devices/commands', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${lifehubServiceToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ commandType: 'connect_google_account' }),
      }),
      env,
    );
    expect(createCmd.status).toBe(201);
    const createdJson = (await createCmd.json()) as {
      command: { id: string; status: string; commandType: string };
    };
    expect(createdJson.command.status).toBe('pending');

    // Companion polls and receives command
    const pollRes = await worker.fetch(
      new Request('http://127.0.0.1:8788/api/v1/sync/poll-commands', {
        method: 'POST',
        headers: await signDeviceRequest({
          method: 'POST',
          path: '/api/v1/sync/poll-commands',
          deviceId: dId,
          deviceToken: dTok,
          keyMaterial: v11Key,
          rawBody: '{}',
        }),
        body: '{}',
      }),
      env,
    );
    expect(pollRes.status).toBe(200);
    const pollJson = (await pollRes.json()) as { command: { id: string } | null };
    expect(pollJson.command?.id).toBe(createdJson.command.id);

    // Companion updates status -> completed
    const cmdStatusBody = JSON.stringify({
      commandId: createdJson.command.id,
      status: 'completed',
      statusMessage: 'Đã kết nối Google thành công',
      resultEmail: 'verified.ultra@example.invalid',
      resultPlanTier: 'ultra',
    });
    const updStatusRes = await worker.fetch(
      new Request('http://127.0.0.1:8788/api/v1/sync/command-status', {
        method: 'POST',
        headers: await signDeviceRequest({
          method: 'POST',
          path: '/api/v1/sync/command-status',
          deviceId: dId,
          deviceToken: dTok,
          keyMaterial: v11Key,
          rawBody: cmdStatusBody,
        }),
        body: cmdStatusBody,
      }),
      env,
    );
    expect(updStatusRes.status).toBe(200);

    const getCmdRes = await worker.fetch(
      new Request(`http://127.0.0.1:8788/api/v1/devices/commands/${createdJson.command.id}`, {
        headers: authedHeaders(),
      }),
      env,
    );
    expect(getCmdRes.status).toBe(200);
    const getCmdJson = (await getCmdRes.json()) as {
      command: { status: string; resultEmail: string | null; resultPlanTier: string | null };
    };
    expect(getCmdJson.command.status).toBe('completed');
    expect(getCmdJson.command.resultEmail).toBe('verified.ultra@example.invalid');
    expect(getCmdJson.command.resultPlanTier).toBe('ultra');

    // Sync #1: provider_verified Ultra with 84% quota
    const t1 = '2026-12-06T10:00:00Z';
    const ingest1 = JSON.stringify({
      agentVersion: '1.1.0',
      syncedAt: t1,
      accounts: [
        {
          externalIdentityKey: 'acp:g-verified-1',
          displayName: 'Ultra Verified',
          email: 'verified.ultra@example.invalid',
          shareEmailToCloud: true,
          inferredPlanTier: 'ultra',
          planSource: 'provider_verified',
          connectionStatus: 'connected',
          quotas: [
            {
              providerId: 'antigravity-cli',
              quotaCategory: 'antigravity_quota',
              groupKey: 'gemini-models',
              groupName: 'Gemini Models',
              bucketId: 'gemini-5h',
              bucketName: 'Five Hour Limit Remaining',
              windowType: '5h',
              modelNames: ['Gemini 4'],
              remainingPercent: 84,
              unit: 'percent',
              resetAtUtc: '2026-12-06T15:00:00Z',
              availabilityStatus: 'available',
              dataSource: 'live_cli',
              fetchedAt: t1,
              rawDescription: '',
            },
          ],
        },
      ],
    });
    const ing1Res = await worker.fetch(
      new Request('http://127.0.0.1:8788/api/v1/sync/ingest', {
        method: 'POST',
        headers: await signDeviceRequest({
          method: 'POST',
          path: '/api/v1/sync/ingest',
          deviceId: dId,
          deviceToken: dTok,
          keyMaterial: v11Key,
          rawBody: ingest1,
        }),
        body: ingest1,
      }),
      env,
    );
    expect(ing1Res.status).toBe(200);

    // Sync #2: OS Keyring switched to another account -> acp:g-verified-1 becomes switched_away, preserving 84% & t1
    const t2 = '2026-12-06T10:15:00Z';
    const ingest2 = JSON.stringify({
      agentVersion: '1.1.0',
      syncedAt: t2,
      accounts: [
        {
          externalIdentityKey: 'acp:g-verified-1',
          displayName: 'Ultra Verified',
          email: 'verified.ultra@example.invalid',
          shareEmailToCloud: true,
          inferredPlanTier: 'ultra',
          planSource: 'provider_verified',
          connectionStatus: 'switched_away',
          quotas: [],
        },
      ],
    });
    const ing2Res = await worker.fetch(
      new Request('http://127.0.0.1:8788/api/v1/sync/ingest', {
        method: 'POST',
        headers: await signDeviceRequest({
          method: 'POST',
          path: '/api/v1/sync/ingest',
          deviceId: dId,
          deviceToken: dTok,
          keyMaterial: v11Key,
          rawBody: ingest2,
        }),
        body: ingest2,
      }),
      env,
    );
    expect(ing2Res.status).toBe(200);

    const listAfterSwitch = await worker.fetch(
      new Request('http://127.0.0.1:8788/api/v1/accounts', { headers: authedHeaders() }),
      env,
    );
    const listJson = (await listAfterSwitch.json()) as {
      accounts: Array<{
        externalIdentityKey: string;
        planTier: string;
        planSource: string;
        connectionStatus: string;
        lastSyncedAt: string | null;
        quotaGroups: Array<{ remainingPercent: number | null }>;
      }>;
    };
    const switchedAcc = listJson.accounts.find((a) => a.externalIdentityKey === 'acp:g-verified-1');
    expect(switchedAcc).toBeDefined();
    expect(switchedAcc!.planTier).toBe('ultra');
    expect(switchedAcc!.planSource).toBe('provider_verified');
    expect(switchedAcc!.connectionStatus).toBe('switched_away');
    expect(switchedAcc!.lastSyncedAt).toBe(t1);
    expect(switchedAcc!.quotaGroups[0]?.remainingPercent).toBe(84);
  }, 15_000);

  it('supports internal Service Binding SSO handoff end-to-end, rejects expired/replayed tokens & sends HMAC webhook via env.LIFEHUB', async () => {
    // Unauthorized handoff/create over internal host -> 401
    const unauthCreate = await worker.fetch(
      new Request('https://ai-cockpit.internal/api/v1/auth/handoff/create', {
        method: 'POST',
        headers: { Authorization: 'Bearer wrong_token_12345678901234567890', 'Content-Type': 'application/json' },
        body: '{}',
      }),
      env,
    );
    expect(unauthCreate.status).toBe(401);

    // Valid service token via Service Binding URL https://ai-cockpit.internal
    const okCreate = await worker.fetch(
      new Request('https://ai-cockpit.internal/api/v1/auth/handoff/create', {
        method: 'POST',
        headers: { Authorization: `Bearer ${lifehubServiceToken}`, 'Content-Type': 'application/json' },
        body: '{}',
      }),
      env,
    );
    expect(okCreate.status).toBe(200);
    const { token, handoffPath } = (await okCreate.json()) as { token: string; handoffPath: string };
    expect(handoffPath).toBe(`/auth/handoff?token=${encodeURIComponent(token)}`);

    // Redeem over public HTTPS URL -> sets HttpOnly + Secure + SameSite=Lax cookies
    const redeemRes = await worker.fetch(
      new Request('https://ai-cockpit.hanpath.workers.dev/api/v1/auth/handoff/redeem', {
        method: 'POST',
        headers: { Origin: 'https://ai-cockpit.hanpath.workers.dev', 'Content-Type': 'application/json' },
        body: JSON.stringify({ token }),
      }),
      env,
    );
    expect(redeemRes.status).toBe(200);
    const setCookies = redeemRes.headers.getSetCookie?.() ?? [];
    expect(setCookies.some((c) => c.startsWith('ac_session=') && c.includes('HttpOnly') && c.includes('Secure') && c.includes('SameSite=Lax'))).toBe(true);

    const extracted = extractCookiesAndCsrf(redeemRes);
    const ssoHeaders: Record<string, string> = {
      Origin: 'https://ai-cockpit.hanpath.workers.dev',
      Cookie: extracted.cookieHeader,
      'X-CSRF-Token': extracted.csrfToken,
      'Content-Type': 'application/json',
    };

    // Replay rejected -> 401
    const replayRes = await worker.fetch(
      new Request('https://ai-cockpit.hanpath.workers.dev/api/v1/auth/handoff/redeem', {
        method: 'POST',
        headers: { Origin: 'https://ai-cockpit.hanpath.workers.dev', 'Content-Type': 'application/json' },
        body: JSON.stringify({ token }),
      }),
      env,
    );
    expect(replayRes.status).toBe(401);

    // Expired handoff token rejected -> 401
    const expiredRaw = 'expired_handoff_token_fixture_1234567890';
    const expiredHash = await sha256Base64Url(expiredRaw);
    await env.DB.prepare(
      `INSERT INTO auth_handoff_tokens (id, token_hash, source_system, expires_at, created_at)
       VALUES (?, ?, 'lifehub', '2020-01-01T00:00:00.000Z', '2020-01-01T00:00:00.000Z')`,
    )
      .bind(crypto.randomUUID(), expiredHash)
      .run();
    const expiredRes = await worker.fetch(
      new Request('https://ai-cockpit.hanpath.workers.dev/api/v1/auth/handoff/redeem', {
        method: 'POST',
        headers: { Origin: 'https://ai-cockpit.hanpath.workers.dev', 'Content-Type': 'application/json' },
        body: JSON.stringify({ token: expiredRaw }),
      }),
      env,
    );
    expect(expiredRes.status).toBe(401);

    // Verify SSO session accesses overview, accounts, pair-code & commands
    const ovRes = await worker.fetch(
      new Request('https://ai-cockpit.hanpath.workers.dev/api/v1/overview', { headers: ssoHeaders }),
      env,
    );
    expect(ovRes.status).toBe(200);
    const accRes = await worker.fetch(
      new Request('https://ai-cockpit.hanpath.workers.dev/api/v1/accounts', { headers: ssoHeaders }),
      env,
    );
    expect(accRes.status).toBe(200);
    const pairRes = await worker.fetch(
      new Request('https://ai-cockpit.hanpath.workers.dev/api/v1/devices/pair-code', {
        method: 'POST',
        headers: ssoHeaders,
        body: '{}',
      }),
      env,
    );
    expect(pairRes.status).toBe(200);
    const cmdRes = await worker.fetch(
      new Request('https://ai-cockpit.hanpath.workers.dev/api/v1/devices/commands', {
        method: 'POST',
        headers: ssoHeaders,
        body: JSON.stringify({ commandType: 'connect_google_account' }),
      }),
      env,
    );
    expect(cmdRes.status).toBe(201);

    // Reverse webhook dispatch prefers env.LIFEHUB Service Binding when configured
    const webhookCalls: Array<{ url: string; sig: string | null; evtId: string | null }> = [];
    const boundEnv: Env = {
      ...env,
      LIFEHUB_WEBHOOK_URL: 'https://lifehub.hanpath.workers.dev/api/ai-cockpit/webhook/alert',
      LIFEHUB_WEBHOOK_SECRET: 'test_wh_secret_123456',
      LIFEHUB: {
        fetch: async (input: RequestInfo | URL, init?: RequestInit) => {
          const req = input instanceof Request ? input : new Request(input, init);
          webhookCalls.push({
            url: req.url,
            sig: req.headers.get('X-AI-Cockpit-Signature'),
            evtId: req.headers.get('X-AI-Cockpit-Event-Id'),
          });
          return new Response(JSON.stringify({ ok: true }), { status: 200 });
        },
      } as unknown as Fetcher,
    };
    const sent = await dispatchAlertToLifehub(boundEnv, {
      id: 'evt-sb-1',
      accountId: 'acc-1',
      alertType: 'low_20',
      title: 'Cảnh báo',
      body: 'Còn 15%',
      createdAt: '2026-12-06T12:00:00Z',
    });
    expect(sent).toBe(true);
    expect(webhookCalls[0]?.url).toBe('https://lifehub.internal/api/ai-cockpit/webhook/alert');
    expect(webhookCalls[0]?.evtId).toBe('evt-sb-1');
    expect((webhookCalls[0]?.sig ?? '').length).toBeGreaterThanOrEqual(32);
  }, 15_000);
});
