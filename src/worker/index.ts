import { runRetentionAndHealthTick } from './application/retentionService';
import type { Env } from './env';
import {
  authenticateRequest,
  isLifehubServicePathAllowed,
  verifyCsrfAndOrigin,
} from './middleware/auth';
import {
  applySecurityHeaders,
  errorResponse,
  jsonResponse,
  parseAllowedOrigins,
} from './middleware/securityHeaders';
import { handleAccountsRoutes } from './routes/accountsRoutes';
import { handleProtectedAuthRoutes, handlePublicAuthRoutes } from './routes/authRoutes';
import {
  handleProtectedDevicesRoutes,
  handlePublicDeviceAndSyncRoutes,
} from './routes/devicesAndSyncRoutes';
import { handleHistoryRoutes } from './routes/historyRoutes';
import { handleSettingsRoutes } from './routes/settingsRoutes';

async function routeApiRequest(request: Request, url: URL, env: Env): Promise<Response> {
  if (url.pathname === '/api/health' && request.method === 'GET') {
    await env.DB.prepare('SELECT 1').first();
    return jsonResponse({
      status: 'ok',
      service: 'ai-cockpit',
      version: '1.1.0',
      apiVersion: 'v1',
      timestamp: new Date().toISOString(),
    });
  }

  const deviceSyncRes = await handlePublicDeviceAndSyncRoutes(request, url, env);
  if (deviceSyncRes) return deviceSyncRes;

  const publicAuthRes = await handlePublicAuthRoutes(request, url, env);
  if (publicAuthRes) return publicAuthRes;

  const principal = await authenticateRequest(request, env);
  if (!principal) {
    return errorResponse('UNAUTHORIZED', 'Vui lòng đăng nhập để truy cập AI Cockpit', 401);
  }

  if (!verifyCsrfAndOrigin(request, url, principal)) {
    return errorResponse('CSRF_FAILED', 'Yêu cầu không hợp lệ (CSRF hoặc Origin không khớp)', 403);
  }

  if (
    principal.kind === 'lifehub_service' &&
    !isLifehubServicePathAllowed(url.pathname, request.method)
  ) {
    return errorResponse(
      'FORBIDDEN_SCOPE',
      'Service token LifeHub không có quyền truy cập endpoint này',
      403,
    );
  }

  const protectedAuthRes = await handleProtectedAuthRoutes(request, url, env, principal);
  if (protectedAuthRes) return protectedAuthRes;

  const accountsRes = await handleAccountsRoutes(request, url, env);
  if (accountsRes) return accountsRes;

  const historyRes = await handleHistoryRoutes(request, url, env);
  if (historyRes) return historyRes;

  const devicesRes = await handleProtectedDevicesRoutes(request, url, env);
  if (devicesRes) return devicesRes;

  const settingsRes = await handleSettingsRoutes(request, url, env);
  if (settingsRes) return settingsRes;

  return errorResponse('NOT_FOUND', 'API endpoint không tồn tại', 404);
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);
    const originHeader = request.headers.get('Origin');
    const allowedOrigins = parseAllowedOrigins(env.ALLOWED_ORIGINS, url.origin);
    const corsOrigin =
      originHeader && allowedOrigins.has(originHeader) ? originHeader : null;

    if (request.method === 'OPTIONS' && url.pathname.startsWith('/api/')) {
      if (originHeader && !corsOrigin) {
        return applySecurityHeaders(
          errorResponse('CORS_FORBIDDEN', 'Origin không nằm trong danh sách cho phép', 403),
          url,
        );
      }
      return applySecurityHeaders(new Response(null, { status: 204 }), url, corsOrigin);
    }

    if (url.pathname.startsWith('/api/')) {
      try {
        const res = await routeApiRequest(request, url, env);
        return applySecurityHeaders(res, url, corsOrigin);
      } catch (err) {
        const message = err instanceof Error ? err.message : 'Lỗi máy chủ nội bộ';
        return applySecurityHeaders(errorResponse('INTERNAL_ERROR', message, 500), url, corsOrigin);
      }
    }

    const assetResponse = await env.ASSETS.fetch(request);
    return applySecurityHeaders(assetResponse, url);
  },

  async scheduled(_controller: ScheduledController, env: Env, ctx: ExecutionContext): Promise<void> {
    ctx.waitUntil(runRetentionAndHealthTick(env));
  },
};
