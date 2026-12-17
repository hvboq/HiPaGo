import { useState, useCallback, useRef, useMemo } from 'react';
import { tagFromDisplay } from '@/lib/utils/hitomi-tag';
import { isHangul, buildKoreanToken } from '@/lib/utils/tag-query';
import type { TagType } from '@/lib/utils/types';

interface UseSearchInputStateOptions {
  initialValue?: string;
}

export function useSearchInputState(options: UseSearchInputStateOptions = {}) {
  const [value, setValue] = useState(options.initialValue || '');

  // Undo/redo
  const historyRef = useRef<string[]>(['']);
  const historyIndexRef = useRef(0);
  const undoTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const pushHistory = useCallback((val: string) => {
    if (undoTimerRef.current) clearTimeout(undoTimerRef.current);
    undoTimerRef.current = setTimeout(() => {
      const h = historyRef.current;
      const idx = historyIndexRef.current;
      // Truncate any redo history
      historyRef.current = h.slice(0, idx + 1);
      historyRef.current.push(val);
      if (historyRef.current.length > 50) historyRef.current.shift();
      historyIndexRef.current = historyRef.current.length - 1;
    }, 500);
  }, []);

  const updateValue = useCallback((newValue: string) => {
    setValue(newValue);
    pushHistory(newValue);
  }, [pushHistory]);

  const clear = useCallback(() => {
    setValue('');
    pushHistory('');
  }, [pushHistory]);

  const undo = useCallback(() => {
    const idx = historyIndexRef.current;
    if (idx > 0) {
      historyIndexRef.current = idx - 1;
      setValue(historyRef.current[idx - 1]);
    }
  }, []);

  const redo = useCallback(() => {
    const h = historyRef.current;
    const idx = historyIndexRef.current;
    if (idx < h.length - 1) {
      historyIndexRef.current = idx + 1;
      setValue(h[idx + 1]);
    }
  }, []);

  // Extract the current token being typed (last whitespace-separated token).
  // Returns null when the input is empty or ends with whitespace (token finished).
  const currentToken = useMemo(() => {
    if (!value || /\s$/.test(value)) return null;
    const match = /\S+$/.exec(value);
    return match ? match[0] : null;
  }, [value]);

  // Insert a tag suggestion: replace the active token (or append after trailing
  // whitespace) with the full tag, preserving any leading '-' exclusion prefix.
  // The inserted token matches the script the user is typing — when the active
  // token contains Hangul and a Korean name is available, the Korean
  // search-format token is inserted (e.g. 여자:로리); otherwise English
  // (female:loli). The clicked suggestion always carries the exact English tag.
  const insertSuggestion = useCallback((tag: string, tagType: string, localName?: string) => {
    const endsWithSpace = /\s$/.test(value);
    let prefix: string;
    let activeToken: string;

    if (!value.trim()) {
      prefix = '';
      activeToken = '';
    } else if (endsWithSpace) {
      prefix = `${value.trimEnd()} `;
      activeToken = '';
    } else {
      const match = /\S+$/.exec(value);
      activeToken = match ? match[0] : '';
      prefix = match ? value.slice(0, match.index) : '';
    }

    const isNegative = activeToken.startsWith('-');
    const tokenBody = isNegative ? activeToken.slice(1) : activeToken;

    const fullTag =
      localName && isHangul(tokenBody)
        ? buildKoreanToken(tagType as TagType, localName)
        : `${tagType}:${tagFromDisplay(tag, tagType as TagType).searchForm}`;

    const newValue = `${prefix}${isNegative ? '-' : ''}${fullTag} `;
    setValue(newValue);
    pushHistory(newValue);
  }, [value, pushHistory]);

  // Sync from URL query string
  const syncFromQuery = useCallback((q: string) => {
    setValue(q);
  }, []);

  return {
    value,
    updateValue,
    clear,
    undo,
    redo,
    currentToken,
    insertSuggestion,
    syncFromQuery,
  };
}
