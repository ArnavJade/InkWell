/**
 * Builds the Fastify app. Each feature module exposes `register(app, ctx)`.
 * Order matters only for collab (it attaches the WebSocket upgrade handler).
 */
import fs from 'node:fs';
import path from 'node:path';
import Fastify, { type FastifyInstance } from 'fastify';
import cookie from '@fastify/cookie';
import multipart from '@fastify/multipart';
import rateLimit from '@fastify/rate-limit';
import fastifyStatic from '@fastify/static';
import { MAX_UPLOAD_BYTES } from '@inkwell/shared';
import { loadConfig, type Config } from './config.ts';
import { openDb } from './db/index.ts';
import { HttpError, type AppContext } from './lib/context.ts';
import { reconcileAdmins } from './lib/platform.ts';
import { register as registerAuth } from './auth/routes.ts';
import { register as registerDocs } from './routes/docs.ts';
import { register as registerFolders } from './routes/folders.ts';
import { register as registerSharing } from './routes/sharing.ts';
import { register as registerMedia } from './routes/media.ts';
import { register as registerVersions } from './collab/versions.ts';
import { register as registerComments } from './collab/comments.ts';
import { register as registerCollab } from './collab/server.ts';
import { register as registerIo } from './io/routes.ts';
import { closePdfBrowser } from './io/pdf.ts';
import { register as registerAi } from './ai/routes.ts';
import { register as registerAccess } from './routes/access.ts';
import { register as registerNotifications } from './routes/notifications.ts';
import { register as registerStorage } from './routes/storage.ts';
import { register as registerAdmin } from './admin/routes.ts';

export async function buildApp(overrides: Partial<Config> = {}): Promise<{ app: FastifyInstance; ctx: AppContext }> {
  const config = loadConfig(overrides);
  fs.mkdirSync(config.uploadsDir, { recursive: true });
  const db = openDb(config.dbFile);
  reconcileAdmins(db, config.isProd);
  const ctx: AppContext = { config, db };

  const app = Fastify({
    logger: process.env.NODE_ENV === 'test' ? false : { level: process.env.LOG_LEVEL ?? 'info' },
    bodyLimit: 10 * 1024 * 1024,
    // Trusting every hop would let clients pick their own IP via X-Forwarded-For (rate-limit bypass).
    trustProxy: config.trustProxy || false,
  });

  await app.register(cookie);
  await app.register(multipart, { limits: { fileSize: MAX_UPLOAD_BYTES, files: 1 } });
  await app.register(rateLimit, { global: false });

  // CSRF defence: state-changing API requests must come from our own origin
  // (SameSite=Lax cookies cover most cases; this blocks the rest).
  app.addHook('onRequest', async (req, reply) => {
    if (!req.url.startsWith('/api/') || ['GET', 'HEAD', 'OPTIONS'].includes(req.method)) return;
    const origin = req.headers.origin;
    if (!origin) return; // non-browser clients / same-origin navigations
    const host = req.headers.host;
    const allowed = new Set([config.webOrigin, `http://${host}`, `https://${host}`]);
    if (!allowed.has(origin)) return reply.code(403).send({ error: 'Cross-origin request blocked' });
  });

  app.setErrorHandler((err: any, _req, reply) => {
    if (err instanceof HttpError) {
      return reply.code(err.status).send({ error: err.message, details: err.details });
    }
    if (err.statusCode && err.statusCode < 500) {
      return reply.code(err.statusCode).send({ error: err.message });
    }
    app.log.error(err);
    return reply.code(500).send({ error: 'Internal server error' });
  });

  app.get('/api/health', async () => ({ ok: true }));

  await app.register(async (api) => {
    await registerAuth(api, ctx);
    await registerDocs(api, ctx);
    await registerFolders(api, ctx);
    await registerSharing(api, ctx);
    await registerMedia(api, ctx);
    await registerVersions(api, ctx);
    await registerComments(api, ctx);
    await registerIo(api, ctx);
    await registerAi(api, ctx);
    await registerAccess(api, ctx);
    await registerNotifications(api, ctx);
    await registerStorage(api, ctx);
    await registerAdmin(api, ctx);
  }, { prefix: '/api' });
  await registerCollab(app, ctx);

  // Production: serve the built SPA with history fallback.
  if (fs.existsSync(path.join(config.webDist, 'index.html'))) {
    await app.register(fastifyStatic, { root: config.webDist, prefix: '/', wildcard: false, maxAge: '1y', immutable: true, index: false });
    const indexHtml = fs.readFileSync(path.join(config.webDist, 'index.html'));
    app.setNotFoundHandler((req, reply) => {
      if (req.url.startsWith('/api/') || req.method !== 'GET') return reply.code(404).send({ error: 'Not found' });
      return reply.header('cache-control', 'no-cache').type('text/html').send(indexHtml);
    });
  }

  app.addHook('onClose', async () => {
    await closePdfBrowser(); // don't leave headless Chromium running after shutdown
    db.close();
  });

  return { app, ctx };
}
