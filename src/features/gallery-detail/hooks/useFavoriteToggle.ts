'use client';

import { useState, useEffect, useRef } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { addFavorite, removeFavorite, isFavorite } from '@/lib/db/gallery';

export function useFavoriteToggle(id: number) {
  const [favState, setFavState] = useState<{ id: number; isFav: boolean }>({ id, isFav: false });
  const currentIdRef = useRef(id);
  useEffect(() => {
    currentIdRef.current = id;
  }, [id]);
  const queryClient = useQueryClient();

  useEffect(() => {
    let cancelled = false;
    isFavorite(id)
      .then((result) => {
        if (!cancelled) setFavState({ id, isFav: result });
      })
      .catch((e) => console.warn('[detail] Favorite check failed:', e));
    return () => {
      cancelled = true;
    };
  }, [id]);

  const isFav = favState.id === id ? favState.isFav : false;

  const mutation = useMutation({
    mutationFn: async ({ galleryId, wasFav }: { galleryId: number; wasFav: boolean }) => {
      if (wasFav) await removeFavorite(galleryId);
      else await addFavorite(galleryId);
      return { galleryId, newFav: !wasFav };
    },
    onSuccess: ({ galleryId, newFav }) => {
      if (currentIdRef.current === galleryId) {
        setFavState({ id: galleryId, isFav: newFav });
      }
      queryClient.invalidateQueries({ queryKey: ['favorites'] });
      queryClient.invalidateQueries({ queryKey: ['favorites-pages'] });
      queryClient.invalidateQueries({ queryKey: ['favorites-filtered'] });
      queryClient.invalidateQueries({ queryKey: ['favorites-filtered-pages'] });
    },
  });

  return {
    isFav,
    isPending: mutation.isPending,
    toggle: () => mutation.mutate({ galleryId: id, wasFav: isFav }),
  };
}
