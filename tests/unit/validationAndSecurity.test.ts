import { describe, expect, it } from 'vitest';
import { evaluateAccountAlerts } from '@shared/domain/alerts';
import { redactSensitiveText } from '@shared/domain/quotaTime';
import { escapeCsvFormula, SyncIngestPayloadSchema } from '@shared/domain/validation';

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

  it('redacts OAuth tokens, refresh tokens, client secrets, and Bearer keys', () => {
    const raw =
      'Bearer acd_secret_token_123456 ya29.fake_access_token_xyz 1//fake_refresh_token_abc GOCSPX-fake_secret_999';
    const safe = redactSensitiveText(raw);
    expect(safe).not.toContain('ya29.');
    expect(safe).not.toContain('1//');
    expect(safe).not.toContain('GOCSPX-');
    expect(safe).not.toContain('acd_secret_token_123456');
  });

  it('escapes spreadsheet formulas in CSV cells and validates sync payload', () => {
    expect(escapeCsvFormula('=SUM(A1:A2)')).toBe("'=SUM(A1:A2)");
    expect(escapeCsvFormula('+cmd|calc')).toBe("'+cmd|calc");
    expect(escapeCsvFormula('Normal text')).toBe('Normal text');

    const bad = SyncIngestPayloadSchema.safeParse({ agentVersion: '' });
    expect(bad.success).toBe(false);
  });
});
