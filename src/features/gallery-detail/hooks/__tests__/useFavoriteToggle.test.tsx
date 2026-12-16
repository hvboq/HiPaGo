// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { renderHook, act, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import React from 'react';

const { mockAddFavorite, mockRemoveFavorite, mockIsFavorite } = vi.hoisted(() => ({
  mockAddFavorite: vi.fn(),
  mockRemoveFavorite: vi.fn(),
  mockIsFavorite: vi.fn(),
}));

vi.mock('@/lib/db/gallery', () => ({
  addFavorite: (...args: unknown[]) => mockAddFavorite(...args),
  removeFavorite: (...args: unknown[]) => mockRemoveFavorite(...args),
  isFavorite: (...args: unknown[]) => mockIsFavorite(...args),
}));

import { useFavoriteToggle } from '../useFavoriteToggle';

function createWrapper(queryClient: QueryClient) {
  return function Wrapper({ children }: { children: React.ReactNode }) {
    return React.createElement(QueryClientProvider, { client: queryClient }, children);
  };
}

describe('useFavoriteToggle', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockAddFavorite.mockResolvedValue(undefined);
    mockRemoveFavorite.mockResolvedValue(undefined);
    mockIsFavorite.mockResolvedValue(false);
  });

  it('invalidates FavoritesView query keys (favorites-pages and favorites-filtered) on toggle', async () => {
    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
    });
    const invalidateSpy = vi.spyOn(queryClient, 'invalidateQueries');
    // Seed cached FavoritesView queries so we can verify invalidation marks them stale/invalidated.
    queryClient.setQueryData(['favorites-pages'], [100]);
    queryClient.setQueryData(['favorites-filtered', { tags: [], titleQuery: 'foo' }], [100]);

    const { result } = renderHook(() => useFavoriteToggle(42), {
      wrapper: createWrapper(queryClient),
    });

    await waitFor(() => expect(mockIsFavorite).toHaveBeenCalledWith(42));

    await act(async () => {
      result.current.toggle();
    });

    await waitFor(() => expect(result.current.isFav).toBe(true));

    expect(invalidateSpy).toHaveBeenCalledWith({ queryKey: ['favorites-pages'] });
    expect(invalidateSpy).toHaveBeenCalledWith({ queryKey: ['favorites-filtered'] });
    expect(queryClient.getQueryState(['favorites-pages'])?.isInvalidated).toBe(true);
    expect(
      queryClient.getQueryState(['favorites-filtered', { tags: [], titleQuery: 'foo' }])
        ?.isInvalidated,
    ).toBe(true);
  });

  it('ignores stale isFavorite resolution when gallery id changes', async () => {
    let resolveFirst!: (val: boolean) => void;
    mockIsFavorite
      .mockImplementationOnce(
        () =>
          new Promise<boolean>((resolve) => {
            resolveFirst = resolve;
          }),
      )
      .mockResolvedValueOnce(false);

    const queryClient = new QueryClient();
    const { result, rerender } = renderHook(({ id }) => useFavoriteToggle(id), {
      initialProps: { id: 10 },
      wrapper: createWrapper(queryClient),
    });

    // Switch to gallery 20 before gallery 10's DB read settles.
    rerender({ id: 20 });
    await waitFor(() => expect(mockIsFavorite).toHaveBeenCalledWith(20));

    // Late resolution for gallery 10 must not overwrite gallery 20's state.
    await act(async () => {
      resolveFirst(true);
      await Promise.resolve();
    });

    expect(result.current.isFav).toBe(false);
  });
});
