import type { Editor } from '@tiptap/react';
import { Sparkles, Wand2, Type, Minus, Plus, FileText, Languages, Zap, Palette } from 'lucide-react';
import { AI_TONES } from '@inkwell/shared';
import { DropdownMenuPrimitive as M } from '@/components/ui';
import { cn } from '@/components/ui/cn';
import { runAi, AI_COLOR, type RunAiOptions } from './controller';
import { useAiStore } from './store';
import { AI_LANGUAGES, REWRITE_ACTIONS, SUMMARIZE_SELECTION, TONE_LABELS, toneOption, translateOption } from './actions';

const REWRITE_ICONS = [Wand2, Type, Minus, Plus, FileText];

/** "Ask AI" dropdown in the selection bubble. Action ids come from the shared AI_ACTIONS contract via ./actions. */
export function AiBubbleItems({ editor, docId }: { editor: Editor; docId: string }) {
  const busy = useAiStore((s) => s.session?.status === 'streaming');
  const run = (opts: RunAiOptions) => runAi(editor, docId, opts);

  return (
    <M.Root>
      <M.Trigger asChild>
        <button type="button" className={cn('ink-ai-bubble-trigger', busy && 'ink-ai-bubble-trigger--busy')} aria-label="AI actions" disabled={busy}>
          <Sparkles className="size-3.5" style={{ color: AI_COLOR }} />
        </button>
      </M.Trigger>
      <M.Portal>
        <M.Content className="ink-dropdown ink-ai-bubble-dropdown" align="end" sideOffset={4}>
          <M.Label className="ink-ai-bubble__section-label">Writing</M.Label>
          {REWRITE_ACTIONS.map((a, i) => {
            const Icon = REWRITE_ICONS[i] ?? Wand2;
            return (
              <M.Item key={a.action} onSelect={() => run(a)}>
                <Icon className="size-3.5" />
                <span>{a.label}</span>
              </M.Item>
            );
          })}
          <M.Sub>
            <M.SubTrigger>
              <Palette className="size-3.5" />
              <span>Change tone</span>
            </M.SubTrigger>
            <M.Portal>
              <M.SubContent className="ink-dropdown">
                {AI_TONES.map((t) => (
                  <M.Item key={t} onSelect={() => run(toneOption(t))}>
                    {TONE_LABELS[t]}
                  </M.Item>
                ))}
              </M.SubContent>
            </M.Portal>
          </M.Sub>
          <M.Sub>
            <M.SubTrigger>
              <Languages className="size-3.5" />
              <span>Translate</span>
            </M.SubTrigger>
            <M.Portal>
              <M.SubContent className="ink-dropdown ink-ai-bubble-dropdown">
                {AI_LANGUAGES.map((l) => (
                  <M.Item key={l} onSelect={() => run(translateOption(l))}>
                    {l}
                  </M.Item>
                ))}
              </M.SubContent>
            </M.Portal>
          </M.Sub>
          <M.Separator />
          <M.Item onSelect={() => run(SUMMARIZE_SELECTION)}>
            <FileText className="size-3.5" />
            <span>Summarize</span>
          </M.Item>
          {/* free-text instruction goes through the palette input (no window.prompt) */}
          <M.Item onSelect={() => useAiStore.getState().openPalette()}>
            <Zap className="size-3.5" />
            <span>Custom prompt…</span>
          </M.Item>
        </M.Content>
      </M.Portal>
    </M.Root>
  );
}
