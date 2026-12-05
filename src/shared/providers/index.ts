import { antigravityCliProvider } from './antigravityCliProvider';
import { geminiApiProvider } from './geminiApiProvider';
import { manualQuotaProvider } from './manualQuotaProvider';
import type { QuotaProviderAdapter } from './types';

export * from './types';
export * from './antigravityCliProvider';
export * from './manualQuotaProvider';
export * from './geminiApiProvider';

const PROVIDERS: readonly QuotaProviderAdapter[] = [
  antigravityCliProvider,
  manualQuotaProvider,
  geminiApiProvider,
];

export function getQuotaProvider(providerId: string): QuotaProviderAdapter | undefined {
  return PROVIDERS.find((p) => p.providerId === providerId);
}

export function listQuotaProviders(): readonly QuotaProviderAdapter[] {
  return PROVIDERS;
}
