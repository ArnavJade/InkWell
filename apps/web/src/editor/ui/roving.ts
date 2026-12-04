import { useEffect, type RefObject } from 'react';

/**
 * Roving tabindex for role=toolbar: one Tab stop, arrows move between
 * `[data-tb-item]` descendants, Home/End jump to the ends.
 */
export function useRovingToolbar(ref: RefObject<HTMLElement | null>) {
  useEffect(() => {
    const root = ref.current;
    if (!root) return;
    const items = () =>
      Array.from(root.querySelectorAll<HTMLElement>('[data-tb-item]')).filter(
        (el) => !el.hasAttribute('disabled') && el.offsetParent !== null,
      );
    let active = 0;
    const sync = () => {
      const list = items();
      if (!list.length) return;
      active = Math.min(active, list.length - 1);
      list.forEach((el, i) => el.setAttribute('tabindex', i === active ? '0' : '-1'));
    };
    const onFocusIn = (e: FocusEvent) => {
      const list = items();
      const i = list.indexOf(e.target as HTMLElement);
      if (i >= 0) {
        active = i;
        sync();
      }
    };
    const onKey = (e: KeyboardEvent) => {
      const list = items();
      const cur = list.indexOf(document.activeElement as HTMLElement);
      if (cur < 0) return;
      // let text inputs keep caret keys
      if ((e.target as HTMLElement).tagName === 'INPUT' && (e.key === 'ArrowLeft' || e.key === 'ArrowRight')) {
        const input = e.target as HTMLInputElement;
        const atEdge = e.key === 'ArrowLeft' ? input.selectionStart === 0 : input.selectionEnd === input.value.length;
        if (!atEdge) return;
      }
      let next = -1;
      if (e.key === 'ArrowRight') next = (cur + 1) % list.length;
      else if (e.key === 'ArrowLeft') next = (cur - 1 + list.length) % list.length;
      else if (e.key === 'Home') next = 0;
      else if (e.key === 'End') next = list.length - 1;
      if (next >= 0) {
        e.preventDefault();
        active = next;
        sync();
        list[next]!.focus();
      }
    };
    sync();
    const mo = new MutationObserver(() => sync());
    mo.observe(root, { childList: true, subtree: true });
    root.addEventListener('focusin', onFocusIn);
    root.addEventListener('keydown', onKey);
    return () => {
      mo.disconnect();
      root.removeEventListener('focusin', onFocusIn);
      root.removeEventListener('keydown', onKey);
    };
  }, [ref]);
}
