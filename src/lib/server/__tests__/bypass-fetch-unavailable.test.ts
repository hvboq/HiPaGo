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
      });
    });

    it('logs warning when falling back', async () => {
      const { bypassFetch } = await import('../bypass-fetch');
      const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
      vi.mocked(fetch).mockResolvedValue(new Response('OK'));

      await bypassFetch('https://hitomi.la/');
      expect(warnSpy).toHaveBeenCalledWith(expect.stringContaining('napi addon unavailable'));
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
