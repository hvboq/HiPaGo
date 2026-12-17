'use client';

import React, { useState, useEffect, useRef, useCallback, useMemo } from 'react';
import { SearchInput } from '@/shared/components/SearchInput';
import { SuggestionDropdown } from '@/features/search/components/SuggestionDropdown';
import { parseToken } from '@/shared/utils/parse-token';
import { searchLocalTags } from '@/lib/db/search-local';
import { getSuggestionsForQuery } from '@/lib/api/search';
import { useDbStatusStore } from '@/lib/store/db-status';
import { useClickOutside } from '@/shared/hooks/useClickOutside';
import { useSearchInputState } from '@/shared/hooks/useSearchInputState';
import { isHangul, KOREAN_LABEL_TO_TYPE } from '@/lib/utils/tag-query';
import type { TagType, Suggestion } from '@/lib/utils/types';
import { useSettingsStore } from '@/lib/store/settings';
import { prioritizeSuggestions } from '@/lib/utils/tag-favorites';

export interface FilterBarProps {
  onFilterChange: (filters: {
    tags: Array<{ type: TagType; name: string }>;
    titleQuery: string;
  }) => void;
  placeholder?: string;
}

export function FilterBar({ onFilterChange, placeholder }: FilterBarProps) {
  const [suggestions, setSuggestions] = useState<Suggestion[]>([]);
  const [showDropdown, setShowDropdown] = useState(false);

  const rootRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const dropdownRef = useRef<HTMLDivElement | null>(null);
  const ignoreMouseRef = useRef(false);
  const reqIdRef = useRef(0);

  const dbReady = useDbStatusStore((s) => s.dbReady);
  const favoriteTags = useSettingsStore((s) => s.favoriteTags);
  const localFavoriteRevision = dbReady ? favoriteTags.join('\u0000') : '';

  const { value, updateValue, clear, currentToken, insertSuggestion, undo, redo } =
    useSearchInputState();

  const activeToken = currentToken || '';
  const colonIdx = activeToken.indexOf(':');
  const searchTerm = colonIdx > 0 ? activeToken.slice(colonIdx + 1) : activeToken;
  const canSuggest = searchTerm.length >= 2 && (dbReady || !isHangul(searchTerm));

  const prioritizedSuggestions = useMemo(
    () => (canSuggest ? prioritizeSuggestions(suggestions, favoriteTags) : []),
    [canSuggest, suggestions, favoriteTags],
  );
  const dropdownOpen = canSuggest && showDropdown && prioritizedSuggestions.length > 0;
  const [selectionState, setSelectionState] = useState(() => ({
    snapshot: prioritizedSuggestions,
    index: -1,
  }));
  const selectedIndex =
    selectionState.snapshot === prioritizedSuggestions ? selectionState.index : -1;
  const setSelectedIndex = useCallback(
    (indexOrUpdater: number | ((previous: number) => number)) => {
      setSelectionState((previous) => {
        const previousIndex = previous.snapshot === prioritizedSuggestions ? previous.index : -1;
        const index =
          typeof indexOrUpdater === 'function' ? indexOrUpdater(previousIndex) : indexOrUpdater;
        return { snapshot: prioritizedSuggestions, index };
      });
    },
    [prioritizedSuggestions],
  );

  const handleClickOutside = useCallback(() => {
    setShowDropdown(false);
  }, []);
  useClickOutside([rootRef], handleClickOutside);
  const handleInputBlur = useCallback(() => {
    setTimeout(() => {
      if (rootRef.current?.contains(document.activeElement)) return;
      setShowDropdown(false);
    }, 0);
  }, []);

  // Debounced autocomplete. Uses the local tag DB once it has finished
  // syncing (dbReady), and the remote tagindex API until then. dbReady is a
  // dependency so suggestions refresh automatically the moment the local DB
  // becomes ready, without the user re-typing.
  useEffect(() => {
    // A local favorite may previously have fallen beyond the result limit.
    // Remote suggestions only need the render-time stable partition above.
    void localFavoriteRevision;
    const reqId = ++reqIdRef.current;

    // Skip when the term is too short, or when DB is not ready and the user is
    // typing Hangul (the remote tagindex API is English-keyed and would 400).
    if (!canSuggest) {
      return;
    }

    const timer = setTimeout(
      async () => {
        try {
          const rawType = colonIdx > 0 ? activeToken.slice(0, colonIdx) : undefined;
          // Accept Korean type labels (여자:, 작가:, …) as well as English types.
          const typeFilter = rawType
            ? (KOREAN_LABEL_TO_TYPE[rawType] ?? (rawType as TagType))
            : undefined;
          const results = dbReady
            ? await searchLocalTags(searchTerm, typeFilter, 10)
            : await getSuggestionsForQuery(activeToken);
          // Discard a slow in-flight response superseded by a newer request
          // (e.g. a remote query still resolving after dbReady flipped true).
          if (reqId !== reqIdRef.current) return;
          setSuggestions(results);
          setShowDropdown(results.length > 0);
        } catch {
          // network/db failure — keep existing suggestions
        }
      },
      dbReady ? 120 : 300,
    );

    return () => clearTimeout(timer);
  }, [activeToken, canSuggest, colonIdx, dbReady, localFavoriteRevision, searchTerm]);

  // Notify parent when value changes
  useEffect(() => {
    const tags = value
      .split(/\s+/)
      .map((t) => parseToken(t))
      .filter(Boolean)
      .map((p) => ({ type: p!.type as TagType, name: p!.tag }));
    const titleQuery = value
      .split(/\s+/)
      .filter((t) => !parseToken(t))
      .join(' ')
      .trim();
    onFilterChange({ tags, titleQuery });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [value]);

  const handleSuggestionClick = useCallback(
    (tag: string, tagType: string, localName?: string) => {
      insertSuggestion(tag, tagType, localName);
      setSuggestions([]);
      setShowDropdown(false);
      setSelectedIndex(-1);
      inputRef.current?.focus();
    },
    [insertSuggestion, setSelectedIndex],
  );

  // Drive suggestion display + insertion script by the active token, not locale.
  const koreanInput = isHangul(activeToken);

  const handleInputChange = useCallback(
    (text: string) => {
      updateValue(text);
      setSelectedIndex(-1);
      const tokens = text.split(/\s+/);
      const token = tokens[tokens.length - 1] || '';
      const idx = token.indexOf(':');
      const term = idx > 0 ? token.slice(idx + 1) : token;
      if (term.length < 2 || (!dbReady && isHangul(term))) {
        setSuggestions([]);
        setShowDropdown(false);
      }
    },
    [updateValue, setSelectedIndex, dbReady],
  );

  const handleClear = useCallback(() => {
    clear();
    setSuggestions([]);
    setShowDropdown(false);
    setSelectedIndex(-1);
  }, [clear, setSelectedIndex]);

  const handleKeyDown = useCallback(
    (e: React.KeyboardEvent<HTMLInputElement>) => {
      if (e.nativeEvent.isComposing) return;

      // Ctrl+Z: undo
      if ((e.ctrlKey || e.metaKey) && e.key === 'z' && !e.shiftKey) {
        e.preventDefault();
        undo();
        return;
      }

      // Ctrl+Shift+Z / Ctrl+Y: redo
      if ((e.ctrlKey || e.metaKey) && (e.key === 'y' || (e.key === 'z' && e.shiftKey))) {
        e.preventDefault();
        redo();
        return;
      }

      // Enter: accept suggestion
      if (e.key === 'Enter') {
        e.preventDefault();
        if (dropdownOpen && selectedIndex >= 0 && prioritizedSuggestions[selectedIndex]) {
          const s = prioritizedSuggestions[selectedIndex];
          handleSuggestionClick(s.tag, s.tagType, s.localName);
        }
        return;
      }

      // Escape: close dropdown
      if (e.key === 'Escape') {
        setShowDropdown(false);
        setSuggestions([]);
        setSelectedIndex(-1);
        return;
      }

      // ArrowDown/Up: navigate suggestions (wrap-around)
      if (dropdownOpen) {
        if (e.key === 'ArrowDown') {
          e.preventDefault();
          setSelectedIndex((prev) => (prev < prioritizedSuggestions.length - 1 ? prev + 1 : 0));
          return;
        }
        if (e.key === 'ArrowUp') {
          e.preventDefault();
          setSelectedIndex((prev) => (prev > 0 ? prev - 1 : prioritizedSuggestions.length - 1));
          return;
        }
      }
    },
    [
      handleSuggestionClick,
      dropdownOpen,
      selectedIndex,
      prioritizedSuggestions,
      undo,
      redo,
      setSelectedIndex,
    ],
  );

  return (
    <div ref={rootRef} className="relative w-full">
      <SearchInput
        value={value}
        onChange={handleInputChange}
        onKeyDown={handleKeyDown}
        onFocus={() => {
          if (prioritizedSuggestions.length > 0) setShowDropdown(true);
        }}
        onBlur={handleInputBlur}
        onClear={handleClear}
        placeholder={placeholder}
        inputRef={inputRef}
      />
      {dropdownOpen && (
        <div ref={dropdownRef}>
          <SuggestionDropdown
            suggestions={prioritizedSuggestions}
            selectedIndex={selectedIndex}
            onSelect={handleSuggestionClick}
            onHover={setSelectedIndex}
            ignoreMouseRef={ignoreMouseRef}
            koreanDisplay={koreanInput}
          />
        </div>
      )}
    </div>
  );
}
