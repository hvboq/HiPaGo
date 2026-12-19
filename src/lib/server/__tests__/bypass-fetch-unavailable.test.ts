// @vitest-environment node
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

// Isolated file for napi import-failure behavior: Vitest 4.1 caches
// `mod.meta.mockedModule` across `vi.resetModules()`, so a throwing `vi.mock`
// cannot share a file with a resolving `vi.mock` for the same specifier.
vi.mock('@hipago/bypass-napi', () => {
  throw new Error('Cannot find module');
});

describe('bypassFetch (unavailable napi addon)', () => {
  beforeEach(() => {
    vi.resetModules();
    vi.stubGlobal('fetch', vi.fn());
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  describe('when napi addon is unavailable', () => {
    it('falls back to plain fetch', async () => {
      const { bypassFetch } = await import('../bypass-fetch');
      vi.mocked(fetch).mockResolvedValue(new Response('OK', { status: 200 }));

      const resp = await bypassFetch('https://hitomi.la/');
      expect(fetch).toHaveBeenCalled();
      expect(resp.status).toBe(200);
    });

    it('passes headers and signal to plain fetch', async () => {
      const { bypassFetch } = await import('../bypass-fetch');
      const controller = new AbortController();
      vi.mocked(fetch).mockResolvedValue(new Response('OK'));

      await bypassFetch('https://hitomi.la/', {
        headers: { Referer: 'https://hitomi.la/' },
        signal: controller.signal,
      });

      expect(fetch).toHaveBeenCalledWith('https://hitomi.la/', {
        headers: { Referer: 'https://hitomi.la/' },
        signal: controller.signal,
        redirect: 'manual',
      });
    });

    it('rejects non-allowlisted, non-HTTPS, userinfo, fragment, or loopback URLs', async () => {
      const { bypassFetch } = await import('../bypass-fetch');
      for (const bad of [
        'http://hitomi.la/',
        'https://127.0.0.1/',
        'https://169.254.169.254/latest/meta-data/',
        'https://user@hitomi.la/',
        'https://hitomi.la:8443/',
        'https://hitomi.la/#frag',
        'https://.gold-usergeneratedcontent.net/',
      ]) {
        await expect(bypassFetch(bad)).rejects.toThrow();
      }
      expect(fetch).not.toHaveBeenCalled();
    });

    it('follows same-HTTPS-origin redirects and blocks cross-origin or downgrade redirects on fallback', async () => {
      const { bypassFetch } = await import('../bypass-fetch');
      vi.mocked(fetch)
        .mockResolvedValueOnce(
          new Response(null, {
            status: 302,
            headers: { location: 'https://hitomi.la/next.html' },
          }),
        )
        .mockResolvedValueOnce(new Response('OK', { status: 200 }));

      const okResp = await bypassFetch('https://hitomi.la/start.html');
      expect(okResp.status).toBe(200);
      expect(await okResp.text()).toBe('OK');

      for (const target of [
        'http://hitomi.la/downgrade.html',
        'https://127.0.0.1/ssrf',
        'https://evil.example/leak',
      ]) {
        vi.mocked(fetch).mockResolvedValueOnce(
          new Response(null, { status: 302, headers: { location: target } }),
        );
        const stopped = await bypassFetch('https://hitomi.la/redirect.html');
        expect(stopped.status).toBe(302);
      }
      expect(fetch).toHaveBeenCalledTimes(5);
    });

    it('logs warning when falling back', async () => {
      const { bypassFetch } = await import('../bypass-fetch');
      const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
      vi.mocked(fetch).mockResolvedValue(new Response('OK'));

      await bypassFetch('https://hitomi.la/');
      expect(warnSpy).toHaveBeenCalledWith(expect.stringContaining('napi addon unavailable'));
    });

    it('enforces maxBytes on plain fetch fallback for Content-Length and chunked streams', async () => {
      const { bypassFetch, ResponseSizeLimitError } = await import('../bypass-fetch');

      // Declared Content-Length over cap rejects up-front.
      vi.mocked(fetch).mockResolvedValueOnce(
        new Response('1234567890', { status: 200, headers: { 'Content-Length': '10' } }),
      );
      await expect(bypassFetch('https://hitomi.la/', { maxBytes: 8 })).rejects.toThrow(
        ResponseSizeLimitError,
      );

      // Streamed response without Content-Length stops and cancels upstream reader when cap is exceeded.
      const cancelSpy = vi.fn();
      let chunkIndex = 0;
      const stream = new ReadableStream<Uint8Array>({
        pull(controller) {
          chunkIndex += 1;
          if (chunkIndex <= 3) {
            controller.enqueue(new Uint8Array([1, 2, 3, 4]));
          } else {
            controller.close();
          }
        },
        cancel() {
          cancelSpy();
        },
      });
      vi.mocked(fetch).mockResolvedValueOnce(new Response(stream, { status: 200 }));

      const resp = await bypassFetch('https://hitomi.la/', { maxBytes: 6 });
      await expect(resp.arrayBuffer()).rejects.toThrow(ResponseSizeLimitError);
      expect(cancelSpy).toHaveBeenCalledTimes(1);

      // Normal response within cap succeeds.
      vi.mocked(fetch).mockResolvedValueOnce(new Response('hello', { status: 200 }));
      const okResp = await bypassFetch('https://hitomi.la/', { maxBytes: 5 });
      expect(await okResp.text()).toBe('hello');
    });
  });

  // -------------------------------------------------------------------------
  // AC-002 — addon-availability surface. A failed napi import must be
  // exposed as readable state, not just a console.warn.
  // -------------------------------------------------------------------------
  describe('addon-availability surface', () => {
    it('reports the addon unavailable after an import failure', async () => {
      const mod = await import('../bypass-fetch');
      vi.mocked(fetch).mockResolvedValue(new Response('OK', { status: 200 }));

      // Not probed yet — must not pre-emptively report unavailable.
      expect(mod.isBypassAddonUnavailable()).toBe(false);
      expect(mod.getBypassAddonError()).toBeNull();

      await mod.bypassFetch('https://hitomi.la/');

      // The failure is surfaced as readable state with a non-empty message.
      expect(mod.isBypassAddonUnavailable()).toBe(true);
      expect(mod.getBypassAddonError()).toBeTruthy();
    });
  });
});
