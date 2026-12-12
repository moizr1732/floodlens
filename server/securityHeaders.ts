import type express from 'express';
import { isVercelRuntime } from './firebaseAdmin.ts';

export const SECURITY_HEADER_VALUES = {
  xContentTypeOptions: 'nosniff',
  xFrameOptions: 'DENY',
  referrerPolicy: 'strict-origin-when-cross-origin',
  permissionsPolicy:
    'camera=(), microphone=(), geolocation=(), payment=(), usb=(), accelerometer=(), gyroscope=(), magnetometer=()',
  strictTransportSecurity: 'max-age=31536000; includeSubDomains',
} as const;

export interface SecurityHeadersOptions {
  isProduction?: () => boolean;
}

/**
 * Determines whether the incoming request is confirmed to have arrived over HTTPS.
 *
 * Relies on Express's `req.secure`, which evaluates:
 * 1. Direct TLS connections (`req.socket.encrypted === true`), and
 * 2. Trusted reverse-proxy `X-Forwarded-Proto: https` ONLY when Express `trust proxy`
 *    is enabled (bounded to 1 hop on Cloud Run via `K_SERVICE`, or 1-2 hops via
 *    `TRUST_PROXY_HOPS` in `resolveTrustProxySetting()`).
 *
 * When `trust proxy` is `false` (local development / untrusted direct connections),
 * spoofed `X-Forwarded-Proto: https` headers are ignored by Express and `req.secure`
 * remains `false`.
 */
export function isConfirmedHttpsRequest(req: express.Request): boolean {
  return req.secure === true;
}

/**
 * Baseline HTTP security headers middleware for FloodLens API and production frontend responses.
 * Intentionally omits a restrictive Content-Security-Policy until frontend/Gemini CSP
 * compatibility testing is completed.
 */
export function createSecurityHeadersMiddleware(
  options: SecurityHeadersOptions = {}
): express.RequestHandler {
  const isProduction =
    options.isProduction ??
    (() => process.env.NODE_ENV === 'production' || isVercelRuntime());

  return (req, res, next) => {
    res.setHeader('X-Content-Type-Options', SECURITY_HEADER_VALUES.xContentTypeOptions);
    res.setHeader('X-Frame-Options', SECURITY_HEADER_VALUES.xFrameOptions);
    res.setHeader('Referrer-Policy', SECURITY_HEADER_VALUES.referrerPolicy);
    res.setHeader('Permissions-Policy', SECURITY_HEADER_VALUES.permissionsPolicy);

    if (isProduction() && isConfirmedHttpsRequest(req)) {
      res.setHeader(
        'Strict-Transport-Security',
        SECURITY_HEADER_VALUES.strictTransportSecurity
      );
    }

    next();
  };
}
