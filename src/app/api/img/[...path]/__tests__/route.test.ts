// @vitest-environment node
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { NextRequest } from 'next/server';
import { resolveTnSubdomain } from '../subdomain';
import type { GgConfig } from '@/lib/utils/types';

const { mockBypassFetch } = vi.hoisted(() => ({
  mockBypassFetch: vi.fn(),
}));

vi.mock('@/lib/server/bypass-fetch', () => ({
  bypassFetch: mockBypassFetch,
}));

import { GET } from '../route';

function makeConfig(overrides: Partial<GgConfig> = {}): GgConfig {
  return {
    pathCode: 'gg',
    mDefault: 1,
    mCases: new Set(),
    mCaseValue: 0,
    ...overrides,
  };
}

describe('resolveTnSubdomain', () => {
  it('resolves correctly with a 64-char hex hash (mDefault=1 → btn)', () => {
    const hash = 'a'.repeat(64);
    const targetPath = `avifsmalltn/4/23/${hash}.avif`;
    const config = makeConfig({ mDefault: 1, mCases: new Set() });
    // g = parseInt(last1 + last3..last1, 16) = parseInt('aaa', 16) = 2730
    // mDefault=1 → 'b' + 'tn' = 'btn'
    expect(resolveTnSubdomain(targetPath, config)).toBe('btn');
  });

  it('resolves correctly with a 10-char hex hash (shorter than 64)', () => {
    const hash = 'abcdef1234';
    const targetPath = `avifsmalltn/4/23/${hash}.avif`;
    const config = makeConfig({ mDefault: 1, mCases: new Set() });
    // g = parseInt('4' + '23', 16) = parseInt('423', 16) = 1059
    // mDefault=1, 1059 not in mCases → m=1 → 'btn'
    expect(resolveTnSubdomain(targetPath, config)).toBe('btn');
  });

  it('resolves correctly with a 32-char hex hash (shorter than 64)', () => {
    const hash = 'deadbeefcafe1234deadbeefcafe1234';
    const targetPath = `avifsmalltn/4/23/${hash}.avif`;
    const config = makeConfig({ mDefault: 0, mCases: new Set() });
    // mDefault=0 → 'a' + 'tn' = 'atn'
    expect(resolveTnSubdomain(targetPath, config)).toBe('atn');
  });

  it('falls back to atn when no hash found in path', () => {
    const targetPath = 'avifsmalltn/no-hash-here/image';
    const config = makeConfig({ mDefault: 1, mCases: new Set() });
    expect(resolveTnSubdomain(targetPath, config)).toBe('atn');
  });

  it('uses mCaseValue when g is in mCases', () => {
    const hash = 'abcdef1234'; // g = parseInt('423', 16) = 1059
    const targetPath = `avifsmalltn/4/23/${hash}.avif`;
    const config = makeConfig({ mDefault: 1, mCaseValue: 0, mCases: new Set([1059]) });
    // g=1059 is in mCases → m=0 → 'atn'
    expect(resolveTnSubdomain(targetPath, config)).toBe('atn');
  });
});

