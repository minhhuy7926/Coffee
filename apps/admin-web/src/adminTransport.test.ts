import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Capacitor, CapacitorHttp } from '@capacitor/core';
import { adminFetch } from './adminTransport';

vi.mock('@capacitor/core', () => ({
  Capacitor: { isNativePlatform: vi.fn() },
  CapacitorHttp: { request: vi.fn() },
}));

describe('iOS Admin API', () => {
  const origin = 'https://brewpos.example';
  const route = '/api/v1/admin/config';

  beforeEach(() => {
    vi.mocked(Capacitor.isNativePlatform).mockReturnValue(true);
    vi.stubEnv('VITE_BREWPOS_API_ORIGIN', origin);
  });
  afterEach(() => { vi.resetAllMocks(); vi.unstubAllEnvs(); });

  it('sends the Admin credential to the configured Worker and preserves a role rejection', async () => {
    vi.mocked(CapacitorHttp.request).mockResolvedValue({ status: 403, headers: {}, data: '{"error":"forbidden"}', url: origin + route });
    const response = await adminFetch(route, { headers: { Authorization: 'Bearer example' } });
    expect(CapacitorHttp.request).toHaveBeenCalledWith(expect.objectContaining({
      url: origin + route, method: 'GET', headers: { authorization: 'Bearer example' }, disableRedirects: true,
    }));
    expect(response.status).toBe(403);
    expect(await response.json()).toEqual({ error: 'forbidden' });
  });

  it('sends JSON mutations and accepts empty responses', async () => {
    vi.mocked(CapacitorHttp.request).mockResolvedValue({ status: 204, headers: {}, data: '', url: origin + route });
    const result = await adminFetch(route, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{"active":true}' });
    expect(CapacitorHttp.request).toHaveBeenCalledWith(expect.objectContaining({ method: 'POST', data: { active: true } }));
    expect(await result.text()).toBe('');
  });

  it('allows only the Admin auth routes outside /api/v1/admin/', async () => {
    vi.mocked(CapacitorHttp.request).mockResolvedValue({ status: 200, headers: {}, data: '{"status":"logged_out"}', url: origin });
    await adminFetch('/api/v1/auth/logout', { method: 'POST', headers: { Authorization: 'Bearer example' } });
    expect(CapacitorHttp.request).toHaveBeenCalledWith(expect.objectContaining({ url: `${origin}/api/v1/auth/logout` }));
  });

  it('preserves CSV content', async () => {
    vi.mocked(CapacitorHttp.request).mockResolvedValue({ status: 200, headers: { 'Content-Type': 'text/csv' }, data: 'date,total\n', url: origin + route });
    expect(await (await adminFetch(route, {})).text()).toBe('date,total\n');
  });

  it('rejects an insecure origin and a foreign URL before sending credentials', async () => {
    await expect(adminFetch('https://other.example/api/v1/admin/config', {})).rejects.toThrow();
    await expect(adminFetch('/api/v1/auth/rotate', { method: 'POST' })).rejects.toThrow();
    vi.stubEnv('VITE_BREWPOS_API_ORIGIN', 'http://brewpos.example');
    await expect(adminFetch(route, {})).rejects.toThrow();
    expect(CapacitorHttp.request).not.toHaveBeenCalled();
  });
});
