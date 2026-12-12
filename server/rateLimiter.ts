import crypto from 'node:crypto';
import type express from 'express';
import { isVercelRuntime } from './firebaseAdmin.ts';

export const INCIDENT_ID_REGEX = /^[A-Za-z0-9_-]{1,64}$/;
export const MAX_QUERY_PARAMS = 16;
export const MAX_QUERY_STRING_LENGTH = 1024;
export const DEFAULT_MAX_KEYS_PER_BUCKET = 2000;

export interface RateLimitBucketConfig {
  name: string;
  maxRequests: number;
  windowMs: number;
  maxKeys?: number;
  message?: string;
}

export const DEFAULT_RATE_LIMIT_CONFIGS = {
  submit: {
    name: 'submit-incident',
    maxRequests: 10,
    windowMs: 5 * 60 * 1000,
    message: 'Too many incident submissions. Please wait before submitting another report.',
  },
  analyze: {
    name: 'analyze-incident',
    maxRequests: 6,
    windowMs: 5 * 60 * 1000,
    message: 'Too many AI analysis requests. Please wait before requesting another analysis.',
  },
  duplicateReview: {
    name: 'duplicate-review',
    maxRequests: 20,
    windowMs: 5 * 60 * 1000,
    message: 'Too many duplicate review submissions. Please wait before trying again.',
  },
  review: {
    name: 'incident-review',
    maxRequests: 30,
    windowMs: 5 * 60 * 1000,
    message: 'Too many review status updates. Please wait before trying again.',
  },
  read: {
    name: 'read-api',
    maxRequests: 120,
    windowMs: 60 * 1000,
    message: 'Too many read requests. Please wait briefly before retrying.',
  },
  resetDemo: {
    name: 'reset-demo',
    maxRequests: 3,
    windowMs: 10 * 60 * 1000,
    message: 'Too many demo reset requests. Please wait before resetting again.',
  },
  copilot: {
    name: 'copilot-chat',
    maxRequests: 15,
    windowMs: 5 * 60 * 1000,
    message: 'Too many Copilot requests. Please wait briefly before asking another question.',
  },
} as const satisfies Record<string, RateLimitBucketConfig>;

interface RateLimitEntry {
  count: number;
  resetAt: number;
}

export interface RateLimitCheckResult {
  allowed: boolean;
  limit: number;
  remaining: number;
  retryAfterSeconds: number;
  resetAt: number;
}

export interface InMemoryRateLimiterOptions {
  name: string;
  maxRequests: number;
  windowMs: number;
  maxKeys?: number;
  now?: () => number;
}

/**
 * Lightweight, process-local fixed-window in-memory rate limiter.
 *
 * Limitations:
 * - State is local to a single Node.js process and resets on server restart or cold start.
 * - Across multiple horizontal Cloud Run instances, each instance maintains independent counters.
 * - Intended as prototype abuse protection, not distributed/edge DDoS mitigation.
 */
export class InMemoryRateLimiter {
  readonly name: string;
  readonly maxRequests: number;
  readonly windowMs: number;
  readonly maxKeys: number;
  private readonly now: () => number;
  private readonly salt: Buffer;
  private readonly store = new Map<string, RateLimitEntry>();
  private overflowEntry: RateLimitEntry | null = null;

  constructor(options: InMemoryRateLimiterOptions) {
    this.name = options.name;
    this.maxRequests = Math.max(1, Math.floor(options.maxRequests));
    this.windowMs = Math.max(1000, Math.floor(options.windowMs));
    this.maxKeys = Math.max(1, Math.floor(options.maxKeys ?? DEFAULT_MAX_KEYS_PER_BUCKET));
    this.now = options.now ?? (() => Date.now());
    this.salt = crypto.randomBytes(32);
  }

  hashClientIdentifier(rawIdentifier: string): string {
    return crypto
      .createHmac('sha256', this.salt)
      .update(rawIdentifier || 'unknown')
      .digest('hex');
  }

  /**
   * Prunes only expired entries so active unexpired counters can never be silently reset.
   */
  pruneExpired(nowMs = this.now()): number {
    let removed = 0;
    for (const [key, entry] of this.store.entries()) {
      if (entry.resetAt <= nowMs) {
        this.store.delete(key);
        removed += 1;
      }
    }
    if (this.overflowEntry && this.overflowEntry.resetAt <= nowMs) {
      this.overflowEntry = null;
    }
    return removed;
  }

