/**
 * Client for POST /api/ai/stream (fetch + ReadableStream SSE parser).
 * EventSource can't be used because the request is a POST with a JSON body.
 */
import type { AiRequest, AiStreamEvent } from '@inkwell/shared';

/** AiRequest as accepted by the server (fields with defaults may be omitted). */
export type AiRequestInput = Omit<AiRequest, 'selection' | 'context'> & { selection?: string; context?: string };

export class AiStreamError extends Error {
  constructor(message: string, public status?: number) {
    super(message);
  }
}

/**
 * Incremental SSE parser: feed text, get complete events back. Comment lines
 * (heartbeats) and unknown fields are ignored.
 */
export class SseEventParser {
  private buf = '';
  push(chunk: string): AiStreamEvent[] {
    this.buf += chunk;
    const out: AiStreamEvent[] = [];
    let m: RegExpExecArray | null;
    const sep = /\r?\n\r?\n/;
    while ((m = sep.exec(this.buf))) {
      const block = this.buf.slice(0, m.index);
      this.buf = this.buf.slice(m.index + m[0].length);
      const ev = parseBlock(block);
      if (ev) out.push(ev);
    }
    return out;
  }
  end(): AiStreamEvent[] {
    const ev = parseBlock(this.buf);
    this.buf = '';
    return ev ? [ev] : [];
  }
}

function parseBlock(block: string): AiStreamEvent | null {
  const data = block
    .split(/\r?\n/)
    .filter((l) => l.startsWith('data:'))
    .map((l) => l.slice(5).replace(/^ /, ''))
    .join('\n');
  if (!data) return null;
  try {
    const ev = JSON.parse(data) as AiStreamEvent;
    return ev && typeof ev === 'object' && 'type' in ev ? ev : null;
  } catch {
    return null;
  }
}

/**
 * Stream an AI completion. Calls `onDelta(text, full)` for every chunk and
 * resolves with the full text when the server sends `done`. Rejects with
 * AiStreamError on HTTP / stream errors. When `signal` aborts it resolves with
 * whatever text arrived so far.
 */
export async function streamAi(
  req: AiRequestInput,
  onDelta: (text: string, full: string) => void,
  signal?: AbortSignal,
): Promise<string> {
  let res: Response;
  try {
    res = await fetch('/api/ai/stream', {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'content-type': 'application/json', accept: 'text/event-stream' },
      body: JSON.stringify(req),
      signal,
    });
  } catch (e) {
    if (signal?.aborted) return '';
    throw new AiStreamError(`Network error: ${(e as Error).message}`);
  }
  if (!res.ok) {
    let msg = res.statusText || 'AI request failed';
    try {
      const j = (await res.json()) as { error?: string };
      if (j?.error) msg = j.error;
    } catch {
      /* ignore */
    }
    if (res.status === 401) msg = 'Your session has expired. Please sign in again.';
    if (res.status === 403) msg = 'You need edit access to use AI on this document.';
    throw new AiStreamError(msg, res.status);
  }
  if (!res.body) throw new AiStreamError('Empty response from server');

  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  const parser = new SseEventParser();
  let full = '';
  const handle = (ev: AiStreamEvent): boolean => {
    if (ev.type === 'delta') {
      full += ev.text;
      onDelta(ev.text, full);
      return false;
    }
    if (ev.type === 'error') throw new AiStreamError(ev.message || 'AI request failed');
    return true; // done
  };
  try {
    while (true) {
      let r: ReadableStreamReadResult<Uint8Array>;
      try {
        r = await reader.read();
      } catch (e) {
        if (signal?.aborted) return full;
        throw new AiStreamError(`Connection lost: ${(e as Error).message}`);
      }
      if (r.done) break;
      for (const ev of parser.push(decoder.decode(r.value, { stream: true }))) if (handle(ev)) return full;
    }
    for (const ev of parser.end()) if (handle(ev)) return full;
  } finally {
    reader.cancel().catch(() => {});
  }
  if (signal?.aborted) return full;
  throw new AiStreamError('The AI response ended unexpectedly');
}
