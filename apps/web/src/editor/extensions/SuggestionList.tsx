import { forwardRef, useEffect, useImperativeHandle, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { cn } from '@/components/ui/cn';
import type { SuggestionListHandle, SuggestionListProps } from './suggestionRenderer';

/** Keyboard-navigable listbox shared by slash commands and @mentions. */
export function makeSuggestionList<I>(opts: {
  getKey: (item: I) => string;
  renderItem: (item: I, active: boolean) => ReactNode;
  getGroup?: (item: I) => string | undefined;
  empty: (query: string, loading: boolean) => ReactNode;
  label: string;
}) {
  const List = forwardRef<SuggestionListHandle, SuggestionListProps<I>>(function SuggestionList({ items, command, query, loading }, ref) {
    const [index, setIndex] = useState(0);
    const listRef = useRef<HTMLDivElement>(null);
    useEffect(() => setIndex(0), [items]);
    useLayoutEffect(() => {
      listRef.current?.querySelector<HTMLElement>(`[data-index="${index}"]`)?.scrollIntoView({ block: 'nearest' });
    }, [index]);

    useImperativeHandle(ref, () => ({
      onKeyDown: (e) => {
        if (!items.length) return false;
        if (e.key === 'ArrowDown' || (e.key === 'n' && e.ctrlKey)) {
          setIndex((i) => (i + 1) % items.length);
          return true;
        }
        if (e.key === 'ArrowUp' || (e.key === 'p' && e.ctrlKey)) {
          setIndex((i) => (i - 1 + items.length) % items.length);
          return true;
        }
        if (e.key === 'Enter' || e.key === 'Tab') {
          const item = items[index];
          if (item) command(item);
          return true;
        }
        return false;
      },
    }));

    const activeId = items[index] ? `sugg-${opts.getKey(items[index]!)}` : undefined;
    let lastGroup: string | undefined;
    return (
      <div className="ink-suggest iw-pop" role="listbox" aria-label={opts.label} aria-activedescendant={activeId} ref={listRef}>
        {items.length === 0 ? (
          <div className="ink-suggest__empty">{opts.empty(query, loading)}</div>
        ) : (
          items.map((item, i) => {
            const group = opts.getGroup?.(item);
            const header = group && group !== lastGroup ? group : null;
            lastGroup = group;
            const key = opts.getKey(item);
            return (
              <div key={key} role="presentation">
                {header && <div className="ink-suggest__group">{header}</div>}
                <button
                  type="button"
                  id={`sugg-${key}`}
                  role="option"
                  aria-selected={i === index}
                  data-index={i}
                  className={cn('ink-suggest__item', i === index && 'is-active')}
                  onMouseEnter={() => setIndex(i)}
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => command(item)}
                >
                  {opts.renderItem(item, i === index)}
                </button>
              </div>
            );
          })
        )}
      </div>
    );
  });
  return List;
}
