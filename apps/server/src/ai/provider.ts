/**
 * LLM provider abstraction. One real implementation targets any
 * OpenAI-compatible `/chat/completions` endpoint (OpenAI, DeepSeek, Groq,
 * OpenRouter, Ollama, vLLM, LM Studio...). The MockProvider is deterministic
 * and action-aware so e2e tests and offline demos produce useful output.
 */
import type { Config } from '../config.ts';

export type ChatRole = 'system' | 'user' | 'assistant';
export interface ChatMessage {
  role: ChatRole;
  content: string;
}
export interface StreamOptions {
  signal: AbortSignal;
  temperature?: number;
  maxTokens?: number;
}
export interface AiProvider {
  readonly name: string;
  stream(messages: ChatMessage[], opts: StreamOptions): AsyncIterable<string>;
}

export class AiProviderError extends Error {
  constructor(message: string, public status?: number) {
    super(message);
  }
}

// ---------------------------------------------------------------- SSE parsing
/**
 * Incremental parser for an OpenAI-style SSE body. Feed decoded text chunks;
 * returns the content deltas found in complete events, and `done` when the
 * `[DONE]` sentinel was seen.
 */
export class OpenAISseParser {
  private buf = '';
  done = false;

  push(chunk: string): string[] {
    this.buf += chunk;
    const out: string[] = [];
    let idx: number;
    // events are separated by a blank line; tolerate \r\n
    while ((idx = this.buf.search(/\r?\n/)) >= 0) {
      const line = this.buf.slice(0, idx);
      this.buf = this.buf.slice(idx + (this.buf[idx] === '\r' ? 2 : 1));
      const d = this.parseLine(line);
      if (d) out.push(d);
      if (this.done) break;
    }
    return out;
  }

  /** Flush a trailing line without newline at end of stream. */
  end(): string[] {
    const rest = this.buf;
    this.buf = '';
    const d = rest ? this.parseLine(rest) : null;
    return d ? [d] : [];
  }

  private parseLine(raw: string): string | null {
    const line = raw.trim();
    if (!line || line.startsWith(':') || !line.startsWith('data:')) return null;
    const data = line.slice(5).trim();
    if (data === '[DONE]') {
      this.done = true;
      return null;
    }
    try {
      const json = JSON.parse(data) as {
        choices?: { delta?: { content?: string | null }; text?: string }[];
        error?: { message?: string };
      };
      if (json.error) throw new AiProviderError(json.error.message ?? 'Upstream error');
      const c = json.choices?.[0];
      const text = c?.delta?.content ?? c?.text ?? '';
      return text || null;
    } catch (e) {
      if (e instanceof AiProviderError) throw e;
      return null; // ignore malformed keep-alive fragments
    }
  }
}

// ---------------------------------------------------------------- OpenAI-compatible
export interface OpenAIProviderOptions {
  baseUrl: string;
  apiKey: string;
  model: string;
  timeoutMs?: number;
  fetch?: typeof fetch;
}

export class OpenAICompatibleProvider implements AiProvider {
  readonly name = 'openai-compatible';
  constructor(private opts: OpenAIProviderOptions) {}

