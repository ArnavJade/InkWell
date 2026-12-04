import { useEffect, useRef, useState } from 'react';
import type { Editor } from '@tiptap/react';
import { X, Send, Loader2, Copy, Sparkles, Square, Trash2, CornerDownLeft } from 'lucide-react';
import { cn } from '@/components/ui/cn';
import { toast } from '@/components/ui/toast';
import { useAiStore, type ChatMessage } from './store';
import { streamAi } from './lib/stream';
import { documentText, selectionText } from './lib/context';
import { loadMarkdown, type MarkdownLib } from './lib/markdown';
import { AI_COLOR } from './controller';

const SUGGESTIONS = ['Summarize this document', 'What are the key points?', 'Suggest a better title', 'List the action items'];
/** aiRequestSchema allows 40 history messages of ≤ 20k chars. */
const MAX_HISTORY = 40;
const MAX_MESSAGE = 20_000;
const EMPTY: ChatMessage[] = [];

let chatAbort: AbortController | null = null;

/** Side panel chat about the document. History is kept per document in the AI store. */
export function AiChatPanel({ editor, docId, onClose }: { editor: Editor; docId: string; open?: boolean; onClose: () => void }) {
  const messages = useAiStore((s) => s.chats[docId] ?? EMPTY);
  const [input, setInput] = useState('');
  const [md, setMd] = useState<MarkdownLib | null>(null);
  const endRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const busy = messages.some((m) => m.status === 'streaming');

  useEffect(() => {
    void loadMarkdown().then(setMd).catch(() => undefined);
    requestAnimationFrame(() => inputRef.current?.focus());
  }, []);
  useEffect(() => {
    // braces matter: newer Chromium's scrollIntoView() returns a Promise, which React would treat as a cleanup
    void endRef.current?.scrollIntoView({ block: 'end' });
  }, [messages]);

  const setChat = (fn: (prev: ChatMessage[]) => ChatMessage[]) => useAiStore.getState().setChat(docId, fn);
  const patch = (id: string, p: Partial<ChatMessage>) => setChat((prev) => prev.map((m) => (m.id === id ? { ...m, ...p } : m)));

  const send = async (raw: string) => {
    const text = raw.trim().slice(0, MAX_MESSAGE);
    if (!text || busy) return;
    setInput('');
    const user: ChatMessage = { id: crypto.randomUUID(), role: 'user', content: text, status: 'done' };
    const reply: ChatMessage = { id: crypto.randomUUID(), role: 'assistant', content: '', status: 'streaming' };
    const history = [...messages.filter((m) => m.status !== 'error' && m.content), user]
      .slice(-MAX_HISTORY)
      .map((m) => ({ role: m.role, content: m.content.slice(0, MAX_MESSAGE) }));
    setChat((prev) => [...prev, user, reply]);

    const { from, to, empty } = editor.state.selection;
    chatAbort?.abort();
    const ctrl = new AbortController();
    chatAbort = ctrl;
    let raf = 0;
    let pending = '';
    try {
      const full = await streamAi(
        { docId, action: 'chat', context: documentText(editor), selection: empty ? '' : selectionText(editor, from, to), messages: history },
        (_d, all) => {
          pending = all;
          if (!raf) raf = requestAnimationFrame(() => { raf = 0; patch(reply.id, { content: pending }); });
        },
        ctrl.signal,
      );
      if (raf) cancelAnimationFrame(raf);
      patch(reply.id, { content: full, status: 'done' });
    } catch (e) {
      if (raf) cancelAnimationFrame(raf);
      patch(reply.id, { content: pending, status: 'error', error: (e as Error).message || 'AI request failed' });
    } finally {
      if (chatAbort === ctrl) chatAbort = null;
    }
  };

  const insert = async (content: string) => {
    if (!editor.isEditable) return;
    const lib = md ?? (await loadMarkdown());
    editor.chain().focus().insertContent(lib.toHtml(content)).run();
    toast.success('Inserted into document');
  };

  const copy = async (content: string) => {
    try {
      await navigator.clipboard.writeText(content);
      toast.success('Copied');
    } catch {
      toast.error('Couldn’t copy to the clipboard');
    }
  };

  return (
    <section className="ink-ai-chat-panel" aria-label="Chat with AI">
      <header className="ink-ai-chat-panel__header">
        <div className="ink-ai-chat-panel__title">
          <Sparkles className="size-4" style={{ color: AI_COLOR }} aria-hidden />
          <h2>Chat with AI</h2>
          {busy && <Loader2 className="size-4 animate-spin" aria-label="AI is writing" />}
        </div>
        <div className="flex items-center gap-1">
          {messages.length > 0 && (
            <button type="button" className="ink-ai-chat-panel__close" aria-label="Clear chat" title="Clear chat" disabled={busy} onClick={() => setChat(() => [])}>
              <Trash2 className="size-4" />
            </button>
          )}
          <button type="button" className="ink-ai-chat-panel__close" aria-label="Close AI chat" onClick={onClose}>
            <X className="size-4" />
          </button>
        </div>
      </header>

      <div className="ink-ai-chat-panel__messages" role="log" aria-live="polite" aria-relevant="additions">
        {messages.length === 0 ? (
          <div className="ink-ai-chat-panel__empty">
            <Sparkles className="size-10" style={{ color: AI_COLOR }} aria-hidden />
            <p>Ask anything about this document</p>
            <ul className="ink-ai-chat-panel__suggestions">
              {SUGGESTIONS.map((s) => (
                <li key={s}>
                  <button type="button" className="ink-btn ink-btn--ghost ink-btn--xs" onClick={() => void send(s)}>
                    {s}
                  </button>
                </li>
              ))}
            </ul>
          </div>
        ) : (
          messages.map((m) => (
            <div key={m.id} className={cn('ink-ai-chat-panel__message', `ink-ai-chat-panel__message--${m.role}`)}>
              <div className="ink-ai-chat-panel__message-avatar" aria-hidden>
                {m.role === 'user' ? <span className="ink-ai-chat-panel__user-initial">You</span> : <Sparkles className="size-4" style={{ color: AI_COLOR }} />}
              </div>
              <div className="ink-ai-chat-panel__message-content">
                <span className="sr-only">{m.role === 'user' ? 'You said:' : 'AI replied:'}</span>
                {m.role === 'assistant' && md && m.content ? (
                  // marked → DOMPurify (lib/markdown) – never raw model output
                  <div className="ink-ai-chat-panel__message-text ink-prose" dangerouslySetInnerHTML={{ __html: md.toHtml(m.content) }} />
                ) : (
                  <div className="ink-ai-chat-panel__message-text whitespace-pre-wrap">{m.content || (m.status === 'streaming' ? 'Thinking…' : '')}</div>
                )}
                {m.status === 'error' && (
                  <p role="alert" className="text-xs" style={{ color: 'var(--danger, #dc2626)' }}>
                    {m.error}
                  </p>
                )}
                {m.role === 'assistant' && m.status === 'done' && m.content && (
                  <div className="ink-ai-chat-panel__message-actions">
                    <button type="button" className="ink-btn ink-btn--ghost ink-btn--xs" onClick={() => void copy(m.content)}>
                      <Copy className="size-3.5" aria-hidden /> Copy
                    </button>
                    {editor.isEditable && (
                      <button type="button" className="ink-btn ink-btn--primary ink-btn--xs" onClick={() => void insert(m.content)}>
                        <CornerDownLeft className="size-3.5" aria-hidden /> Insert
                      </button>
                    )}
                  </div>
                )}
              </div>
            </div>
          ))
        )}
        <div ref={endRef} />
      </div>

      <form
        className="ink-ai-chat-panel__input"
        onSubmit={(e) => {
          e.preventDefault();
          void send(input);
        }}
      >
        <textarea
          ref={inputRef}
          value={input}
          maxLength={MAX_MESSAGE}
          onChange={(e) => setInput(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
              e.preventDefault();
              void send(input);
            }
          }}
          aria-label="Message"
          placeholder="Ask about this document…"
          rows={3}
          className="ink-ai-chat-panel__textarea"
        />
        <div className="ink-ai-chat-panel__input-actions">
          {busy ? (
            <button type="button" className="ink-btn ink-btn--ghost ink-btn--sm" onClick={() => chatAbort?.abort()}>
              <Square className="size-3.5" aria-hidden /> Stop
            </button>
          ) : (
            <button type="submit" className="ink-btn ink-btn--primary" aria-label="Send" disabled={!input.trim()}>
              <Send className="size-4" />
            </button>
          )}
        </div>
      </form>
    </section>
  );
}
