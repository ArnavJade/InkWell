import Mention from '@tiptap/extension-mention';
import { mergeAttributes } from '@tiptap/core';
import { PluginKey } from '@tiptap/pm/state';
import type { User } from '@inkwell/shared';
import { qs } from '@/lib/api';
import { Avatar } from '@/components/ui/Avatar';
import { makeSuggestionList } from './SuggestionList';
import { createSuggestionRenderer } from './suggestionRenderer';

const MentionList = makeSuggestionList<User>({
  label: 'Mention a person',
  getKey: (u) => u.id,
  empty: (q, loading) => (loading ? 'Searching…' : q ? `No people match “${q}”` : 'Type a name or email'),
  renderItem: (u) => (
    <>
      <Avatar name={u.name} src={u.avatarUrl} color={u.color} size={24} />
      <span className="ink-suggest__text">
        <span className="ink-suggest__title">{u.name}</span>
        <span className="ink-suggest__desc">{u.email}</span>
      </span>
    </>
  ),
});

/** @mention people via GET /api/users/search. Same name/attrs as the schema `mention` node. */
export const InkMention = Mention.extend({
  renderHTML({ node, HTMLAttributes }) {
    return [
      'span',
      mergeAttributes({ 'data-type': 'mention', class: 'mention' }, this.options.HTMLAttributes, HTMLAttributes),
      `@${node.attrs.label ?? node.attrs.id ?? ''}`,
    ];
  },
}).configure({
  deleteTriggerWithBackspace: true,
  suggestion: {
    char: '@',
    pluginKey: new PluginKey('inkMention'),
    debounce: 150,
    items: async ({ query, signal }) => {
      if (!query) return [];
      try {
        const res = await fetch(`/api/users/search${qs({ q: query })}`, { credentials: 'same-origin', signal });
        if (!res.ok) return [];
        return ((await res.json()) as User[]).slice(0, 8);
      } catch {
        return [];
      }
    },
    command: ({ editor, range, props }) => {
      const u = props as unknown as User;
      editor
        .chain()
        .focus()
        .insertContentAt(range, [
          { type: 'mention', attrs: { id: u.id, label: u.name, mentionSuggestionChar: '@' } },
          { type: 'text', text: ' ' },
        ])
        .run();
    },
    render: createSuggestionRenderer(MentionList as never, 'ink-suggest-host') as never,
  },
});

