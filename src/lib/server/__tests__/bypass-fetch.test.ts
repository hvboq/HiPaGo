// @vitest-environment node
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import type { StreamResponse } from '@hipago/bypass-napi';

// Vitest 4.1 caches `mod.meta.mockedModule` for a mocked specifier across
// `vi.resetModules()`, so mixing `vi.mock` + `vi.doMock` in one file keeps
// serving the first mock. Drive the ESM / CJS-default / missing-export
// shapes from a hoisted state object; import-failure tests live in
// `bypass-fetch-unavailable.test.ts` where `vi.mock` throws in isolation.
const mockState = vi.hoisted(() => ({
  mode: 'esm' as 'esm' | 'cjs' | 'missing-export',
  bypassFetch: vi.fn(),
  defaultAccessCount: 0,
}));

vi.mock('@hipago/bypass-napi', () => ({
  get bypassFetch() {
    return mockState.mode === 'esm' ? mockState.bypassFetch : undefined;
  },
  get default() {
    if (mockState.mode === 'cjs') {
      mockState.defaultAccessCount++;
      return { bypassFetch: mockState.bypassFetch };
    }
    if (mockState.mode === 'missing-export') {
      return {};
    }
    return undefined;
  },
}));

function mockStreamResponse(
  chunks: Uint8Array[],
  status = 200,
  headers: Record<string, string> = {},
): StreamResponse {
  let index = 0;
  return {
    status,
    headers,
    read: vi.fn(async () => {
      if (index < chunks.length) {
        return chunks[index++] as unknown as Buffer;
      }
      return null;
    }),
  };
}

