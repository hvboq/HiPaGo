import { MI_URL } from '@/lib/utils/constants';
import type { GgConfig } from '@/lib/utils/types';
import { parseGgJs } from '@/lib/utils/image-url';
import { resolveLtnUrl, getNativeHeaders } from './url-resolver';
import { isTauri, isCapacitor } from '@/lib/utils/platform';

const NULL_BODY_STATUSES = new Set([204, 205, 304]);

class ApiError extends Error {
  constructor(
    public status: number,
    message: string,
    public retryAfter: string | null = null,
  ) {
    super(message);
    this.name = 'ApiError';
  }
}

interface FetchOptions extends RequestInit {
  range?: string;
  queuePriority?: number;  // lower = higher priority; default 1
}

interface ByteRange {
  start: number;
  end: number;
  length: number;
}

function parseByteRange(range: string): ByteRange | null {
  const match = /^bytes=(\d+)-(\d+)$/.exec(range);
  if (!match) return null;

  const start = Number.parseInt(match[1], 10);
  const end = Number.parseInt(match[2], 10);
  if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || end < start) {
    return null;
  }

  return { start, end, length: end - start + 1 };
}

function createTimeoutSignal(ms: number): { signal: AbortSignal; cleanup: () => void } {
  if (typeof AbortSignal.timeout === 'function') {
    return { signal: AbortSignal.timeout(ms), cleanup: () => {} };
  }

  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), ms);
  return {
    signal: controller.signal,
    cleanup: () => clearTimeout(timeoutId),
  };
}

function raceWithAbort<T>(promise: Promise<T>, signal?: AbortSignal): Promise<T> {
  if (!signal) return promise;
  if (signal.aborted) {
    promise.catch(() => {});
    return Promise.reject(new DOMException('Aborted', 'AbortError'));
  }
  return new Promise<T>((resolve, reject) => {
    const onAbort = () => {
      reject(new DOMException('Aborted', 'AbortError'));
    };
    signal.addEventListener('abort', onAbort, { once: true });
    promise.then(
      (value) => {
        signal.removeEventListener('abort', onAbort);
        resolve(value);
      },
      (error) => {
        signal.removeEventListener('abort', onAbort);
        reject(error);
      },
    );
  });
}

class ApiClient {
  private queue: { priority: number; fn: () => void }[] = [];
  private activeRequests = 0;
  private readonly maxConcurrent = 6;
  private async acquire(priority = 1, signal?: AbortSignal): Promise<void> {
    if (signal?.aborted) throw new DOMException('Aborted', 'AbortError');
    if (this.activeRequests < this.maxConcurrent) {
      this.activeRequests++;
      return;
    }
    return new Promise<void>((resolve, reject) => {
      const onAbort = () => {
        const i = this.queue.indexOf(entry);
        if (i !== -1) this.queue.splice(i, 1);
        reject(new DOMException('Aborted', 'AbortError'));
      };
      const entry = {
        priority,
        fn: () => {
          signal?.removeEventListener('abort', onAbort);
          this.activeRequests++;
          resolve();
        },
      };
      // Insert in sorted order (stable: lower priority number = earlier in queue)
      const insertAt = this.queue.findIndex((q) => q.priority > entry.priority);
      if (insertAt === -1) {
        this.queue.push(entry);
      } else {
        this.queue.splice(insertAt, 0, entry);
      }
      if (signal) {
        signal.addEventListener('abort', onAbort, { once: true });
      }
    });
  }

  private release(): void {
    this.activeRequests--;
    const next = this.queue.shift();
    if (next) next.fn();
  }

