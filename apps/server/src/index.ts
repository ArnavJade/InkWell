import { buildApp } from './app.ts';

const { app, ctx } = await buildApp();
await app.listen({ port: ctx.config.port, host: '0.0.0.0' });
app.log.info(
  `Inkwell server on http://localhost:${ctx.config.port}  (AI: ${ctx.config.ai.mock ? 'mock' : ctx.config.ai.model}, Google OAuth: ${ctx.config.google.enabled ? 'on' : 'off'})`,
);

const shutdown = async () => {
  await app.close();
  process.exit(0);
};
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