  check(hashedKey: string): RateLimitCheckResult {
    const nowMs = this.now();
    const existing = this.store.get(hashedKey);

    if (existing) {
      if (existing.resetAt <= nowMs) {
        const refreshed: RateLimitEntry = { count: 1, resetAt: nowMs + this.windowMs };
        this.store.set(hashedKey, refreshed);
        return this.formatResult(refreshed, nowMs, true);
      }

      if (existing.count >= this.maxRequests) {
        return this.formatResult(existing, nowMs, false);
      }

      existing.count += 1;
      return this.formatResult(existing, nowMs, true);
    }

    if (this.store.size >= this.maxKeys) {
      this.pruneExpired(nowMs);
    }

    if (this.store.size < this.maxKeys) {
      const created: RateLimitEntry = { count: 1, resetAt: nowMs + this.windowMs };
      this.store.set(hashedKey, created);
      return this.formatResult(created, nowMs, true);
    }

    // All maxKeys slots hold active, unexpired entries.
    // Never evict active keys; route unseen keys into a bounded overflow bucket for the current window.
    if (!this.overflowEntry || this.overflowEntry.resetAt <= nowMs) {
      this.overflowEntry = { count: 1, resetAt: nowMs + this.windowMs };
      return this.formatResult(this.overflowEntry, nowMs, true);
    }

    if (this.overflowEntry.count >= this.maxRequests) {
      return this.formatResult(this.overflowEntry, nowMs, false);
    }

    this.overflowEntry.count += 1;
    return this.formatResult(this.overflowEntry, nowMs, true);
  }

  reset(): void {
    this.store.clear();
    this.overflowEntry = null;
  }

  getTrackedKeyCount(): number {
    return this.store.size;
  }

  private formatResult(entry: RateLimitEntry, nowMs: number, allowed: boolean): RateLimitCheckResult {
    const remainingMs = Math.max(0, entry.resetAt - nowMs);
    const retryAfterSeconds = Math.max(1, Math.ceil(remainingMs / 1000));
    return {
      allowed,
      limit: this.maxRequests,
      remaining: Math.max(0, this.maxRequests - entry.count),
      retryAfterSeconds,
      resetAt: entry.resetAt,
    };
  }
}

/**
 * Resolves a safe, bounded Express `trust proxy` setting.
 * Never returns `true` (which blindly trusts arbitrary X-Forwarded-For chains).
 */
export function resolveTrustProxySetting(
  env: Record<string, string | undefined> = process.env
): boolean | number {
  const configured = env.TRUST_PROXY_HOPS?.trim();
  if (configured !== undefined && configured.length > 0) {
    const parsed = Number(configured);
    if (Number.isInteger(parsed) && parsed >= 1 && parsed <= 2) {
      return parsed;
    }
    return false;
  }

  // On Cloud Run (K_SERVICE) or any Vercel runtime (VERCEL / VERCEL_ENV), trust exactly 1 reverse-proxy hop.
  if (
    (env.K_SERVICE && env.K_SERVICE.trim().length > 0) ||
    isVercelRuntime(env)
  ) {
    return 1;
  }

  return false;
}

/**
 * Extracts the client IP solely from Express's `req.ip` (which respects bounded `trust proxy`)
 * or socket remoteAddress—never directly from raw X-Forwarded-For headers.
 */
export function getClientIdentifier(req: express.Request): string {
  return req.ip || req.socket?.remoteAddress || 'unknown';
}

export function createRateLimitMiddleware(
  limiter: InMemoryRateLimiter,
  message = 'Too many requests for this action. Please wait before trying again.'
): express.RequestHandler {
  return (req, res, next) => {
    const hashedKey = limiter.hashClientIdentifier(getClientIdentifier(req));
    const result = limiter.check(hashedKey);

    res.setHeader('RateLimit-Limit', String(result.limit));
    res.setHeader('RateLimit-Remaining', String(result.remaining));
    res.setHeader('RateLimit-Reset', String(result.retryAfterSeconds));

    if (!result.allowed) {
      res.setHeader('Retry-After', String(result.retryAfterSeconds));
      res.status(429).json({
        error: message,
        retryAfterSeconds: result.retryAfterSeconds,
      });
      return;
    }

    next();
  };
}

export const validateIncidentId: express.RequestHandler = (req, res, next) => {
  const rawId = req.params.id;
  if (typeof rawId !== 'string' || !INCIDENT_ID_REGEX.test(rawId)) {
    res.status(400).json({ error: 'Invalid incident ID format.' });
    return;
  }
  next();
};

export const validateQueryParams: express.RequestHandler = (req, res, next) => {
  const qIndex = req.originalUrl.indexOf('?');
  if (qIndex >= 0) {
    const rawQuery = req.originalUrl.slice(qIndex + 1);
    if (rawQuery.length > MAX_QUERY_STRING_LENGTH) {
      res.status(400).json({ error: 'Query string exceeds maximum allowed length.' });
      return;
    }
  }

  const queryKeys = Object.keys(req.query ?? {});
  if (queryKeys.length > MAX_QUERY_PARAMS) {
    res.status(400).json({ error: 'Too many query parameters.' });
    return;
  }

  next();
};

export function validateJsonObjectBody(
  errorMessage = 'Request body must be a JSON object.'
): express.RequestHandler {
  return (req, res, next) => {
    const body = req.body;
    if (!body || typeof body !== 'object' || Array.isArray(body)) {
      res.status(400).json({ error: errorMessage });
      return;
    }
    next();
  };
}
