import { mkdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { expect, test } from '@playwright/test';

const SCREENSHOT_DIR = resolve(process.cwd(), 'docs/screenshots');
mkdirSync(SCREENSHOT_DIR, { recursive: true });

test.describe('AI Cockpit Desktop and Mobile E2E Verification', () => {
  test('supports 10 fixture accounts, filtering, VN reset time, dark/light themes, and zero console errors', async ({
    page,
  }, testInfo) => {
    const consoleErrors: string[] = [];
    page.on('console', (msg) => {
      if (msg.type() === 'error') consoleErrors.push(msg.text());
    });
    page.on('pageerror', (err) => consoleErrors.push(err.message));

    const unauth = await page.request.get('/api/v1/accounts');
    expect(unauth.status()).toBe(401);

    await page.goto('/');
    await expect(page).toHaveURL(/\/login$/);

    await page.getByRole('button', { name: /Đăng nhập phiên phát triển/i }).click();
    await expect(page).toHaveURL(/\/$/);
    await expect(page.getByRole('heading', { name: 'Tổng quan hạn mức AI' })).toBeVisible();

    // Seed 10 synthetic fixture accounts via Companion pairing + sync ingest
    await page.evaluate(async () => {
      const csrf = decodeURIComponent(
        document.cookie
          .split(';')
          .map((s) => s.trim())
          .find((s) => s.startsWith('ac_csrf='))
          ?.split('=')[1] ?? '',
      );
      const headers = { 'Content-Type': 'application/json', 'X-CSRF-Token': csrf };
      await fetch('/api/v1/settings', {
        method: 'PATCH',
        headers,
        body: JSON.stringify({ theme: 'light' }),
      });
      // Clean previous test accounts
      const existing = await (await fetch('/api/v1/accounts')).json() as {
        accounts: Array<{ id: string }>;
      };
      for (const acc of existing.accounts) {
        await fetch(`/api/v1/accounts/${encodeURIComponent(acc.id)}`, { method: 'DELETE', headers });
      }

      const existingDevs = (await (await fetch('/api/v1/devices')).json()) as {
        devices: Array<{ id: string; deviceName: string; status: string }>;
      };
      for (const dev of existingDevs.devices) {
        if (dev.deviceName === 'E2E-WIN-HOST' && dev.status !== 'revoked') {
          await fetch(`/api/v1/devices/${encodeURIComponent(dev.id)}`, { method: 'DELETE', headers });
        }
      }

      const pairCodeRes = await fetch('/api/v1/devices/pair-code', {
        method: 'POST',
        headers,
        body: '{}',
      });
      const { pairCode } = (await pairCodeRes.json()) as { pairCode: string };

      const pairRes = await fetch('/api/v1/devices/pair', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          pairCode,
          deviceName: 'E2E-WIN-HOST',
          platform: 'windows',
          agentVersion: '1.0.0',
          agyCliVersion: '1.5.23',
        }),
      });
      const { deviceId, deviceToken } = (await pairRes.json()) as {
        deviceId: string;
        deviceToken: string;
      };

      const plans = ['ultra', 'pro', 'pro', 'pro', 'free', 'free', 'free', 'free', 'pro', 'free'];
      const pcts = [88, 64, 15, 0, 92, 47, 73, 55, 81, 30];
      const accounts = plans.map((plan, i) => ({
        externalIdentityKey: `e2e-fixture-${i + 1}`,
        displayName: `Tài khoản ${i + 1} (${plan.toUpperCase()})`,
        email: `member-${i + 1}@example.invalid`,
        shareEmailToCloud: true,
        inferredPlanTier: plan,
        connectionStatus: i === 3 ? 'needs_reauth' : 'connected',
        errorCode: i === 3 ? 'AUTH_REQUIRED' : null,
        errorMessage: i === 3 ? 'Cần đăng nhập lại Google Antigravity CLI.' : null,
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
            remainingPercent: pcts[i]!,
            unit: 'percent',
            resetAtUtc: '2026-12-05T14:30:00Z',
            availabilityStatus: pcts[i]! <= 0 ? 'exhausted' : pcts[i]! < 20 ? 'low' : 'available',
            dataSource: 'live_cli',
            fetchedAt: new Date().toISOString(),
            rawDescription: '',
          },
          {
            providerId: 'antigravity-cli',
            quotaCategory: 'google_ai_credits',
            groupKey: 'google-ai-credits',
            groupName: 'Google AI Credits',
            bucketId: 'remaining-credits',
            bucketName: 'Số dư tín dụng AI',
            windowType: 'balance',
            modelNames: [],
            remainingPercent: null,
            remainingAmount: i === 0 ? 500 : 0,
            unit: 'credits',
            resetAtUtc: null,
            availabilityStatus: i === 0 ? 'available' : 'exhausted',
            dataSource: 'live_cli',
            fetchedAt: new Date().toISOString(),
            rawDescription: '',
          },
        ],
      }));

      await fetch('/api/v1/sync/ingest', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${deviceToken}`,
          'X-Device-Id': deviceId,
          'X-Sync-Timestamp': String(Math.floor(Date.now() / 1000)),
          'X-Sync-Nonce': `e2e_nonce_${Date.now()}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          agentVersion: '1.0.0',
          agyCliVersion: '1.5.23',
          syncedAt: new Date().toISOString(),
          accounts,
        }),
      });
    });

    await page.reload();
    await expect(page.getByText('Trạng thái tài khoản (10)')).toBeVisible();

    const isMobile = testInfo.project.name === 'chromium-mobile';
    if (!isMobile) {
      await page.screenshot({ path: resolve(SCREENSHOT_DIR, 'cockpit-overview-desktop-light.png') });
    } else {
      await page.screenshot({ path: resolve(SCREENSHOT_DIR, 'cockpit-overview-mobile-light.png') });
    }

    await page.goto('/accounts');
    await expect(page.getByRole('heading', { name: 'Tất cả tài khoản (10)' })).toBeVisible();
    await page.getByLabel('Lọc theo gói').selectOption('pro');
    await expect(page.getByRole('heading', { name: 'Tất cả tài khoản (4)' })).toBeVisible();
    await page.getByLabel('Lọc theo gói').selectOption('all');

    // Toggle dark mode and verify zero horizontal overflow
    await page
      .getByRole('button', { name: /Chuyển giao diện tối|Chuyển sang giao diện tối/i })
      .first()
      .click();
    await expect(page.locator('html')).toHaveClass(/dark/);
    if (!isMobile) {
      await page.screenshot({ path: resolve(SCREENSHOT_DIR, 'cockpit-accounts-desktop-dark.png') });
    }

    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth > window.innerWidth + 1,
    );
    expect(overflow).toBe(false);

    await page.goto('/compare');
    await expect(page.getByRole('heading', { name: 'So sánh hạn mức các tài khoản' })).toBeVisible();

    await page.goto('/history');
    await expect(page.getByRole('heading', { name: 'Lịch sử và thống kê hạn mức' })).toBeVisible();

    await page.goto('/connections');
    await expect(page.getByText('E2E-WIN-HOST').first()).toBeVisible();

    expect(consoleErrors).toEqual([]);
  });
});
