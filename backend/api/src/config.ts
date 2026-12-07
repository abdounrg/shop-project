import os from 'node:os';

const appEnv = process.env.APP_ENV ?? 'development';
const defaultDbPassword = 'shop_app_secret_2026';
const defaultJwtSecret = 'pixel-jinx-distributed-jwt-hs256-secret-2026';
const dbPassword = process.env.DB_PASSWORD ?? defaultDbPassword;
const jwtSecret = process.env.JWT_SECRET ?? defaultJwtSecret;

if (appEnv !== 'development' && appEnv !== 'production') {
  throw new Error('APP_ENV must be either "development" or "production".');
}

if (appEnv === 'production') {
  if (dbPassword === defaultDbPassword || dbPassword.length < 24) {
    throw new Error('Production requires a unique DB_PASSWORD of at least 24 characters.');
  }
  if (jwtSecret === defaultJwtSecret || jwtSecret.length < 32) {
    throw new Error('Production requires a unique JWT_SECRET of at least 32 characters.');
  }
}

export interface DbNodeConfig {
  id: string;
  host: string;
  port: number;
  healthPort: number;
}

function parseDbNodes(raw: string): DbNodeConfig[] {
  // Format: "pg-1@10.10.30.21:5432:8008,pg-2@10.10.30.22:5432:8008"
  return raw.split(',').map((entry, idx) => {
    const trimmed = entry.trim();
    const [idPart, addrPart] = trimmed.includes('@')
      ? trimmed.split('@', 2)
      : [`pg-${idx + 1}`, trimmed];
    const parts = addrPart.split(':');
    return {
      id: idPart,
      host: parts[0],
      port: Number(parts[1] ?? 5432),
      healthPort: Number(parts[2] ?? 8008),
    };
  });
}

export const config = {
  appEnv,
  appId: process.env.APP_ID ?? os.hostname(),
  port: Number(process.env.PORT ?? 8000),
  dbName: process.env.DB_NAME ?? 'shop',
  dbUser: process.env.DB_USER ?? 'shop_app',
  dbPassword,
  dbNodes: parseDbNodes(
    process.env.DB_NODES ?? 'pg-1@10.10.30.21:5432:8008,pg-2@10.10.30.22:5432:8008',
  ),
  lbNodes: (
    process.env.LB_NODES ?? 'lb-1@10.10.20.2:8404,lb-2@10.10.20.3:8404'
  ).split(',').map((item) => {
    const [id, addr] = item.trim().split('@');
    const [host, port] = addr.split(':');
    return { id, host, port: Number(port ?? 8404) };
  }),
  jwtSecret,
  jwtExpiresInSeconds: 3600,
  bcryptRounds: 12,
  watcherIntervalMs: Number(process.env.WATCHER_INTERVAL_MS ?? 1000),
  gracefulShutdownMs: Number(process.env.GRACEFUL_SHUTDOWN_MS ?? 10000),
};