  async fetchUrl(url: string, options: FetchOptions = {}): Promise<Response> {
    await this.acquire(options.queuePriority ?? 1, options.signal as AbortSignal | undefined);
    try {
      const headers: Record<string, string> = {
        ...getNativeHeaders(),
        ...(options.headers as Record<string, string>),
      };
      if (options.range) {
        headers['Range'] = options.range;
      }

      let response: Response;
      const signal = options.signal as AbortSignal | undefined;

      if (isTauri()) {
        // Tauri: use Rust bypass-core via tauri::command
        const { invoke } = await import('@tauri-apps/api/core');
        if (signal?.aborted) throw new DOMException('Aborted', 'AbortError');
        const resp = (await raceWithAbort(
          invoke('bypass_fetch', {
            url,
            headers,
          }),
          signal,
        )) as { status: number; headers: Record<string, string>; body: string };
        const bodyBytes = NULL_BODY_STATUSES.has(resp.status)
          ? null
          : Uint8Array.from(atob(resp.body), c => c.charCodeAt(0));
        response = new Response(bodyBytes, {
          status: resp.status,
          headers: new Headers(resp.headers),
        });
      } else if (isCapacitor()) {
        // Capacitor API fetches need direct access to response headers such as
        // Content-Range for nozomi pagination. Android still uses its WebView
        // interceptor for <img> / resource loads.
        const { Bypass } = await import('@/lib/plugins/bypass');
        if (signal?.aborted) throw new DOMException('Aborted', 'AbortError');
        const resp = await raceWithAbort(Bypass.fetch({ url, headers }), signal);
        const bodyBytes = NULL_BODY_STATUSES.has(resp.status) ? null : new Uint8Array(resp.body);
        response = new Response(bodyBytes, {
          status: resp.status,
          headers: new Headers(resp.headers),
        });
      } else {
        // Browser: normal fetch through /api/ proxy routes (napi bypass).
        // eslint-disable-next-line @typescript-eslint/no-unused-vars
        const { range: _range, queuePriority: _qp, ...fetchInit } = options;
        const timeout = options.signal ? null : createTimeoutSignal(30000);
        try {
          response = await fetch(url, {
            ...fetchInit,
            headers,
            signal: options.signal ?? timeout?.signal,
          });
        } finally {
          timeout?.cleanup();
        }
      }

      if (!response.ok && response.status !== 206) {
        throw new ApiError(
          response.status,
          `HTTP ${response.status}: ${response.statusText}`,
          response.headers.get('retry-after'),
        );
      }
      return response;
    } finally {
      this.release();
    }
  }

  async fetchLtn(path: string, options: FetchOptions = {}): Promise<Response> {
    return this.fetchUrl(resolveLtnUrl(path), options);
  }

  async fetchPrimary(
    path: string,
    options: FetchOptions = {},
  ): Promise<Response> {
    return this.fetchUrl(`${MI_URL}${path}`, options);
  }

  async fetchLtnText(path: string, options: FetchOptions = {}): Promise<string> {
    const response = await this.fetchLtn(path, options);
    return response.text();
  }

  async fetchLtnBinary(path: string, range?: string): Promise<ArrayBuffer> {
    const response = await this.fetchLtn(path, { range });
    return response.arrayBuffer();
  }

  async fetchLtnBinaryWithTotal(
    path: string,
    range: string,
  ): Promise<{ data: ArrayBuffer; total: number | null }> {
    const response = await this.fetchLtn(path, { range, queuePriority: 0 });
    const contentRange = response.headers.get('Content-Range');
    let total: number | null = null;
    if (contentRange) {
      const match = /\/(\d+)$/.exec(contentRange);
      if (match) total = parseInt(match[1], 10);
    }
    const data = await response.arrayBuffer();

    const requestedRange = parseByteRange(range);
    if (
      !contentRange &&
      requestedRange &&
      (data.byteLength > requestedRange.length ||
        (response.status === 200 && requestedRange.start > 0))
    ) {
      const slicedEnd = Math.min(requestedRange.end + 1, data.byteLength);
      return {
        data: data.slice(requestedRange.start, slicedEnd),
        total: data.byteLength,
      };
    }

    return { data, total };
  }

  async fetchGgJs(): Promise<string> {
    const response = await this.fetchLtn(`gg.js?_=${Date.now()}`);
    return response.text();
  }
}

export const apiClient = new ApiClient();
export { ApiError };

let cachedGgConfig: GgConfig | null = null;
let ggConfigPromise: Promise<GgConfig> | null = null;
let cachedGgConfigAt = 0;
const GG_CONFIG_TTL = 10 * 60 * 1000; // 10 minutes

export async function getGgConfig(): Promise<GgConfig> {
  if (cachedGgConfig && Date.now() - cachedGgConfigAt < GG_CONFIG_TTL) {
    return cachedGgConfig;
  }
  if (ggConfigPromise) return ggConfigPromise;
  ggConfigPromise = (async () => {
    try {
      const text = await apiClient.fetchGgJs();
      const config = parseGgJs(text);
      cachedGgConfig = config;
      cachedGgConfigAt = Date.now();
      return config;
    } finally {
      ggConfigPromise = null;
    }
  })();
  return ggConfigPromise;
}

export function clearGgConfigCache(): void {
  cachedGgConfig = null;
  ggConfigPromise = null;
  cachedGgConfigAt = 0;
}
