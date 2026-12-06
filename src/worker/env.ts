export interface Env {
  ASSETS: Fetcher;
  DB: D1Database;
  ENVIRONMENT?: string;
  DEFAULT_TIMEZONE?: string;
  AUTH_DEV_BYPASS_ENABLED?: string;
  ACCESS_KEY_HASH?: string;
  GOOGLE_CLIENT_ID?: string;
  OWNER_EMAIL?: string;
  LIFEHUB?: Fetcher;
  LIFEHUB_APP_URL?: string;
  LIFEHUB_SERVICE_TOKEN_HASH?: string;
  LIFEHUB_WEBHOOK_URL?: string;
  LIFEHUB_WEBHOOK_SECRET?: string;
  ALLOWED_ORIGINS?: string;
}

export interface AuthPrincipal {
  kind: 'session' | 'lifehub_service';
  sessionId?: string;
}
