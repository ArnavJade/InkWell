import { Extension } from '@tiptap/core';
import { Plugin, PluginKey, TextSelection, type EditorState } from '@tiptap/pm/state';
import { Decoration, DecorationSet } from '@tiptap/pm/view';
import type { Node as PMNode } from '@tiptap/pm/model';

export interface FindMatch {
  from: number;
  to: number;
}

export interface FindState {
  query: string;
  caseSensitive: boolean;
  regex: boolean;
  matches: FindMatch[];
  current: number;
  error: string | null;
  deco: DecorationSet;
}

export const findKey = new PluginKey<FindState>('inkFind');

type FindMeta = Partial<Pick<FindState, 'query' | 'caseSensitive' | 'regex' | 'current'>> & { clear?: boolean };

declare module '@tiptap/core' {
  interface Commands<ReturnType> {
    findReplace: {
      setFindQuery: (query: string) => ReturnType;
      setFindOptions: (opts: { caseSensitive?: boolean; regex?: boolean }) => ReturnType;
      findNext: () => ReturnType;
      findPrev: () => ReturnType;
      replaceCurrent: (replacement: string) => ReturnType;
      replaceAll: (replacement: string) => ReturnType;
      clearFind: () => ReturnType;
    };
  }
}

function buildRegex(query: string, caseSensitive: boolean, regex: boolean): RegExp | string {
  const flags = caseSensitive ? 'gu' : 'giu';
  try {
    return new RegExp(regex ? query : query.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), flags);
  } catch (e) {
    return (e as Error).message;
  }
}

/** Search text per textblock so matches never span block boundaries. */
function search(doc: PMNode, query: string, caseSensitive: boolean, regex: boolean): { matches: FindMatch[]; error: string | null } {
  if (!query) return { matches: [], error: null };
  const re = buildRegex(query, caseSensitive, regex);
  if (typeof re === 'string') return { matches: [], error: re };
  const matches: FindMatch[] = [];
  doc.descendants((node, pos) => {
    if (!node.isTextblock) return true;
    // Map text offsets -> doc positions (inline atoms count as one placeholder char).
    let text = '';
    const offsets: number[] = [];
    node.forEach((child, offset) => {
      const start = pos + 1 + offset;
      if (child.isText) {
        for (let i = 0; i < child.text!.length; i++) offsets.push(start + i);
        text += child.text;
      } else {
        offsets.push(start);
        text += '\uFFFC';
      }
    });
    offsets.push(pos + 1 + node.content.size);
    re.lastIndex = 0;
    let m: RegExpExecArray | null;
    while ((m = re.exec(text))) {
      if (m[0].length === 0) {
        re.lastIndex++;
        continue;
      }
      matches.push({ from: offsets[m.index]!, to: offsets[m.index + m[0].length - 1]! + 1 });
      if (matches.length > 5000) return false;
    }
    return false;
  });
  return { matches, error: null };
}

function decorate(doc: PMNode, matches: FindMatch[], current: number) {
  return DecorationSet.create(
    doc,
    matches.map((m, i) => Decoration.inline(m.from, m.to, { class: i === current ? 'find-match find-match--current' : 'find-match' })),
  );
}

function compute(state: EditorState | { doc: PMNode; selection: { from: number } }, prev: FindState, next: Partial<FindState>): FindState {
  const s = { ...prev, ...next };
  const { matches, error } = search(state.doc, s.query, s.caseSensitive, s.regex);
  let current = s.current;
  if (next.current === undefined) {
    // keep the current match near the selection
    const from = state.selection.from;
    const idx = matches.findIndex((m) => m.to >= from);
    current = matches.length ? (idx === -1 ? 0 : idx) : -1;
    if (prev.matches.length && prev.current >= 0 && next.query === undefined && matches.length) current = Math.min(prev.current, matches.length - 1);
  }
  if (current >= matches.length) current = matches.length ? 0 : -1;
  return { ...s, matches, current, error, deco: decorate(state.doc, matches, current) };
}

const empty: FindState = { query: '', caseSensitive: false, regex: false, matches: [], current: -1, error: null, deco: DecorationSet.empty };

