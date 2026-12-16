// @vitest-environment node
import { describe, it, expect, vi, beforeEach } from 'vitest';

const { mockCreateImageCacheStore } = vi.hoisted(() => ({
  mockCreateImageCacheStore: vi.fn(),
}));

vi.mock('../image-cache-store', () => ({
  DEFAULT_IMAGE_CACHE_MAX_BYTES: 250 * 1024 * 1024,
  createImageCacheStore: (...args: unknown[]) => mockCreateImageCacheStore(...args),
}));

import { useSettingsStore } from '@/lib/store/settings';
import { getImageCache, __resetImageCacheSingletonForTests } from '../image-cache';

describe('getImageCache singleton resilience', () => {
  beforeEach(() => {
    mockCreateImageCacheStore.mockReset();
    __resetImageCacheSingletonForTests();
    useSettingsStore.setState({ imageCacheMaxBytes: 250 * 1024 * 1024 });
  });

  it('recovers after an initial createImageCacheStore failure instead of caching a rejected promise forever', async () => {
    const fakeStore = { setMaxBytes: vi.fn().mockResolvedValue(undefined) };
    mockCreateImageCacheStore
      .mockRejectedValueOnce(new Error('transient cache init error'))
      .mockResolvedValueOnce(fakeStore);

    await expect(getImageCache()).rejects.toThrow('transient cache init error');

    // A subsequent call must retry initialization and succeed.
    await expect(getImageCache()).resolves.toBe(fakeStore);
    expect(mockCreateImageCacheStore).toHaveBeenCalledTimes(2);
  });

  it('does not stack duplicate settings subscribers across retries or resets', async () => {
    const fakeStore = { setMaxBytes: vi.fn().mockResolvedValue(undefined) };
    mockCreateImageCacheStore
      .mockRejectedValueOnce(new Error('first fail'))
      .mockResolvedValue(fakeStore);

    await expect(getImageCache()).rejects.toThrow('first fail');
    await getImageCache();

    useSettingsStore.getState().setImageCacheMaxBytes(100 * 1024 * 1024);
    await Promise.resolve();

    expect(fakeStore.setMaxBytes).toHaveBeenCalledTimes(1);
    expect(fakeStore.setMaxBytes).toHaveBeenCalledWith(100 * 1024 * 1024);
  });
});