  async *stream(messages: ChatMessage[], opts: StreamOptions): AsyncIterable<string> {
    const doFetch = this.opts.fetch ?? fetch;
    const timeoutMs = this.opts.timeoutMs ?? 60_000;
    const ctrl = new AbortController();
    let timedOut = false;
    // The timeout is an idle timeout: it is reset on every received chunk.
    let timer = setTimeout(() => {
      timedOut = true;
      ctrl.abort();
    }, timeoutMs);
    const resetTimer = () => {
      clearTimeout(timer);
      timer = setTimeout(() => {
        timedOut = true;
        ctrl.abort();
      }, timeoutMs);
    };
    const onAbort = () => ctrl.abort();
    if (opts.signal.aborted) ctrl.abort();
    else opts.signal.addEventListener('abort', onAbort, { once: true });

    try {
      let res: Response;
      try {
        res = await doFetch(`${this.opts.baseUrl}/chat/completions`, {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            accept: 'text/event-stream',
            ...(this.opts.apiKey ? { authorization: `Bearer ${this.opts.apiKey}` } : {}),
          },
          body: JSON.stringify({
            model: this.opts.model,
            messages,
            stream: true,
            temperature: opts.temperature ?? 0.4,
            ...(opts.maxTokens ? { max_tokens: opts.maxTokens } : {}),
          }),
          signal: ctrl.signal,
        });
      } catch (e) {
        if (timedOut) throw new AiProviderError('The AI provider timed out', 504);
        if (opts.signal.aborted) return;
        throw new AiProviderError(`Could not reach the AI provider: ${(e as Error).message}`, 502);
      }

      if (!res.ok) {
        let detail = '';
        try {
          const text = await res.text();
          try {
            const j = JSON.parse(text) as { error?: { message?: string } | string; message?: string };
            detail = (typeof j.error === 'string' ? j.error : j.error?.message) ?? j.message ?? text;
          } catch {
            detail = text;
          }
        } catch {
          /* ignore */
        }
        detail = detail.replace(/\s+/g, ' ').trim().slice(0, 300);
        throw new AiProviderError(`AI provider error ${res.status}${detail ? `: ${detail}` : ''}`, res.status);
      }
      if (!res.body) throw new AiProviderError('AI provider returned an empty response', 502);

      const parser = new OpenAISseParser();
      const decoder = new TextDecoder();
      const reader = res.body.getReader();
      try {
        while (true) {
          let r: ReadableStreamReadResult<Uint8Array>;
          try {
            r = await reader.read();
          } catch (e) {
            if (timedOut) throw new AiProviderError('The AI provider timed out', 504);
            if (opts.signal.aborted) return;
            throw new AiProviderError(`AI stream interrupted: ${(e as Error).message}`, 502);
          }
          if (r.done) break;
          resetTimer();
          for (const d of parser.push(decoder.decode(r.value, { stream: true }))) yield d;
          if (parser.done) break;
        }
        for (const d of parser.end()) yield d;
      } finally {
        reader.cancel().catch(() => {});
      }
    } finally {
      clearTimeout(timer);
      opts.signal.removeEventListener('abort', onAbort);
    }
  }
}

// ---------------------------------------------------------------- mock
const sleep = (ms: number, signal: AbortSignal) =>
  new Promise<void>((resolve) => {
    if (signal.aborted) return resolve();
    const t = setTimeout(done, ms);
    function done() {
      clearTimeout(t);
      signal.removeEventListener('abort', done);
      resolve();
    }
    signal.addEventListener('abort', done, { once: true });
  });

/** Extract the content of a <tag>…</tag> block from the prompt. */
function tagContent(text: string, tag: string): string {
  const m = text.match(new RegExp(`^<${tag}>\\n([\\s\\S]*?)\\n</${tag}>$`, "m"));
  return m ? m[1]!.trim() : '';
}

const splitSentences = (s: string) => s.match(/[^.!?]+[.!?]*(\s+|$)/g)?.map((x) => x.trim()).filter(Boolean) ?? (s.trim() ? [s.trim()] : []);
const capitalise = (s: string) =>
  s.replace(/(^\s*|[.!?]\s+)([a-z])/g, (_m, p: string, c: string) => p + c.toUpperCase());