describe('/api/img/[...path] security headers', () => {
  beforeEach(() => {
    mockBypassFetch.mockReset();
  });

  it('preserves safe raster image Content-Types and attaches sandbox CSP and nosniff', async () => {
    mockBypassFetch.mockResolvedValue(
      new Response(new Uint8Array([1, 2, 3]), {
        status: 200,
        headers: { 'Content-Type': 'image/webp; charset=binary' },
      }),
    );

    const res = await GET(new NextRequest('http://localhost/api/img/a1/123.webp'), {
      params: Promise.resolve({ path: ['a1', '123.webp'] }),
    });

    expect(res.status).toBe(200);
    expect(res.headers.get('Content-Type')).toBe('image/webp');
    expect(res.headers.get('X-Content-Type-Options')).toBe('nosniff');
    expect(res.headers.get('Content-Security-Policy')).toBe("default-src 'none'; sandbox");
  });

  it('downgrades active or non-raster Content-Types to application/octet-stream', async () => {
    for (const unsafeType of ['text/html', 'image/svg+xml', 'application/javascript']) {
      mockBypassFetch.mockResolvedValueOnce(
        new Response('<svg onload="alert(1)"/>', {
          status: 200,
          headers: { 'Content-Type': unsafeType },
        }),
      );

      const res = await GET(new NextRequest('http://localhost/api/img/a1/123.webp'), {
        params: Promise.resolve({ path: ['a1', '123.webp'] }),
      });

      expect(res.status).toBe(200);
      expect(res.headers.get('Content-Type')).toBe('application/octet-stream');
      expect(res.headers.get('X-Content-Type-Options')).toBe('nosniff');
      expect(res.headers.get('Content-Security-Policy')).toBe("default-src 'none'; sandbox");
    }
  });
});

describe('/api/img/[...path] GET', () => {
  beforeEach(() => {
    mockBypassFetch.mockReset();
  });

  it('does not poison the gg.js config cache when gg.js returns a non-OK error response', async () => {
    const hash = 'a'.repeat(64);
    const req1 = new NextRequest(`http://localhost:3000/api/img/tn/avifsmalltn/a/aa/${hash}.avif`);
    const req2 = new NextRequest(`http://localhost:3000/api/img/tn/avifsmalltn/a/aa/${hash}.avif`);

    // 1st request: gg.js transiently returns 502; image fetch proceeds with fallback.
    mockBypassFetch
      .mockResolvedValueOnce(new Response('<html>502 Bad Gateway</html>', { status: 502 }))
      .mockResolvedValueOnce(
        new Response(new Uint8Array([1, 2, 3]), {
          status: 200,
          headers: { 'Content-Type': 'image/avif' },
        }),
      )
      // 2nd request: must re-fetch gg.js (not reuse a poisoned 502 result) and route to atn (mDefault=0).
      .mockResolvedValueOnce(
        new Response(`var b = '1700/'; var o = 0; switch (g) { case 1: o = 1; break; }`, {
          status: 200,
        }),
      )
      .mockResolvedValueOnce(
        new Response(new Uint8Array([4, 5, 6]), {
          status: 200,
          headers: { 'Content-Type': 'image/avif' },
        }),
      );

    await GET(req1, {
      params: Promise.resolve({ path: ['tn', 'avifsmalltn', 'a', 'aa', `${hash}.avif`] }),
    });
    const res2 = await GET(req2, {
      params: Promise.resolve({ path: ['tn', 'avifsmalltn', 'a', 'aa', `${hash}.avif`] }),
    });

    expect(res2.status).toBe(200);
    // Second request must have re-fetched gg.js and routed to atn (mDefault = 0), not poisoned btn (mDefault = 1).
    expect(mockBypassFetch).toHaveBeenCalledTimes(4);
    expect(mockBypassFetch.mock.calls[3][0]).toBe(
      `https://atn.gold-usergeneratedcontent.net/avifsmalltn/a/aa/${hash}.avif`,
    );
  });

  it('preserves 206 Partial Content status and Content-Range header on range requests', async () => {
    mockBypassFetch.mockResolvedValueOnce(
      new Response(new Uint8Array([10, 20, 30, 40]), {
        status: 206,
        headers: {
          'Content-Type': 'image/webp',
          'Content-Length': '4',
          'Content-Range': 'bytes 0-3/100',
          'Accept-Ranges': 'bytes',
        },
      }),
    );

    const req = new NextRequest('http://localhost:3000/api/img/w1/1700/1/abcd.webp', {
      headers: { Range: 'bytes=0-3' },
    });
    const res = await GET(req, {
      params: Promise.resolve({ path: ['w1', '1700', '1', 'abcd.webp'] }),
    });

    expect(res.status).toBe(206);
    expect(res.headers.get('Content-Range')).toBe('bytes 0-3/100');
  });
});
