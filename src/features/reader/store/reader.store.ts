import { create } from 'zustand';
import type { GalleryImage } from '@/lib/utils/types';

interface ReaderStoreState {
  galleryId: number | null;
  images: GalleryImage[];
  currentPage: number;
  totalPages: number;
  mode: 'page' | 'scroll';
  scrollPosition: number;
  isLoading: boolean;
  error: string | null;
  progressReadyGalleryId: number | null;
  setGallery: (id: number, images: GalleryImage[]) => void;
  setCurrentPage: (page: number) => void;
  setMode: (mode: 'page' | 'scroll') => void;
  setScrollPosition: (position: number) => void;
  setLoading: (loading: boolean) => void;
  setError: (error: string | null) => void;
  nextPage: (step?: number) => void;
  prevPage: (step?: number) => void;
  markProgressReady: (galleryId: number) => void;
  reset: () => void;
}

function clampPageIndex(page: number, totalPages: number): number {
  if (!Number.isFinite(page) || totalPages <= 0) return 0;
  return Math.min(Math.max(Math.trunc(page), 0), totalPages - 1);
}

export const useReaderStore = create<ReaderStoreState>((set) => ({
  galleryId: null,
  images: [],
  currentPage: 0,
  totalPages: 0,
  mode: 'page',
  scrollPosition: 0,
  isLoading: false,
  error: null,
  progressReadyGalleryId: null,
  setGallery: (id, images) =>
    set({
      galleryId: id,
      images,
      totalPages: images.length,
      currentPage: 0,
      scrollPosition: 0,
      isLoading: false,
      error: null,
      progressReadyGalleryId: null,
    }),
  setCurrentPage: (page) =>
    set((s) => ({ currentPage: clampPageIndex(page, s.totalPages) })),
  setMode: (mode) => set({ mode }),
  setScrollPosition: (position) => set({ scrollPosition: position }),
  setLoading: (loading) => set({ isLoading: loading }),
  setError: (error) => set({ error }),
  nextPage: (step = 1) =>
    set((s) => ({
      currentPage: clampPageIndex(
        s.currentPage + (Number.isFinite(step) ? Math.max(0, Math.trunc(step)) : 1),
        s.totalPages,
      ),
    })),
  prevPage: (step = 1) =>
    set((s) => ({
      currentPage: clampPageIndex(
        s.currentPage - (Number.isFinite(step) ? Math.max(0, Math.trunc(step)) : 1),
        s.totalPages,
      ),
    })),
  markProgressReady: (galleryId) =>
    set((state) =>
      state.galleryId === galleryId && state.progressReadyGalleryId !== galleryId
        ? { progressReadyGalleryId: galleryId }
        : {},
    ),
  reset: () =>
    set({
      galleryId: null,
      images: [],
      currentPage: 0,
      totalPages: 0,
      mode: 'page',
      scrollPosition: 0,
      isLoading: false,
      error: null,
      progressReadyGalleryId: null,
    }),
}));