describe('bypassFetch', () => {
  let bypassFetch: typeof import('../bypass-fetch').bypassFetch;

  beforeEach(async () => {
    mockState.mode = 'esm';
    mockState.bypassFetch = vi.fn();
    mockState.defaultAccessCount = 0;
    vi.resetModules();
    vi.stubGlobal('fetch', vi.fn());
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  describe('when napi addon is available', () => {
    beforeEach(async () => {
      const mod = await import('../bypass-fetch');
      bypassFetch = mod.bypassFetch;
    });

    it('routes through napi addon and returns Response', async () => {
      const { bypassFetch: napiStreamFetch } = await import('@hipago/bypass-napi');
      const chunk = new Uint8Array([72, 101, 108, 108, 111]); // "Hello"
      vi.mocked(napiStreamFetch).mockResolvedValue(
        mockStreamResponse([chunk], 200, { 'content-type': 'text/html' }),
      );

      const resp = await bypassFetch('https://hitomi.la/');
      expect(resp).toBeInstanceOf(Response);
      expect(resp.status).toBe(200);
      expect(resp.headers.get('content-type')).toBe('text/html');
      const body = await resp.text();
      expect(body).toBe('Hello');
    });

    it('forwards headers to napi addon', async () => {
      const { bypassFetch: napiStreamFetch } = await import('@hipago/bypass-napi');
      vi.mocked(napiStreamFetch).mockResolvedValue(mockStreamResponse([], 200));

      await bypassFetch('https://hitomi.la/', {
        headers: { Referer: 'https://hitomi.la/', 'User-Agent': 'Mozilla/5.0' },
      });

      expect(napiStreamFetch).toHaveBeenCalledWith('https://hitomi.la/', {
        Referer: 'https://hitomi.la/',
        'User-Agent': 'Mozilla/5.0',
      });
    });

    it('converts URL object to string', async () => {
      const { bypassFetch: napiStreamFetch } = await import('@hipago/bypass-napi');
      vi.mocked(napiStreamFetch).mockResolvedValue(mockStreamResponse([], 200));

      await bypassFetch(new URL('https://hitomi.la/path'));
      expect(napiStreamFetch).toHaveBeenCalledWith('https://hitomi.la/path', undefined);
    });

    it('does not use global fetch when napi is available', async () => {
      const { bypassFetch: napiStreamFetch } = await import('@hipago/bypass-napi');
      vi.mocked(napiStreamFetch).mockResolvedValue(mockStreamResponse([], 200));

      await bypassFetch('https://hitomi.la/');
      expect(fetch).not.toHaveBeenCalled();
    });

    it('propagates napi errors', async () => {
      const { bypassFetch: napiStreamFetch } = await import('@hipago/bypass-napi');
      vi.mocked(napiStreamFetch).mockRejectedValue(new Error('connection refused'));

      await expect(bypassFetch('https://hitomi.la/')).rejects.toThrow('connection refused');
    });

    it('rejects with AbortError when signal is already aborted before call', async () => {
      const controller = new AbortController();
      controller.abort();

      await expect(
        bypassFetch('https://hitomi.la/', { signal: controller.signal }),
      ).rejects.toThrow(/abort/i);
    });

    it('rejects with AbortError when signal is aborted during napi call', async () => {
      const { bypassFetch: napiStreamFetch } = await import('@hipago/bypass-napi');
      // Make napi hang forever
      vi.mocked(napiStreamFetch).mockImplementation(() => new Promise(() => {}));

      const controller = new AbortController();
      const fetchPromise = bypassFetch('https://hitomi.la/', { signal: controller.signal });

      // Abort after a tick
      await Promise.resolve();
      controller.abort();

      await expect(fetchPromise).rejects.toThrow(/abort/i);
    });

    it('resolves normally when signal is provided but not aborted', async () => {
      const { bypassFetch: napiStreamFetch } = await import('@hipago/bypass-napi');
      vi.mocked(napiStreamFetch).mockResolvedValue(
        mockStreamResponse([], 200, { 'content-type': 'text/plain' }),
      );

      const controller = new AbortController();
      const resp = await bypassFetch('https://hitomi.la/', { signal: controller.signal });
      expect(resp.status).toBe(200);
    });

    it('streams body chunks correctly', async () => {
      const { bypassFetch: napiStreamFetch } = await import('@hipago/bypass-napi');
      const chunk1 = new Uint8Array([72, 101]); // "He"
      const chunk2 = new Uint8Array([108, 108, 111]); // "llo"
      vi.mocked(napiStreamFetch).mockResolvedValue(mockStreamResponse([chunk1, chunk2]));

      const resp = await bypassFetch('https://hitomi.la/');
      const text = await resp.text();
      expect(text).toBe('Hello');
    });

    it('rejects promptly with AbortError when signal aborts after cached napi call starts', async () => {
      const { bypassFetch: napiStreamFetch } = await import('@hipago/bypass-napi');
      // First call caches the native module.
      vi.mocked(napiStreamFetch).mockResolvedValueOnce(mockStreamResponse([], 200));
      await bypassFetch('https://hitomi.la/');

      // Second call hangs inside native.bypassFetch.
      vi.mocked(napiStreamFetch).mockImplementationOnce(() => new Promise(() => {}));

      const controller = new AbortController();
      const fetchPromise = bypassFetch('https://hitomi.la/', { signal: controller.signal });
      await new Promise((r) => setTimeout(r, 10));
      controller.abort();

      const outcome = await Promise.race([
        fetchPromise.then(
          () => 'resolved',
          (err) => err,
        ),
        new Promise((r) => setTimeout(() => r('timed-out'), 200)),
      ]);
      expect(outcome).not.toBe('timed-out');
      expect((outcome as { name?: string })?.name).toBe('AbortError');
      expect(String(outcome)).toMatch(/abort/i);
    });

    it('errors the ReadableStream instead of silently truncating when signal aborts mid-stream', async () => {
      const { bypassFetch: napiStreamFetch } = await import('@hipago/bypass-napi');
      const controller = new AbortController();
      let readCount = 0;
      vi.mocked(napiStreamFetch).mockResolvedValueOnce({
        status: 200,
        headers: { 'content-type': 'text/plain' },
        read: vi.fn(async () => {
          readCount++;
          if (readCount === 1) return new Uint8Array([72, 101]) as unknown as Buffer; // "He"
          controller.abort();
          return new Uint8Array([108, 108, 111]) as unknown as Buffer;
        }),
      });

      const resp = await bypassFetch('https://hitomi.la/', { signal: controller.signal });
      await expect(resp.text()).rejects.toThrow(/abort/i);
    });

    it('returns a valid null-body Response for 304 and 204 statuses (streaming and buffered)', async () => {
      const { bypassFetch: napiStreamFetch } = await import('@hipago/bypass-napi');
      vi.mocked(napiStreamFetch).mockResolvedValueOnce(
        mockStreamResponse([], 304, { etag: '"abc"' }),
      );
      const r304 = await bypassFetch('https://hitomi.la/');
      expect(r304.status).toBe(304);
      expect(r304.body).toBeNull();
      expect(r304.headers.get('etag')).toBe('"abc"');

      vi.mocked(napiStreamFetch).mockResolvedValueOnce({
        status: 204,
        headers: {},
        body: Buffer.alloc(0),
      } as unknown as StreamResponse);
      const r204 = await bypassFetch('https://hitomi.la/');
      expect(r204.status).toBe(204);
      expect(r204.body).toBeNull();
    });
  });

  describe('napi module caching', () => {
    it('imports napi only once across multiple calls', async () => {
      mockState.mode = 'cjs';
      mockState.defaultAccessCount = 0;
      mockState.bypassFetch = vi.fn().mockResolvedValue(mockStreamResponse([]));
      const mod = await import('../bypass-fetch');

      await mod.bypassFetch('https://hitomi.la/');
      await mod.bypassFetch('https://hitomi.la/');
      await mod.bypassFetch('https://hitomi.la/');

      // Module should only be imported/unwrapped once (cached after first import)
      expect(mockState.defaultAccessCount).toBe(1);
      expect(mockState.bypassFetch).toHaveBeenCalledTimes(3);
    });
  });

  // -------------------------------------------------------------------------
  // AC-002 — addon-availability surface. A missing export must be
  // exposed as readable state, not just a console.warn.
  // (Import-failure cases live in bypass-fetch-unavailable.test.ts.)
  // -------------------------------------------------------------------------
  describe('addon-availability surface', () => {
    it('reports the addon available after a successful CJS-default import', async () => {
      mockState.mode = 'cjs';
      mockState.bypassFetch = vi.fn().mockResolvedValue(mockStreamResponse([]));
      const mod = await import('../bypass-fetch');

      // Not probed yet — must not pre-emptively report unavailable.
      expect(mod.isBypassAddonUnavailable()).toBe(false);
      expect(mod.getBypassAddonError()).toBeNull();

      const resp = await mod.bypassFetch('https://hitomi.la/');
      expect(resp.status).toBe(200);
      expect(mod.isBypassAddonUnavailable()).toBe(false);
      expect(mod.getBypassAddonError()).toBeNull();
    });

    it('treats an addon missing the bypassFetch export as unavailable', async () => {
      mockState.mode = 'missing-export';
      const mod = await import('../bypass-fetch');
      vi.mocked(fetch).mockResolvedValue(new Response('OK', { status: 200 }));

      await mod.bypassFetch('https://hitomi.la/');
      expect(mod.isBypassAddonUnavailable()).toBe(true);
      expect(fetch).toHaveBeenCalled();
    });
  });
});
