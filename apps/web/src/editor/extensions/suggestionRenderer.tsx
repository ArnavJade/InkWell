import { ReactRenderer, type Editor } from '@tiptap/react';
import type { SuggestionKeyDownProps, SuggestionProps } from '@tiptap/suggestion';
import type { ComponentType } from 'react';

export interface SuggestionListHandle {
  onKeyDown: (e: KeyboardEvent) => boolean;
}

export interface SuggestionListProps<I> {
  items: I[];
  query: string;
  loading: boolean;
  command: (item: I) => void;
  editor: Editor;
}

/**
 * Generic React renderer for @tiptap/suggestion popups. Uses the v3
 * `props.mount` helper (Floating UI + autoUpdate + outside-click dismiss).
 */
export function createSuggestionRenderer<I>(
  Component: ComponentType<SuggestionListProps<I> & { ref?: React.Ref<SuggestionListHandle> }>,
  className: string,
) {
  return () => {
    let renderer: ReactRenderer<SuggestionListHandle, SuggestionListProps<I>> | null = null;
    let unmount: (() => void) | null = null;

    const toProps = (p: SuggestionProps<I, I>): SuggestionListProps<I> => ({
      items: p.items,
      query: p.query,
      loading: p.loading,
      command: (item: I) => p.command(item),
      editor: p.editor,
    });

    return {
      onStart: (p: SuggestionProps<I, I>) => {
        renderer = new ReactRenderer(Component as ComponentType<SuggestionListProps<I>>, {
          editor: p.editor,
          props: toProps(p),
          className,
        });
        renderer.element.style.zIndex = '70';
        if (!p.clientRect) return;
        unmount = p.mount(renderer.element);
      },
      onUpdate: (p: SuggestionProps<I, I>) => {
        renderer?.updateProps(toProps(p));
      },
      onKeyDown: (p: SuggestionKeyDownProps) => {
        if (p.event.key === 'Escape') {
          unmount?.();
          unmount = null;
          return false;
        }
        return renderer?.ref?.onKeyDown(p.event) ?? false;
      },
      onExit: () => {
        unmount?.();
        unmount = null;
        renderer?.destroy();
        renderer = null;
      },
    };
  };
}
