import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const env = process.env;

export interface Config {
  port: number;
  webOrigin: string;
  dataDir: string;
  uploadsDir: string;
  dbFile: string;
  sessionTtlMs: number;
  isProd: boolean;
  /** addresses of reverse proxies whose X-Forwarded-For is trusted (Fastify trustProxy list); '' = none */
  trustProxy: string;
  /** absolute path of the built SPA (served in production) */
  webDist: string;
  ai: { baseUrl: string; apiKey: string; model: string; mock: boolean };
  google: { clientId: string; clientSecret: string; redirectUri: string; enabled: boolean };
}

export function loadConfig(overrides: Partial<Config> = {}): Config {
  const dataDir = path.resolve(root, overrides.dataDir ?? env.DATA_DIR ?? './data');
  const port = Number(env.PORT ?? 4000);
  const apiKey = env.AI_API_KEY ?? '';
  const googleId = env.GOOGLE_CLIENT_ID ?? '';
  const googleSecret = env.GOOGLE_CLIENT_SECRET ?? '';
  const base: Config = {
    port,
    webOrigin: env.WEB_ORIGIN ?? 'http://localhost:5173',
    dataDir,
    uploadsDir: path.join(dataDir, 'uploads'),
    dbFile: path.join(dataDir, 'inkwell.db'),
    sessionTtlMs: Number(env.SESSION_TTL_DAYS ?? 15) * 86_400_000,
    isProd: env.NODE_ENV === 'production',
    trustProxy: env.TRUST_PROXY ?? '',
    webDist: path.resolve(root, 'apps/web/dist'),
    ai: {
      baseUrl: (env.AI_BASE_URL ?? 'https://api.openai.com/v1').replace(/\/$/, ''),
      apiKey,
      model: env.AI_MODEL ?? 'gpt-4o-mini',
      mock: !apiKey || env.AI_MOCK === '1',
    },
    google: {
      clientId: googleId,
      clientSecret: googleSecret,
      redirectUri: env.GOOGLE_REDIRECT_URI ?? `http://localhost:${port}/api/auth/google/callback`,
      enabled: !!(googleId && googleSecret),
    },
  };
  return { ...base, ...overrides, ...(overrides.dataDir ? {
    uploadsDir: path.join(path.resolve(root, overrides.dataDir), 'uploads'),
    dbFile: overrides.dbFile ?? path.join(path.resolve(root, overrides.dataDir), 'inkwell.db'),
    dataDir: path.resolve(root, overrides.dataDir),
  } : {}) };
}
