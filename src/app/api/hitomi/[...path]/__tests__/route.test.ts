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
  return new NextRequest(`http://localhost:3000/api/hitomi/${pathStr}`);
}

describe('/api/hitomi/[...path] GET', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockBypassFetch.mockImplementation(
      async () =>
        new Response(new Uint8Array([0, 0, 0, 1]), {
          status: 200,
          headers: { 'Content-Type': 'application/octet-stream' },
        }),
    );
  });

  it('preserves encoded slashes inside a single tag segment (e.g. fate/grand order)', async () => {
    const req = makeRequest('n/series/fate%2Fgrand%20order-all.nozomi');
    const res = await GET(req, {
      params: Promise.resolve({ path: ['n', 'series', 'fate/grand order-all.nozomi'] }),
    });

    expect(res.status).toBe(200);
    expect(mockBypassFetch).toHaveBeenCalledWith(
      'https://ltn.gold-usergeneratedcontent.net/n/series/fate%2Fgrand%20order-all.nozomi',
      expect.any(Object),
    );
  });

  it('allows valid hitomi tag characters (!, &, ;, ,, +, non-ASCII) instead of rejecting with 400', async () => {
    const cases: Array<{ segment: string; expectedEncoded: string }> = [
      { segment: 'love live!-all.nozomi', expectedEncoded: 'love%20live!-all.nozomi' },
      {
        segment: 'dungeons & dragons-all.nozomi',
        expectedEncoded: 'dungeons%20%26%20dragons-all.nozomi',
      },
      { segment: 'steins;gate-all.nozomi', expectedEncoded: 'steins%3Bgate-all.nozomi' },
      { segment: 'pokémon-all.nozomi', expectedEncoded: 'pok%C3%A9mon-all.nozomi' },
    ];

    for (const { segment, expectedEncoded } of cases) {
      mockBypassFetch.mockClear();
      const res = await GET(makeRequest(`n/series/${encodeURIComponent(segment)}`), {
        params: Promise.resolve({ path: ['n', 'series', segment] }),
      });
      expect(res.status).toBe(200);
      expect(mockBypassFetch).toHaveBeenCalledWith(
        `https://ltn.gold-usergeneratedcontent.net/n/series/${expectedEncoded}`,
        expect.any(Object),
      );
    }
  });

  it('rejects path traversal, empty segments, backslashes, and control characters', async () => {
    const invalidPaths: string[][] = [
      [],
      ['n', '..', 'secret'],
      ['n', '.', 'secret'],
      ['n', 'series', 'a/../b'],
      ['n', '', 'foo'],
      ['n', 'series', 'bad\x00name'],
      ['n', 'series', 'bad\\name'],
    ];

    for (const path of invalidPaths) {
      mockBypassFetch.mockClear();
      const res = await GET(makeRequest('invalid'), {
        params: Promise.resolve({ path }),
      });
      expect(res.status).toBe(400);
      expect(mockBypassFetch).not.toHaveBeenCalled();
    }
  });

  it('sets Cache-Control: no-store on non-OK upstream responses instead of caching errors for 1 hour', async () => {
    mockBypassFetch.mockResolvedValueOnce(new Response('rate limited', { status: 429 }));

    const res = await GET(makeRequest('index-all.nozomi'), {
      params: Promise.resolve({ path: ['index-all.nozomi'] }),
    });

    expect(res.status).toBe(429);
    expect(res.headers.get('Cache-Control')).toBe('no-store');
  });

  it('forwards 304 Not Modified without throwing a null-body Response TypeError', async () => {
    mockBypassFetch.mockResolvedValueOnce(new Response(null, { status: 304 }));

    const res = await GET(makeRequest('gg.js'), {
      params: Promise.resolve({ path: ['gg.js'] }),
    });

    expect(res.status).toBe(304);
    expect(res.headers.get('X-Content-Type-Options')).toBe('nosniff');
    expect(res.headers.get('Content-Security-Policy')).toBe("default-src 'none'; sandbox");
  });

  it('rejects oversized upstream responses with 502 instead of buffering unbounded memory', async () => {
    const cancelSpy = vi.fn();
    const hugeStream = new ReadableStream<Uint8Array>({
      pull() {
        // Should never be drained when Content-Length already exceeds MAX_BYPASS_RESPONSE_BYTES
      },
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

    const res = await GET(makeRequest('index-all.nozomi'), {
      params: Promise.resolve({ path: ['index-all.nozomi'] }),
    });

    expect(res.status).toBe(502);
    expect(cancelSpy).toHaveBeenCalledTimes(1);
  });
});
