// @vitest-environment node
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { NextRequest } from 'next/server';

const mockBypassFetch = vi.fn();
vi.mock('@/lib/server/bypass-fetch', () => ({
  bypassFetch: (...args: unknown[]) => mockBypassFetch(...args),
}));

import { GET } from '../route';

describe('/api/tagindex/[...path]', () => {
  beforeEach(() => {
    mockBypassFetch.mockReset();
  });

  it('sets sandbox CSP and nosniff security headers on proxied responses', async () => {
    mockBypassFetch.mockResolvedValue(
      new Response('[]', {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      }),
    );

    const res = await GET(new NextRequest('http://localhost/api/tagindex/global/t/e.json'), {
      params: Promise.resolve({ path: ['global', 't', 'e.json'] }),
    });

    expect(res.status).toBe(200);
    expect(res.headers.get('X-Content-Type-Options')).toBe('nosniff');
    expect(res.headers.get('Content-Security-Policy')).toBe("default-src 'none'; sandbox");
  });
});
