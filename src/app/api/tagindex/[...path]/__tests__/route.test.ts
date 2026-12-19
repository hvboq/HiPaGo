// @vitest-environment node
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { NextRequest } from 'next/server';

const { mockBypassFetch } = vi.hoisted(() => ({
  mockBypassFetch: vi.fn(),
}));

vi.mock('@/lib/server/bypass-fetch', () => ({
  bypassFetch: mockBypassFetch,
}));

import { GET } from '../route';

function makeRequest(pathStr: string): NextRequest {
  return new NextRequest(`http://localhost:3000/api/tagindex/${pathStr}`);
}

describe('/api/tagindex/[...path] GET', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('caches OK responses with public max-age=300', async () => {
    mockBypassFetch.mockResolvedValueOnce(
      new Response(JSON.stringify([['tag', 10, 'female']]), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      }),
    );

    const res = await GET(makeRequest('global/t/a.json'), {
      params: Promise.resolve({ path: ['global', 't', 'a.json'] }),
    });

    expect(res.status).toBe(200);
    expect(res.headers.get('Cache-Control')).toBe('public, max-age=300');
  });

  it('sets Cache-Control: no-store on non-OK upstream responses instead of caching errors', async () => {
    mockBypassFetch.mockResolvedValueOnce(new Response('upstream error', { status: 503 }));

    const res = await GET(makeRequest('global/t/a.json'), {
      params: Promise.resolve({ path: ['global', 't', 'a.json'] }),
    });

    expect(res.status).toBe(503);
    expect(res.headers.get('Cache-Control')).toBe('no-store');
  });

  it('forwards 304 Not Modified without throwing a null-body Response TypeError', async () => {
    mockBypassFetch.mockResolvedValueOnce(new Response(null, { status: 304 }));

    const res = await GET(makeRequest('global/t/a.json'), {
      params: Promise.resolve({ path: ['global', 't', 'a.json'] }),
    });

    expect(res.status).toBe(304);
    expect(res.headers.get('X-Content-Type-Options')).toBe('nosniff');
    expect(res.headers.get('Content-Security-Policy')).toBe("default-src 'none'; sandbox");
  });

  it('rejects dot and empty path segments with 400', async () => {
    for (const invalidPath of [[], ['.'], ['global', '.', 'a.json'], ['global', '..', 'a.json']]) {
      mockBypassFetch.mockClear();
      const res = await GET(makeRequest('invalid'), {
        params: Promise.resolve({ path: invalidPath }),
      });
      expect(res.status).toBe(400);
      expect(mockBypassFetch).not.toHaveBeenCalled();
    }
  });

  it('rejects oversized upstream responses with 502 instead of buffering unbounded memory', async () => {
    const cancelSpy = vi.fn();
    const hugeStream = new ReadableStream<Uint8Array>({
      pull() {},
      cancel() {
        cancelSpy();
      },
    });
    mockBypassFetch.mockResolvedValueOnce(
      new Response(hugeStream, {
        status: 200,
        headers: { 'Content-Length': String(64 * 1024 * 1024 + 1) },
      }),
    );

    const res = await GET(makeRequest('global/t/a.json'), {
      params: Promise.resolve({ path: ['global', 't', 'a.json'] }),
    });

    expect(res.status).toBe(502);
    expect(cancelSpy).toHaveBeenCalledTimes(1);
  });
});
