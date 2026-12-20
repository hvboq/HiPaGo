// @vitest-environment jsdom
import { describe, it, expect } from 'vitest';
import { renderHook, act, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { ReactNode } from 'react';
import { usePaginatedIds } from '../usePaginatedIds';

function setup(initialIds: number[]) {
  const qc = new QueryClient({
    defaultOptions: { queries: { retry: false, gcTime: 0 } },
  });
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={qc}>{children}</QueryClientProvider>
  );
  const view = renderHook((props: { ids?: number[] }) => usePaginatedIds(props.ids, 2, ['k']), {
    wrapper,
    initialProps: { ids: initialIds as number[] | undefined },
  });
  return { ...view, qc };
}

describe('usePaginatedIds', () => {
  it('serves pages in slices of the given page size', async () => {
    const { result } = setup([1, 2, 3, 4]);

    await waitFor(() => expect(result.current.visibleIds).toEqual([1, 2]));
    expect(result.current.hasNextPage).toBe(true);

    act(() => {
      result.current.fetchNextPage();
    });
    await waitFor(() => expect(result.current.visibleIds).toEqual([1, 2, 3, 4]));
    expect(result.current.hasNextPage).toBe(false);
  });

  it('refreshes cached pages when the id list changes in place (same first/last/length)', async () => {
    const { result, rerender } = setup([1, 2, 3, 4]);

    await waitFor(() => expect(result.current.visibleIds).toEqual([1, 2]));
    act(() => {
      result.current.fetchNextPage();
    });
    await waitFor(() => expect(result.current.visibleIds).toEqual([1, 2, 3, 4]));

    // A middle id is edited while the fingerprint (first/last/length) stays
    // identical — the cache key must notice, or the stale pages are served.
    rerender({ ids: [1, 99, 3, 4] });

    await waitFor(() => expect(result.current.visibleIds).toEqual([1, 99]));
    act(() => {
      result.current.fetchNextPage();
    });
    await waitFor(() => expect(result.current.visibleIds).toEqual([1, 99, 3, 4]));
    expect(result.current.hasNextPage).toBe(false);
  });

  it('refreshes pages when ids swap order keeping first/last/length AND the sum', async () => {
    const { result, rerender } = setup([1, 2, 3, 4]);

    await waitFor(() => expect(result.current.visibleIds).toEqual([1, 2]));
    act(() => {
      result.current.fetchNextPage();
    });
    await waitFor(() => expect(result.current.visibleIds).toEqual([1, 2, 3, 4]));

    // [1,2,3,4] and [1,3,2,4] share first, last, length and sum — only an
    // order-sensitive hash can tell them apart.
    rerender({ ids: [1, 3, 2, 4] });

    await waitFor(() => expect(result.current.visibleIds).toEqual([1, 3]));
    act(() => {
      result.current.fetchNextPage();
    });
    await waitFor(() => expect(result.current.visibleIds).toEqual([1, 3, 2, 4]));
    expect(result.current.hasNextPage).toBe(false);
  });

  it('refreshes pages when a compensating in-place edit keeps the sum', async () => {
    const { result, rerender } = setup([1, 2, 5, 6]);

    await waitFor(() => expect(result.current.visibleIds).toEqual([1, 2]));
    act(() => {
      result.current.fetchNextPage();
    });
    await waitFor(() => expect(result.current.visibleIds).toEqual([1, 2, 5, 6]));

    rerender({ ids: [1, 3, 4, 6] });

    await waitFor(() => expect(result.current.visibleIds).toEqual([1, 3]));
  });

  it('re-pages from the start when the id list is replaced with a different one', async () => {
    const { result, rerender } = setup([1, 2, 3, 4]);

    await waitFor(() => expect(result.current.visibleIds).toEqual([1, 2]));
    act(() => {
      result.current.fetchNextPage();
    });
    await waitFor(() => expect(result.current.visibleIds).toEqual([1, 2, 3, 4]));

    rerender({ ids: [7, 8, 9] });
    await waitFor(() => expect(result.current.visibleIds).toEqual([7, 8]));
    expect(result.current.hasNextPage).toBe(true);
  });
});