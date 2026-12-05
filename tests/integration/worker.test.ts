import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { getPlatformProxy } from 'wrangler';
import { runRetentionAndHealthTick } from '../../src/worker/application/retentionService';
import type { Env } from '../../src/worker/env';
import worker from '../../src/worker/index';
import { generateAccessKey, hashAccessKey } from '../../src/worker/infrastructure/accessKey';
import { sha256Base64Url } from '../../src/worker/infrastructure/hmac';

let proxy: Awaited<ReturnType<typeof getPlatformProxy<Env>>>;
let env: Env;
let lifehubServiceToken = '';

function extractCookies(res: Response): Record<string, string> {
  const cookies: Record<string, string> = {};
  const setCookie = res.headers.getSetCookie
    ? res.headers.getSetCookie()
    : [res.headers.get('Set-Cookie') ?? ''].filter(Boolean);
  for (const line of setCookie) {
    const pair = line.split(';')[0] ?? '';
    const eq = pair.indexOf('=');
    if (eq > 0) {
      cookies[pair.slice(0, eq).trim()] = decodeURIComponent(pair.slice(eq + 1).trim());
    }
  }
  return cookies;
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
});

afterAll(async () => {
  await proxy.dispose();
});

describe('AI Cockpit Worker, Security, Sync & Performance Integration Suite', () => {
  let sessionCookie = '';
  let csrfToken = '';
  let pairedDeviceId = '';
  let pairedDeviceToken = '';

  function authedHeaders(extra?: Record<string, string>): HeadersInit {
    return {
      Cookie: `ac_session=${sessionCookie}; ac_csrf=${csrfToken}`,
      'X-CSRF-Token': csrfToken,
      Origin: 'http://127.0.0.1:8788',
      ...extra,
    };
  }

  it('fails closed on unauthenticated routes and blocks dev-login in production', async () => {
    const unauth = await worker.fetch(new Request('http://127.0.0.1:8788/api/v1/accounts'), env);
    expect(unauth.status).toBe(401);
    expect(unauth.headers.get('X-Frame-Options')).toBe('DENY');

    const prodEnv: Env = { ...env, ENVIRONMENT: 'production', AUTH_DEV_BYPASS_ENABLED: 'false' };
    const devLoginProd = await worker.fetch(
      new Request('https://ai-cockpit.example.com/api/v1/auth/dev-login', { method: 'POST' }),
      prodEnv,
    );
    expect(devLoginProd.status).toBe(403);
  });

  it('authenticates via dev-login, enforces CSRF, and supports single-use LifeHub SSO handoff', async () => {
    const loginRes = await worker.fetch(
      new Request('http://127.0.0.1:8788/api/v1/auth/dev-login', { method: 'POST' }),
      env,
    );
    expect(loginRes.status).toBe(200);
    const cookies = extractCookies(loginRes);
    sessionCookie = cookies['ac_session']!;
    csrfToken = cookies['ac_csrf']!;

    const noCsrf = await worker.fetch(
      new Request('http://127.0.0.1:8788/api/v1/accounts', {
        method: 'POST',
        headers: {
          Cookie: `ac_session=${sessionCookie}; ac_csrf=${csrfToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ displayName: 'BlockedNoCsrf' }),
      }),
      env,
    );
    expect(noCsrf.status).toBe(403);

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

  it('pairs a Windows companion device, enforces anti-replay nonces, and ingests quota snapshots', async () => {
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

    const pairRes = await worker.fetch(
      new Request('http://127.0.0.1:8788/api/v1/devices/pair', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          pairCode,
          deviceName: 'WIN-TEST-PC',
          platform: 'windows',
          agentVersion: '1.0.0',
          agyCliVersion: '1.5.23',
        }),
      }),
      env,
    );
    expect(pairRes.status).toBe(201);
    const pairJson = (await pairRes.json()) as { deviceId: string; deviceToken: string };
    pairedDeviceId = pairJson.deviceId;
    pairedDeviceToken = pairJson.deviceToken;

    const nowSec = String(Math.floor(Date.now() / 1000));
    const nonce = 'nonce_unique_ingest_123456';
    const ingestPayload = {
      agentVersion: '1.0.0',
      agyCliVersion: '1.5.23',
      syncedAt: new Date().toISOString(),
      accounts: [
        {
          externalIdentityKey: 'fixture:ultra-1',
          displayName: 'Fixture Ultra 1',
          email: 'ultra-1@example.invalid',
          shareEmailToCloud: true,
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
            command: { name: 'credits', data: { remaining_credits: 50 } },
          },
        },
      ],
    };

    const ingestRes = await worker.fetch(
      new Request('http://127.0.0.1:8788/api/v1/sync/ingest', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${pairedDeviceToken}`,
          'X-Device-Id': pairedDeviceId,
          'X-Sync-Timestamp': nowSec,
          'X-Sync-Nonce': nonce,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(ingestPayload),
      }),
      env,
    );
    expect(ingestRes.status).toBe(200);

    // Replay same nonce -> 409 REPLAY_DETECTED
    const replayRes = await worker.fetch(
      new Request('http://127.0.0.1:8788/api/v1/sync/ingest', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${pairedDeviceToken}`,
          'X-Device-Id': pairedDeviceId,
          'X-Sync-Timestamp': nowSec,
          'X-Sync-Nonce': nonce,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(ingestPayload),
      }),
      env,
    );
    expect(replayRes.status).toBe(409);

    // Stale timestamp -> 401
    const staleRes = await worker.fetch(
      new Request('http://127.0.0.1:8788/api/v1/sync/ingest', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${pairedDeviceToken}`,
          'X-Device-Id': pairedDeviceId,
          'X-Sync-Timestamp': String(Math.floor(Date.now() / 1000) - 900),
          'X-Sync-Nonce': 'nonce_unique_stale_999999',
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(ingestPayload),
      }),
      env,
    );
    expect(staleRes.status).toBe(401);
  });

  it('scales cleanly across 1, 5, 10, and 20 fixture accounts and supports CSV export + device revocation', async () => {
    const scales = [1, 5, 10, 20];
    const timings: Record<number, number> = {};

    for (const count of scales) {
      const accounts = Array.from({ length: count }, (_, i) => ({
        externalIdentityKey: `perf-acc-${count}-${i}`,
        displayName: `Perf Fixture ${count}-${i}`,
        shareEmailToCloud: false,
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
      const res = await worker.fetch(
        new Request('http://127.0.0.1:8788/api/v1/sync/ingest', {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${pairedDeviceToken}`,
            'X-Device-Id': pairedDeviceId,
            'X-Sync-Timestamp': String(Math.floor(Date.now() / 1000)),
            'X-Sync-Nonce': `perf_nonce_${count}_${Date.now()}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            agentVersion: '1.0.0',
            syncedAt: new Date().toISOString(),
            accounts,
          }),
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
        headers: {
          Authorization: `Bearer ${pairedDeviceToken}`,
          'X-Device-Id': pairedDeviceId,
          'X-Sync-Timestamp': String(Math.floor(Date.now() / 1000)),
          'X-Sync-Nonce': `after_revoke_${Date.now()}`,
          'Content-Type': 'application/json',
        },
        body: '{}',
      }),
      env,
    );
    expect(postRevokeSync.status).toBe(401);
  });
});
