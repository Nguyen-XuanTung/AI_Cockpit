import { mkdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { expect, test } from '@playwright/test';

const SCREENSHOT_DIR = resolve(process.cwd(), 'docs/screenshots');
mkdirSync(SCREENSHOT_DIR, { recursive: true });

const REQUIRED_VIEWPORTS = [
  { width: 375, height: 812, label: 'mobile-375' },
  { width: 390, height: 844, label: 'mobile-390' },
  { width: 768, height: 1024, label: 'tablet-768' },
  { width: 1366, height: 768, label: 'laptop-1366' },
  { width: 1920, height: 1080, label: 'desktop-1920' },
];

test.describe('AI Cockpit v1.1.0 Multi-Viewport, Scale & Visual Verification', () => {
  test('verifies 0/1/5/10/20 accounts, 5 viewports, light/dark modes, connect modal, past-reset copy, disabled status & restore', async ({
    page,
  }, testInfo) => {
    const consoleErrors: string[] = [];
    page.on('pageerror', (err) => consoleErrors.push(err.message));
    page.on('console', (msg) => {
      if (msg.type() === 'error') consoleErrors.push(msg.text());
    });

    await page.goto('/login');
    await page.getByRole('button', { name: 'Đăng nhập phiên phát triển (localhost)' }).click();
    await expect(page).toHaveURL(/\/$/);
    await expect(page.getByRole('heading', { name: 'Tổng quan hạn mức AI' })).toBeVisible();

    const runKeyPrefix = `acp:e2e-${testInfo.project.name}-${Date.now()}`;

    // Clean any leftover accounts & verify 0-account state
    await page.evaluate(async () => {
      const m = /(?:^|;\s*)ac_csrf=([^;]+)/.exec(document.cookie);
      const csrf = m ? decodeURIComponent(m[1]!) : '';
      const headers = { 'Content-Type': 'application/json', 'X-CSRF-Token': csrf };
      await fetch('/api/v1/settings', {
        method: 'PATCH',
        headers,
        body: JSON.stringify({ theme: 'light' }),
      });
      const existing = (await (await fetch('/api/v1/accounts?includeDeleted=true')).json()) as {
        accounts: Array<{ id: string }>;
        deletedAccounts?: Array<{ id: string }>;
      };
      for (const acc of [...existing.accounts, ...(existing.deletedAccounts ?? [])]) {
        await fetch(`/api/v1/accounts/${encodeURIComponent(acc.id)}?permanent=true`, {
          method: 'DELETE',
          headers,
        });
      }
      const existingDevs = (await (await fetch('/api/v1/devices')).json()) as {
        devices: Array<{ id: string; deviceName: string; status: string }>;
      };
      for (const dev of existingDevs.devices) {
        if (dev.deviceName === 'E2E-WIN-HOST' && dev.status !== 'revoked') {
          await fetch(`/api/v1/devices/${encodeURIComponent(dev.id)}`, { method: 'DELETE', headers });
        }
      }
    });

    await page.reload();
    await expect(page.getByText('Chưa có tài khoản nào được thêm.')).toBeVisible();

    // Verify Connect Google modal offline onboarding state before pairing
    await page.getByRole('button', { name: 'Thêm tài khoản Google' }).first().click();
    await expect(page.getByText(/Cần ghép nối Windows Companion/i)).toBeVisible();
    await page.getByRole('button', { name: 'Đóng' }).click();

    // Pair with ECDSA P-256 and ingest scales: 1 -> 5 -> 10 -> 20 accounts
    const pairResult = await page.evaluate(async () => {
      const m = /(?:^|;\s*)ac_csrf=([^;]+)/.exec(document.cookie);
      const csrf = m ? decodeURIComponent(m[1]!) : '';
      const pairCodeRes = await fetch('/api/v1/devices/pair-code', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': csrf },
        body: '{}',
      });
      const { pairCode } = (await pairCodeRes.json()) as { pairCode: string };

      const keyPair = await crypto.subtle.generateKey(
        { name: 'ECDSA', namedCurve: 'P-256' },
        true,
        ['sign', 'verify'],
      );
      const pubJwk = (await crypto.subtle.exportKey('jwk', keyPair.publicKey)) as {
        kty: string;
        crv: string;
        x: string;
        y: string;
      };
      const privJwk = await crypto.subtle.exportKey('jwk', keyPair.privateKey);

      const pairRes = await fetch('/api/v1/devices/pair', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          pairCode,
          deviceName: 'E2E-WIN-HOST',
          platform: 'windows',
          agentVersion: '1.1.0',
          agyCliVersion: '1.5.25',
          publicKeyJwk: { kty: 'EC', crv: 'P-256', x: pubJwk.x, y: pubJwk.y },
        }),
      });
      const { deviceId, deviceToken } = (await pairRes.json()) as {
        deviceId: string;
        deviceToken: string;
      };
      return { pairCode, deviceId, deviceToken, privJwk };
    });

    expect(pairResult.pairCode).toMatch(/^WIN-[A-Z0-9]{5}-[A-Z0-9]{5}$/);

    // Helper inside browser to signed-ingest N fixture accounts
    async function seedAccounts(count: number) {
      await page.evaluate(
        async ({ count: n, prefix, deviceId, deviceToken, privJwk }) => {
          function b64uEnc(bytes: Uint8Array): string {
            let s = '';
            for (let i = 0; i < bytes.length; i += 1) s += String.fromCharCode(bytes[i]!);
            return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
          }
          async function shaHex(txt: string): Promise<string> {
            const d = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(txt));
            return [...new Uint8Array(d)].map((b) => b.toString(16).padStart(2, '0')).join('');
          }

          const privKey = await crypto.subtle.importKey(
            'jwk',
            privJwk,
            { name: 'ECDSA', namedCurve: 'P-256' },
            false,
            ['sign'],
          );

          const plans = ['paid', 'paid', 'free', 'unknown', 'pro'] as const;
          const pcts = [88, 0, 15, null, 64] as const;
          const nowIso = new Date().toISOString();
          const accounts = Array.from({ length: n }, (_, i) => {
            const plan = plans[i % plans.length]!;
            const pct = pcts[i % pcts.length]!;
            const isPastReset = i === 0;
            const isDisabled = i === 3;
            return {
              externalIdentityKey: `${prefix}-${i + 1}`,
              displayName: `Tài khoản ${i + 1}`,
              shareEmailToCloud: false,
              inferredPlanTier: plan,
              connectionStatus: i === 2 ? 'needs_reauth' : 'connected',
              errorCode: i === 2 ? 'AUTH_REQUIRED' : null,
              errorMessage: i === 2 ? 'Cần đăng nhập lại Google Antigravity CLI.' : null,
              quotas: [
                {
                  providerId: 'antigravity-cli',
                  quotaCategory: 'antigravity_quota',
                  groupKey: 'gemini-models',
                  groupName: 'Gemini Models',
                  bucketId: 'gemini-5h',
                  bucketName: 'Five Hour Limit Remaining',
                  windowType: '5h',
                  modelNames: ['Gemini 4 Neon', 'Gemini 4 Hydrogen'],
                  remainingPercent: pct,
                  unit: pct === null ? 'unknown' : 'percent',
                  resetAtUtc: isPastReset ? '2026-12-01T00:00:00Z' : '2026-12-10T14:30:00Z',
                  availabilityStatus: isDisabled
                    ? 'disabled'
                    : pct === null
                      ? 'unknown'
                      : pct <= 0
                        ? 'exhausted'
                        : pct < 20
                          ? 'low'
                          : 'available',
                  dataSource: 'live_cli',
                  fetchedAt: nowIso,
                  rawDescription: '',
                },
              ],
            };
          });

          const rawBody = JSON.stringify({
            agentVersion: '1.1.0',
            agyCliVersion: '1.5.25',
            syncedAt: nowIso,
            accounts,
          });
          const ts = String(Math.floor(Date.now() / 1000));
          const nonce = `e2e_${n}_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
          const canonical = `v1\nPOST\n/api/v1/sync/ingest\n${ts}\n${nonce}\n${await shaHex(rawBody)}`;
          const sigBuf = await crypto.subtle.sign(
            { name: 'ECDSA', hash: 'SHA-256' },
            privKey,
            new TextEncoder().encode(canonical),
          );

          const res = await fetch('/api/v1/sync/ingest', {
            method: 'POST',
            headers: {
              Authorization: `Bearer ${deviceToken}`,
              'X-Device-Id': deviceId,
              'X-Sync-Timestamp': ts,
              'X-Sync-Nonce': nonce,
              'X-Sync-Signature': b64uEnc(new Uint8Array(sigBuf)),
              'Content-Type': 'application/json',
            },
            body: rawBody,
          });
          if (!res.ok) {
            throw new Error(`Sync ingest failed with ${res.status}`);
          }
        },
        {
          count,
          prefix: runKeyPrefix,
          deviceId: pairResult.deviceId,
          deviceToken: pairResult.deviceToken,
          privJwk: pairResult.privJwk,
        },
      );
    }

    for (const scale of [1, 5, 10, 20]) {
      await seedAccounts(scale);
      await page.reload();
      await expect(page.getByText(`Trạng thái tài khoản (${scale})`)).toBeVisible();
    }

    // Verify Connect Google modal online state after pairing
    await page.getByRole('button', { name: 'Thêm tài khoản Google' }).first().click();
    await expect(page.getByText('Windows Companion đang trực tuyến')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Mở đăng nhập Google trên trình duyệt' })).toBeVisible();
    await page.getByRole('button', { name: 'Hủy' }).click();

    await expect(page.getByText('Đã qua mốc reset (chờ đồng bộ mới)').first()).toBeVisible();
    await expect(page.getByText('Tạm vô hiệu hóa').first()).toBeVisible();

    const isPrimaryDesktopProject = testInfo.project.name === 'chromium-desktop';

    // Sweep all 5 required viewports on Light Mode first, then Dark Mode on key views
    if (isPrimaryDesktopProject) {
      for (const vp of REQUIRED_VIEWPORTS) {
        await page.setViewportSize({ width: vp.width, height: vp.height });
        await page.goto('/accounts');
        await expect(page.getByRole('heading', { name: 'Tất cả tài khoản (20)' })).toBeVisible();
        const overflow = await page.evaluate(
          () => document.documentElement.scrollWidth > window.innerWidth + 1,
        );
        expect(overflow, `Overflow on light ${vp.label}`).toBe(false);
        if (vp.label === 'mobile-390' || vp.label === 'desktop-1920') {
          await page.goto('/');
          await expect(page.getByText('Trạng thái tài khoản (20)')).toBeVisible();
          await page.screenshot({
            path: resolve(
              SCREENSHOT_DIR,
              vp.label === 'mobile-390'
                ? 'cockpit-overview-mobile-light.png'
                : 'cockpit-overview-desktop-light.png',
            ),
          });
        }
      }

      // Restore desktop viewport, filter paid tier, test soft-delete & restore
      await page.setViewportSize({ width: 1366, height: 768 });
      await page.goto('/accounts');
      await page.getByLabel('Lọc theo gói').selectOption('paid');
      await expect(page.getByRole('heading', { name: 'Tất cả tài khoản (8)' })).toBeVisible();
      await page.getByLabel('Lọc theo gói').selectOption('all');

      await page.getByRole('button', { name: 'Xóa Tài khoản 1' }).first().click();
      await expect(page.getByRole('heading', { name: 'Tất cả tài khoản (19)' })).toBeVisible();
      await page.getByRole('button', { name: 'Tài khoản đã xóa' }).click();
      await page.getByRole('button', { name: 'Khôi phục' }).first().click();
      await expect(page.getByRole('heading', { name: 'Tất cả tài khoản (20)' })).toBeVisible();

      // Switch to dark mode and re-check viewports
      await page
        .getByRole('button', { name: /Chuyển giao diện tối|Chuyển sang giao diện tối/i })
        .first()
        .click();
      await expect(page.locator('html')).toHaveClass(/dark/);
      await page.screenshot({ path: resolve(SCREENSHOT_DIR, 'cockpit-accounts-desktop-dark.png') });

      for (const vp of REQUIRED_VIEWPORTS) {
        await page.setViewportSize({ width: vp.width, height: vp.height });
        const overflow = await page.evaluate(
          () => document.documentElement.scrollWidth > window.innerWidth + 1,
        );
        expect(overflow, `Overflow on dark ${vp.label}`).toBe(false);
      }
    } else {
      await page.goto('/accounts');
      await expect(page.getByRole('heading', { name: 'Tất cả tài khoản (20)' })).toBeVisible();
      const overflow = await page.evaluate(
        () => document.documentElement.scrollWidth > window.innerWidth + 1,
      );
      expect(overflow).toBe(false);
    }

    await page.goto('/connections');
    await expect(page.getByText('E2E-WIN-HOST').first()).toBeVisible();
    await page.getByRole('button', { name: 'Tạo mã ghép nối' }).click();
    await expect(page.getByRole('button', { name: 'Sao chép mã ghép nối' })).toBeVisible();

    expect(consoleErrors).toEqual([]);
  });
});
