// @vitest-environment node
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { NextRequest } from 'next/server';

const mockBypassFetch = vi.fn();
vi.mock('@/lib/server/bypass-fetch', () => ({
  bypassFetch: (...args: unknown[]) => mockBypassFetch(...args),
}));

import { GET } from '../route';

describe('/api/hitomi/[...path]', () => {
  beforeEach(() => {
    mockBypassFetch.mockReset();
  });

  it('sets sandbox CSP and nosniff security headers on proxied responses', async () => {
    mockBypassFetch.mockResolvedValue(
      new Response('var g = {};', {
        status: 200,
        headers: { 'Content-Type': 'application/javascript' },
      }),
    );

    const res = await GET(new NextRequest('http://localhost/api/hitomi/gg.js'), {
      params: Promise.resolve({ path: ['gg.js'] }),
    });

    expect(res.status).toBe(200);
    expect(res.headers.get('X-Content-Type-Options')).toBe('nosniff');
    expect(res.headers.get('Content-Security-Policy')).toBe("default-src 'none'; sandbox");
  });
});
