import type { AiAccount, AlertEvent, OverviewSummary, OwnerSettings, SyncDevice } from '../shared/domain/types';

export interface LifeHubAdapterConfig {
  baseUrl: string;
  serviceToken: string;
  fetchFn?: typeof fetch;
  timeoutMs?: number;
}

export interface LifeHubOverviewPayload {
  overview: OverviewSummary;
  settings: OwnerSettings;
  recentAlerts: AlertEvent[];
  accounts: AiAccount[];
  devices: SyncDevice[];
}

export class AiCockpitAdapterError extends Error {
  status: number;
  code: string;

  constructor(status: number, code: string, message: string) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

export class AiCockpitClient {
  private readonly baseUrl: string;
  private readonly serviceToken: string;
  private readonly fetchFn: typeof fetch;
  private readonly timeoutMs: number;

  constructor(config: LifeHubAdapterConfig) {
    this.baseUrl = config.baseUrl.replace(/\/+$/, '');
    this.serviceToken = config.serviceToken.trim();
    this.fetchFn = config.fetchFn ?? fetch;
    this.timeoutMs = config.timeoutMs ?? 5000;
  }

  async request<T>(path: string, init?: RequestInit & { json?: unknown }): Promise<T> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.timeoutMs);
    const headers = new Headers(init?.headers);
    headers.set('Authorization', `Bearer ${this.serviceToken}`);
    if (init?.json !== undefined) {
      headers.set('Content-Type', 'application/json');
    }

    try {
      const res = await this.fetchFn(`${this.baseUrl}${path}`, {
        ...init,
        headers,
        body: init?.json !== undefined ? JSON.stringify(init.json) : (init?.body ?? null),
        signal: controller.signal,
      });

      if (!res.ok) {
        const errBody = (await res.json().catch(() => null)) as {
          error?: { code?: string; message?: string };
        } | null;
        throw new AiCockpitAdapterError(
          res.status,
          errBody?.error?.code ?? 'UPSTREAM_ERROR',
          errBody?.error?.message ?? `AI Cockpit trả lỗi (${res.status})`,
        );
      }

      return (await res.json()) as T;
    } finally {
      clearTimeout(timer);
    }
  }

  async getSnapshot(): Promise<LifeHubOverviewPayload> {
    const [overviewRes, accountsRes, devicesRes] = await Promise.all([
      this.request<{ overview: OverviewSummary; settings: OwnerSettings; recentAlerts: AlertEvent[] }>(
        '/api/v1/overview',
      ),
      this.request<{ accounts: AiAccount[] }>('/api/v1/accounts'),
      this.request<{ devices: SyncDevice[] }>('/api/v1/devices'),
    ]);

    return {
      overview: overviewRes.overview,
      settings: overviewRes.settings,
      recentAlerts: overviewRes.recentAlerts,
      accounts: accountsRes.accounts,
      devices: devicesRes.devices,
    };
  }

  async createSsoHandoff(): Promise<{ token: string; url: string; expiresAt: string }> {
    const res = await this.request<{ token: string; handoffPath: string; expiresAt: string }>(
      '/api/v1/auth/handoff/create',
      { method: 'POST', json: {} },
    );
    return {
      token: res.token,
      url: `${this.baseUrl}${res.handoffPath}`,
      expiresAt: res.expiresAt,
    };
  }
}
