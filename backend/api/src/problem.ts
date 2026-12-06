import type { Request, Response, NextFunction } from 'express';
import { config } from './config.js';

export interface ProblemOptions {
  headers?: Record<string, string>;
  extra?: Record<string, unknown>;
}

export class ProblemError extends Error {
  readonly status: number;
  readonly type: string;
  readonly title: string;
  readonly detail: string;
  readonly headers: Record<string, string>;
  readonly extra: Record<string, unknown>;

  constructor(
    status: number,
    type: string,
    title: string,
    detail: string,
    options: ProblemOptions = {},
  ) {
    super(detail);
    this.status = status;
    this.type = type;
    this.title = title;
    this.detail = detail;
    this.headers = options.headers ?? {};
    this.extra = options.extra ?? {};
  }
}

export function getRequestId(req: Request): string {
  const hdr = req.header('x-request-id');
  return hdr && hdr.trim() ? hdr.trim() : crypto.randomUUID();
}

export function sendProblem(req: Request, res: Response, err: ProblemError): void {
  for (const [k, v] of Object.entries(err.headers)) {
    res.setHeader(k, v);
  }
  const requestId = (res.getHeader('X-Request-ID') as string) || getRequestId(req);
  res.setHeader('Content-Type', 'application/problem+json');
  res.status(err.status).json({
    type: err.type,
    title: err.title,
    status: err.status,
    detail: err.detail,
    instance: req.originalUrl,
    request_id: requestId,
    served_by: config.appId,
    ...err.extra,
  });
}

export function problemErrorMiddleware(
  err: unknown,
  req: Request,
  res: Response,
  _next: NextFunction,
): void {
  if (res.headersSent) return;
  if (err instanceof ProblemError) {
    sendProblem(req, res, err);
    return;
  }
  const message = err instanceof Error ? err.message : 'Unexpected server error';
  console.error(`[${config.appId}] Unhandled error on ${req.method} ${req.originalUrl}:`, err);
  sendProblem(
    req,
    res,
    new ProblemError(
      500,
      'urn:shop:internal-error',
      'Internal Server Error',
      message,
    ),
  );
}