function fixGrammar(s: string): string {
  return capitalise(
    s
      .replace(/[ \t]{2,}/g, ' ')
      .replace(/\bi\b/g, 'I')
      .replace(/\bi'(m|ve|ll|d)\b/gi, (_m, x: string) => `I'${x.toLowerCase()}`)
      .replace(/\s+([,.!?;:])/g, '$1')
      .replace(/\bteh\b/g, 'the')
      .replace(/\brecieve\b/g, 'receive'),
  );
}

const FILLERS = /\b(really|basically|actually|just|literally|totally|kind of|sort of)\s+/gi;
function improve(s: string): string {
  return fixGrammar(
    s
      .replace(/\bvery good\b/gi, (m) => (m[0] === 'V' ? 'Excellent' : 'excellent'))
      .replace(/\bvery bad\b/gi, (m) => (m[0] === 'V' ? 'Terrible' : 'terrible'))
      .replace(/\bvery big\b/gi, (m) => (m[0] === 'V' ? 'Enormous' : 'enormous'))
      .replace(FILLERS, ''),
  );
}

function perParagraph(s: string, fn: (p: string) => string): string {
  return s
    .split(/\n{2,}/)
    .map((p) => fn(p))
    .join('\n\n');
}

function mockOutput(messages: ChatMessage[]): string {
  const system = messages.find((m) => m.role === 'system')?.content ?? '';
  const last = [...messages].reverse().find((m) => m.role === 'user')?.content ?? '';
  const action = (last.match(/<action>([\w-]+)<\/action>/)?.[1] ?? (system.includes('document assistant') ? 'chat' : 'custom')) as string;
  const sel = tagContent(last, 'selection');
  const ctx = tagContent(last, 'document') || tagContent(last, 'context');
  const source = sel || ctx;

  switch (action) {
    case 'improve':
      return perParagraph(source, improve);
    case 'fix-grammar':
      return perParagraph(source, fixGrammar);
    case 'simplify':
      return perParagraph(source, (p) => improve(p).replace(/\b(utilize|utilise)\b/gi, 'use').replace(/\bin order to\b/gi, 'to'));
    case 'shorten':
      return perParagraph(source, (p) => {
        const s = splitSentences(p);
        if (s.length <= 1) {
          const words = p.split(/\s+/);
          return words.slice(0, Math.max(3, Math.ceil(words.length / 2))).join(' ').replace(/[,;:]?$/, '') + (words.length > 3 ? '.' : '');
        }
        return s.slice(0, Math.ceil(s.length / 2)).join(' ');
      });
    case 'expand':
      return `${source.trim()}${source.trim() ? '\n\n' : ''}This point deserves further elaboration: it shapes how the rest of the document should be read, and it is supported by the surrounding context.`;
    case 'tone': {
      const tone = last.match(/<tone>(\w+)<\/tone>/)?.[1] ?? 'professional';
      return perParagraph(source, (p) => `${improve(p)}`).replace(/^/, tone === 'casual' || tone === 'friendly' ? 'Hey! ' : '');
    }
    case 'translate': {
      const lang = last.match(/<language>([^<]+)<\/language>/)?.[1] ?? 'English';
      return perParagraph(source, (p) => `[${lang}] ${p}`);
    }
    case 'summarize': {
      const paras = source.split(/\n{2,}|\n/).map((p) => p.trim()).filter(Boolean);
      const bullets = paras.map((p) => splitSentences(p)[0]).filter(Boolean).slice(0, 8);
      return bullets.length ? bullets.map((b) => `- ${b}`).join('\n') : '- The document is empty.';
    }
    case 'continue':
      return 'Building on this, the next step is to outline the key considerations in more detail. Each of them has practical consequences, and together they point toward a clear and actionable plan.';
    case 'chat': {
      const doc = tagContent(system + '\n' + last, 'document') || ctx;
      const first = doc.split('\n').map((l) => l.trim()).find(Boolean);
      const question = last.replace(/<[^>]+>[\s\S]*?<\/[^>]+>/g, '').trim().split('\n').pop()?.trim() ?? '';
      return first
        ? `Based on the document, which begins with "${first.slice(0, 120)}", here is my answer${question ? ` to "${question.slice(0, 80)}"` : ''}:\n\n- The document's main point is stated in its opening.\n- The remaining sections support and expand on it.`
        : 'Based on the document, there is no content yet. Start writing and ask me again!';
    }
    case 'custom':
    default: {
      const instr = tagContent(last, 'instruction');
      if (!sel) return `Here is a draft for "${instr.slice(0, 80) || 'your request'}":\n\nThis section introduces the topic, explains why it matters, and highlights the most important points for the reader.`;
      return perParagraph(sel, improve);
    }
  }
}

export class MockProvider implements AiProvider {
  readonly name = 'mock';
  constructor(private delayMs = 15) {}

  async *stream(messages: ChatMessage[], opts: StreamOptions): AsyncIterable<string> {
    const out = mockOutput(messages);
    // stream in small word-ish chunks
    const chunks = out.match(/\S+\s*|\s+/g) ?? [];
    for (let i = 0; i < chunks.length; i += 2) {
      if (opts.signal.aborted) return;
      await sleep(this.delayMs, opts.signal);
      if (opts.signal.aborted) return;
      yield chunks.slice(i, i + 2).join('');
    }
  }
}

export function createProvider(config: Config): AiProvider {
  if (config.ai.mock) return new MockProvider(Number(process.env.AI_MOCK_DELAY_MS ?? 15));
  return new OpenAICompatibleProvider({ baseUrl: config.ai.baseUrl, apiKey: config.ai.apiKey, model: config.ai.model });
}
