import { Capacitor, CapacitorHttp } from '@capacitor/core';

const AUTH_ROUTES = new Set(['/api/v1/auth/admin-login', '/api/v1/auth/logout']);

export async function adminFetch(route: string, init: RequestInit): Promise<Response> {
  if (!Capacitor.isNativePlatform()) return fetch(route, init);

  const configuredOrigin = import.meta.env.VITE_BREWPOS_API_ORIGIN?.trim() ||
    'https://brewpos-api-free.brewpos-cloud-api.workers.dev';
  const origin = new URL(configuredOrigin);
  const url = new URL(route, origin);
  const allowed = (path: string) => path.startsWith('/api/v1/admin/') || AUTH_ROUTES.has(path);
  if (
    origin.protocol !== 'https:' || origin.username || origin.password ||
    origin.pathname !== '/' || origin.search || origin.hash ||
    !allowed(route) || !allowed(url.pathname) ||
    url.origin !== origin.origin
  ) throw new Error('Địa chỉ dịch vụ quản trị không hợp lệ.');

  const headers: Record<string, string> = {};
  new Headers(init.headers).forEach((value, key) => { headers[key] = value; });
  const result = await CapacitorHttp.request({
    url: url.href,
    method: init.method ?? 'GET',
    headers,
    data: init.body ? JSON.parse(String(init.body)) : undefined,
    responseType: 'text',
    disableRedirects: true,
    connectTimeout: 10000,
    readTimeout: 10000,
  }).catch(() => { throw new Error('Không thể kết nối máy chủ. Kiểm tra mạng và thử lại.'); });

  const empty = [204, 205, 304].includes(result.status);
  const body = typeof result.data === 'string' ? result.data : JSON.stringify(result.data);
  return new Response(empty ? null : body, { status: result.status, headers: result.headers });
}
