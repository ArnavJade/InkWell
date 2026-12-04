/**
 * POST /api/ai/stream: streams an AI completion as Server-Sent Events.
 *   data: {"type":"delta","text":"..."}
 *   data: {"type":"done"}
 *   data: {"type":"error","message":"..."}
 */
import { aiRequestSchema, type AiStreamEvent } from '@inkwell/shared';
import { parse, type RegisterFn } from '../lib/context.ts';
import { requireUser } from '../auth/session.ts';
import { requireDocRole } from '../lib/permissions.ts';
import { createProvider, type AiProvider } from './provider.ts';
import { buildMessages, EDIT_ACTIONS } from './prompts.ts';

const HEARTBEAT_MS = 15_000;

/** Simple in-memory sliding-window limiter keyed by user id. */
export class SlidingWindowLimiter {
  private hits = new Map<string, number[]>();
  constructor(public limit: number, public windowMs = 60_000) {}

  /** Returns 0 when allowed, otherwise ms until the next slot frees up. */
  take(key: string, now = Date.now()): number {
    const arr = (this.hits.get(key) ?? []).filter((t) => now - t < this.windowMs);
    if (arr.length >= this.limit) {
      this.hits.set(key, arr);
      return this.windowMs - (now - arr[0]!);
    }
    arr.push(now);
    this.hits.set(key, arr);
    if (this.hits.size > 10_000) this.prune(now);
    return 0;
  }

  private prune(now: number) {
    for (const [k, v] of this.hits) if (!v.some((t) => now - t < this.windowMs)) this.hits.delete(k);
  }
}

let providerOverride: AiProvider | null = null;
/** Test hook: force a provider for subsequently registered apps (null to reset). */
export function setAiProviderOverride(p: AiProvider | null) {
  providerOverride = p;
}

export const register: RegisterFn = async (app, ctx) => {
  const provider = providerOverride ?? createProvider(ctx.config);
  const limiter = new SlidingWindowLimiter(Number(process.env.AI_RATE_LIMIT_PER_MIN ?? 30) || 30);

  app.post('/ai/stream', async (req, reply) => {
    const user = requireUser(ctx.db, req);
    const body = parse(aiRequestSchema, req.body);
    requireDocRole(ctx.db, body.docId, user.id, EDIT_ACTIONS.has(body.action) ? 'editor' : 'viewer');

    const wait = limiter.take(user.id);
    if (wait > 0) {
      const secs = Math.ceil(wait / 1000);
      return reply
        .code(429)
        .header('retry-after', String(secs))
        .send({ error: `Too many AI requests. Try again in ${secs}s.` });
    }

    const { messages, temperature, maxTokens } = buildMessages(body);
    const abort = new AbortController();
    let finished = false;

    reply.hijack();
    const res = reply.raw;
    res.writeHead(200, {
      'content-type': 'text/event-stream; charset=utf-8',
      'cache-control': 'no-cache, no-transform',
      connection: 'keep-alive',
      'x-accel-buffering': 'no',
    });
    res.flushHeaders?.();

    const send = (ev: AiStreamEvent) => {
      if (!res.writableEnded && !res.destroyed) res.write(`data: ${JSON.stringify(ev)}\n\n`);
    };
    const heartbeat = setInterval(() => {
      if (!res.writableEnded && !res.destroyed) res.write(': ping\n\n');
    }, HEARTBEAT_MS);

    const onClose = () => {
      if (!finished) abort.abort();
    };
    // `res` close fires when the client disconnects (req close fires early for consumed bodies).
    res.on('close', onClose);
    req.raw.on('aborted', onClose);

    try {
      for await (const text of provider.stream(messages, { signal: abort.signal, temperature, maxTokens })) {
        if (abort.signal.aborted) break;
        send({ type: 'delta', text });
      }
      if (!abort.signal.aborted) send({ type: 'done' });
    } catch (e) {
      if (!abort.signal.aborted) {
        req.log.warn({ err: e }, 'ai stream failed');
        send({ type: 'error', message: (e as Error).message || 'AI request failed' });
      }
    } finally {
      finished = true;
      clearInterval(heartbeat);
      res.off('close', onClose);
      if (!res.writableEnded) res.end();
    }
  });
};
