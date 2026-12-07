import express from 'express';
import { config } from './config.js';
import { dbTopology } from './db.js';
import { metrics } from './metrics.js';
import {
  getRequestId,
  ProblemError,
  problemErrorMiddleware,
} from './problem.js';
import { authRouter } from './auth.js';
import { catalogRouter } from './routes/catalog.js';
import { reviewsRouter } from './routes/reviews.js';
import { supportRouter } from './routes/support.js';
import { cartRouter } from './routes/cart.js';
import { ordersRouter } from './routes/orders.js';
import { adminRouter } from './routes/admin.js';
import { systemRouter } from './routes/system.js';
import { storefrontNewsRouter } from './routes/storefront-news.js';

const app = express();
app.disable('x-powered-by');
app.use(express.json({ limit: '4mb' }));

// Global Request Correlation & Telemetry Header Middleware
app.use((req, res, next) => {
  const start = performance.now();
  const reqId = getRequestId(req);
  res.setHeader('X-Request-ID', reqId);
  res.setHeader('X-App-Instance', config.appId);
  res.setHeader('Cache-Control', 'no-store');

  // Expose custom telemetry headers to browser fetch clients
  res.setHeader(
    'Access-Control-Expose-Headers',
    'X-Request-ID, X-Edge-Router, X-LB-Node, X-Web-Node, X-App-Node, X-App-Instance, X-DB-Node, X-DB-IP, X-DB-Role, X-DB-Route, X-DB-LSN, X-Write-LSN, X-System-Mode, X-Response-Time-Ms, Idempotent-Replayed, Retry-After',
  );

  // Write response timing header before headers flush by wrapping writeHead
  const origWriteHead = res.writeHead.bind(res);
  res.writeHead = ((statusCode: number, ...args: unknown[]) => {
    const elapsed = (performance.now() - start).toFixed(1);
    if (!res.headersSent) {
      res.setHeader('X-Response-Time-Ms', elapsed);
    }
    metrics.httpRequests.inc({
      method: req.method,
      status: statusCode,
    });
    return (origWriteHead as (...a: unknown[]) => unknown)(statusCode, ...args);
  }) as typeof res.writeHead;

  next();
});

// Mount routes
app.use('/', systemRouter);
app.use('/api/auth', authRouter);
app.use('/api/products', catalogRouter);
app.use('/api/storefront-news', storefrontNewsRouter);
app.use('/api/reviews', reviewsRouter);
app.use('/api/support', supportRouter);
app.use('/api/cart', cartRouter);
app.use('/api/orders', ordersRouter);
app.use('/api/admin', adminRouter);

// Fallback 404 in RFC 9457 Problem Details format
app.use((req, _res, next) => {
  next(
    new ProblemError(
      404,
      'urn:shop:not-found',
      'Endpoint Not Found',
      `No API route matches ${req.method} ${req.originalUrl}.`,
    ),
  );
});

app.use(problemErrorMiddleware);

// Start background topology watcher & HTTP listener
dbTopology.start();

const server = app.listen(config.port, '0.0.0.0', () => {
  console.log(
    `[${config.appId}] Stateless Express API listening on 0.0.0.0:${config.port}`,
  );
});

// Graceful SIGTERM / SIGINT Drain: finish in-flight requests cleanly
let shuttingDown = false;
function gracefulShutdown(signal: string): void {
  if (shuttingDown) return;
  shuttingDown = true;
  console.log(`[${config.appId}] Received ${signal}; draining in-flight requests...`);
  const forceTimer = setTimeout(() => {
    console.error(`[${config.appId}] Graceful shutdown timeout reached; forcing exit.`);
    process.exit(1);
  }, config.gracefulShutdownMs);
  forceTimer.unref();

  server.close(async () => {
    await dbTopology.stop();
    console.log(`[${config.appId}] Clean shutdown complete.`);
    process.exit(0);
  });
}

process.on('SIGTERM', () => gracefulShutdown('SIGTERM'));
process.on('SIGINT', () => gracefulShutdown('SIGINT'));