function scrollToMatch(view: import('@tiptap/pm/view').EditorView, m: FindMatch | undefined) {
  if (!m) return;
  requestAnimationFrame(() => {
    const el = view.dom.querySelector('.find-match--current');
    el?.scrollIntoView({ block: 'center', behavior: 'smooth' });
  });
}

function expandReplacement(replacement: string, match: string, s: FindState) {
  if (!s.regex) return replacement;
  const re = buildRegex(s.query, s.caseSensitive, true);
  if (typeof re === 'string') return replacement;
  re.lastIndex = 0;
  return match.replace(re, replacement);
}

export const FindReplace = Extension.create({
  name: 'findReplace',

  addCommands() {
    return {
      setFindQuery:
        (query) =>
        ({ tr, dispatch }) => {
          dispatch?.(tr.setMeta(findKey, { query } satisfies FindMeta));
          return true;
        },
      setFindOptions:
        (opts) =>
        ({ tr, dispatch }) => {
          dispatch?.(tr.setMeta(findKey, opts satisfies FindMeta));
          return true;
        },
      findNext:
        () =>
        ({ state, tr, dispatch, view }) => {
          const s = findKey.getState(state);
          if (!s || !s.matches.length) return false;
          const current = (s.current + 1) % s.matches.length;
          if (dispatch) {
            dispatch(tr.setMeta(findKey, { current } satisfies FindMeta));
            scrollToMatch(view, s.matches[current]);
          }
          return true;
        },
      findPrev:
        () =>
        ({ state, tr, dispatch, view }) => {
          const s = findKey.getState(state);
          if (!s || !s.matches.length) return false;
          const current = (s.current - 1 + s.matches.length) % s.matches.length;
          if (dispatch) {
            dispatch(tr.setMeta(findKey, { current } satisfies FindMeta));
            scrollToMatch(view, s.matches[current]);
          }
          return true;
        },
      replaceCurrent:
        (replacement) =>
        ({ state, tr, dispatch }) => {
          const s = findKey.getState(state);
          const m = s?.matches[s.current];
          if (!s || !m) return false;
          if (dispatch) {
            const text = expandReplacement(replacement, state.doc.textBetween(m.from, m.to, '', '\uFFFC'), s);
            const marks = state.doc.resolve(m.from).marksAcross(state.doc.resolve(m.to)) ?? undefined;
            if (text) tr.replaceWith(m.from, m.to, state.schema.text(text, marks));
            else tr.delete(m.from, m.to);
            tr.setSelection(TextSelection.create(tr.doc, m.from + text.length));
            dispatch(tr);
          }
          return true;
        },
      replaceAll:
        (replacement) =>
        ({ state, tr, dispatch }) => {
          const s = findKey.getState(state);
          if (!s || !s.matches.length) return false;
          if (dispatch) {
            // Replace back-to-front so earlier positions stay valid.
            for (let i = s.matches.length - 1; i >= 0; i--) {
              const m = s.matches[i]!;
              const text = expandReplacement(replacement, state.doc.textBetween(m.from, m.to, '', '\uFFFC'), s);
              const marks = state.doc.resolve(m.from).marksAcross(state.doc.resolve(m.to)) ?? undefined;
              if (text) tr.replaceWith(m.from, m.to, state.schema.text(text, marks));
              else tr.delete(m.from, m.to);
            }
            dispatch(tr);
          }
          return true;
        },
      clearFind:
        () =>
        ({ tr, dispatch }) => {
          dispatch?.(tr.setMeta(findKey, { clear: true } satisfies FindMeta));
          return true;
        },
    };
  },

  addProseMirrorPlugins() {
    return [
      new Plugin<FindState>({
        key: findKey,
        state: {
          init: () => empty,
          apply(tr, prev, _old, newState) {
            const meta = tr.getMeta(findKey) as FindMeta | undefined;
            if (meta?.clear) return { ...empty, caseSensitive: prev.caseSensitive, regex: prev.regex };
            if (meta) {
              const { clear: _c, ...rest } = meta;
              return compute(newState, prev, rest);
            }
            if (tr.docChanged && prev.query) {
              return compute(newState, prev, {});
            }
            return prev;
          },
        },
        props: {
          decorations(state) {
            return findKey.getState(state)?.deco;
          },
        },
      }),
    ];
  },
});
