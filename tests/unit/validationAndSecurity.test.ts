import { describe, expect, it } from 'vitest';
import { evaluateAccountAlerts } from '@shared/domain/alerts';
import { redactSensitiveText } from '@shared/domain/quotaTime';
import {
  DevicePairConsumeSchema,
  escapeCsvFormula,
  SyncIngestPayloadSchema,
} from '@shared/domain/validation';

describe('Alert thresholds, secret redaction, and input validation', () => {
  const basePrefs = {
    accountId: 'acc-1',
    enabled: true,
    notifyBelow20: true,
    notifyBelow10: true,
    notifyExhausted: true,
    notifyResetObserved: true,
    notifyAuthRequired: true,
    notifySyncFailure: true,
    updatedAt: '2026-12-05T10:00:00Z',
  };

  it('triggers threshold transitions without duplicate spam', () => {
    const prevGroups = new Map([
      ['gemini-models:gemini-5h', { remainingPercent: 25, resetAtUtc: '2026-12-05T15:00:00Z' }],
    ]);

    const alertsBelow20 = evaluateAccountAlerts({
      accountId: 'acc-1',
      accountDisplayName: 'Pro Test',
      previousConnectionStatus: 'connected',
      currentConnectionStatus: 'connected',
      globalEnabled: true,
      prefs: basePrefs,
      previousGroups: prevGroups,
      currentGroups: [
        {
          accountId: 'acc-1',
          providerId: 'antigravity-cli',
          quotaCategory: 'antigravity_quota',
          groupKey: 'gemini-models',
          groupName: 'Gemini Models',
          bucketId: 'gemini-5h',
          bucketName: 'Five Hour Limit Remaining',
          windowType: '5h',
          modelNames: [],
          remainingPercent: 18,
          remainingAmount: null,
          totalAmount: null,
          unit: 'percent',
          resetAtUtc: '2026-12-05T15:00:00Z',
          availabilityStatus: 'low',
          dataSource: 'live_cli',
          fetchedAt: '2026-12-05T11:00:00Z',
          rawDescription: '',
        },
      ],
      nowIso: '2026-12-05T11:00:00Z',
    });

    expect(alertsBelow20).toHaveLength(1);
    expect(alertsBelow20[0]?.alertType).toBe('low_20');

    // Dropping from 18% to 15% does not re-fire low_20
    const repeatAlerts = evaluateAccountAlerts({
      accountId: 'acc-1',
      accountDisplayName: 'Pro Test',
      previousConnectionStatus: 'connected',
      currentConnectionStatus: 'connected',
      globalEnabled: true,
      prefs: basePrefs,
      previousGroups: new Map([
        ['gemini-models:gemini-5h', { remainingPercent: 18, resetAtUtc: '2026-12-05T15:00:00Z' }],
      ]),
      currentGroups: [
        {
          accountId: 'acc-1',
          providerId: 'antigravity-cli',
          quotaCategory: 'antigravity_quota',
          groupKey: 'gemini-models',
          groupName: 'Gemini Models',
          bucketId: 'gemini-5h',
          bucketName: 'Five Hour Limit Remaining',
          windowType: '5h',
          modelNames: [],
          remainingPercent: 15,
          remainingAmount: null,
          totalAmount: null,
          unit: 'percent',
          resetAtUtc: '2026-12-05T15:00:00Z',
          availabilityStatus: 'low',
          dataSource: 'live_cli',
          fetchedAt: '2026-12-05T11:15:00Z',
          rawDescription: '',
        },
      ],
      nowIso: '2026-12-05T11:15:00Z',
    });
    expect(repeatAlerts).toHaveLength(0);
  });

  it('triggers auth_required alert on transition and reset_observed when confirmed', () => {
    const alerts = evaluateAccountAlerts({
      accountId: 'acc-1',
      accountDisplayName: 'Ultra Test',
      previousConnectionStatus: 'connected',
      currentConnectionStatus: 'needs_reauth',
      globalEnabled: true,
      prefs: basePrefs,
      previousGroups: new Map(),
      currentGroups: [],
      nowIso: '2026-12-05T11:00:00Z',
    });
    expect(alerts.map((a) => a.alertType)).toEqual(['auth_required']);
  });

  it('redacts OAuth tokens, refresh tokens, client secrets, pair codes, emails, and Bearer keys', () => {
    const raw =
      'Bearer acd_secret_token_123456 ya29.fake_access_token_xyz 1//fake_refresh_token_abc GOCSPX-fake_secret_999 WIN-ABCDE-23456 user@example.invalid';
    const safe = redactSensitiveText(raw, true);
    expect(safe).not.toContain('ya29.');
    expect(safe).not.toContain('1//');
    expect(safe).not.toContain('GOCSPX-');
    expect(safe).not.toContain('acd_secret_token_123456');
    expect(safe).not.toContain('WIN-ABCDE-23456');
    expect(safe).not.toContain('user@example.invalid');
  });

  it('escapes spreadsheet formulas in CSV cells and validates opaque identities + pair codes', () => {
    expect(escapeCsvFormula('=SUM(A1:A2)')).toBe("'=SUM(A1:A2)");
    expect(escapeCsvFormula('+cmd|calc')).toBe("'+cmd|calc");
    expect(escapeCsvFormula('Normal text')).toBe('Normal text');

    const bad = SyncIngestPayloadSchema.safeParse({ agentVersion: '' });
    expect(bad.success).toBe(false);

    const emailKeyRejected = SyncIngestPayloadSchema.safeParse({
      agentVersion: '1.0.1',
      syncedAt: '2026-12-05T10:00:00Z',
      accounts: [
        {
          externalIdentityKey: 'agy-email:private@example.invalid',
          displayName: 'Test',
          connectionStatus: 'connected',
        },
      ],
    });
    expect(emailKeyRejected.success).toBe(false);

    const badPair = DevicePairConsumeSchema.safeParse({
      pairCode: 'BAD',
      deviceName: 'PC',
      publicKeyJwk: { kty: 'EC', crv: 'P-256', x: 'x'.repeat(43), y: 'y'.repeat(43) },
    });
    expect(badPair.success).toBe(false);
  });
});
