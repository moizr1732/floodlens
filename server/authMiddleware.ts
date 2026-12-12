import type express from 'express';
import { getFirebaseAuth, getFirebaseProjectId } from './firebaseAdmin.ts';
import type { AuthenticatedUser, UserRole } from '../src/types/incident.ts';

export interface VerifiedTokenPayload {
  uid: string;
  aud?: string;
  iss?: string;
  email?: string;
  email_verified?: boolean;
  name?: string;
  role?: unknown;
  admin?: unknown;
  reviewer?: unknown;
  firebase?: {
    sign_in_provider?: string;
  };
  [key: string]: unknown;
}

export type VerifyIdTokenFn = (
  idToken: string,
  checkRevoked?: boolean
) => Promise<VerifiedTokenPayload>;

export interface AuthMiddlewareOptions {
  verifyIdToken?: VerifyIdTokenFn;
  expectedProjectId?: string;
  reviewerAllowlistEmails?: string[];
}

export const AUTH_REQUIRED_ERROR = 'Authentication required.';
export const AUTH_INVALID_TOKEN_ERROR = 'Invalid or expired authentication token.';
export const REVIEWER_FORBIDDEN_ERROR = 'Reviewer permissions are required for this action.';

/**
 * Parses a comma-separated server-side reviewer email allowlist into normalized lowercase entries.
 */
export function parseReviewerAllowlist(
  source: string | string[] | undefined = process.env.REVIEWER_ALLOWLIST_EMAILS
): Set<string> {
  const entries = Array.isArray(source)
    ? source
    : typeof source === 'string'
      ? source.split(',')
      : [];

  const normalized = new Set<string>();
  for (const item of entries) {
    if (typeof item !== 'string') continue;
    const email = item.trim().toLowerCase();
    if (email.length > 0) {
      normalized.add(email);
    }
  }
  return normalized;
}

/**
 * Extracts a Firebase ID token strictly from `Authorization: Bearer <token>`.
 * Rejects missing, non-Bearer, empty, or whitespace-containing token values.
 */
export function extractBearerToken(authHeader: unknown): string | null {
  if (typeof authHeader !== 'string') {
    return null;
  }
  const match = /^Bearer\s+(\S+)$/i.exec(authHeader.trim());
  if (!match) {
    return null;
  }
  const token = match[1].trim();
  return token.length > 0 ? token : null;
}

/**
 * Resolves a user's authoritative role strictly from a server-verified Firebase ID token
 * and optional server-side allowlist of verified email addresses.
 *
 * Rules:
 * - Never reads client body, query, or browser headers.
 * - Anonymous sessions are always restricted to 'citizen'.
 * - 'admin' custom claims are distinct from 'reviewer' custom claims.
 * - Server allowlist matching requires `email_verified === true` and case-insensitive match.
 */
export function resolveUserRole(
  decoded: VerifiedTokenPayload,
  reviewerAllowlist: Set<string> | string[] = parseReviewerAllowlist()
): UserRole {
  if (!decoded || typeof decoded !== 'object') {
    return 'citizen';
  }

  if (decoded.firebase?.sign_in_provider === 'anonymous') {
    return 'citizen';
  }

  const normalizedClaimRole =
    typeof decoded.role === 'string' ? decoded.role.trim().toLowerCase() : '';

  if (normalizedClaimRole === 'admin' || decoded.admin === true) {
    return 'admin';
  }

  if (normalizedClaimRole === 'reviewer' || decoded.reviewer === true) {
    return 'reviewer';
  }

  const allowlistSet =
    reviewerAllowlist instanceof Set ? reviewerAllowlist : parseReviewerAllowlist(reviewerAllowlist);

  if (decoded.email_verified === true && typeof decoded.email === 'string') {
    const normalizedEmail = decoded.email.trim().toLowerCase();
    if (normalizedEmail.length > 0 && allowlistSet.has(normalizedEmail)) {
      return 'reviewer';
    }
  }

  return 'citizen';
}

export async function verifyFirebaseIdToken(
  idToken: string,
  checkRevoked = true
): Promise<VerifiedTokenPayload> {
  const decoded = await getFirebaseAuth().verifyIdToken(idToken, checkRevoked);
  return decoded as unknown as VerifiedTokenPayload;
}

function isTokenProjectValid(decoded: VerifiedTokenPayload, expectedProjectId: string): boolean {
  if (!expectedProjectId || typeof decoded.uid !== 'string' || decoded.uid.trim().length === 0) {
    return false;
  }
  if (decoded.aud !== expectedProjectId) {
    return false;
  }
  if (
    decoded.iss !== undefined &&
    decoded.iss !== `https://securetoken.google.com/${expectedProjectId}`
  ) {
    return false;
  }
  return true;
}

function toAuthenticatedUser(
  decoded: VerifiedTokenPayload,
  reviewerAllowlist: Set<string>
): AuthenticatedUser {
  const email =
    typeof decoded.email === 'string' && decoded.email.trim().length > 0
      ? decoded.email.trim().toLowerCase()
      : null;
  const displayName =
    typeof decoded.name === 'string' && decoded.name.trim().length > 0
      ? decoded.name.trim().slice(0, 80)
      : null;

  return {
    uid: decoded.uid.trim(),
    email,
    emailVerified: decoded.email_verified === true,
    displayName,
    role: resolveUserRole(decoded, reviewerAllowlist),
    isAnonymous: decoded.firebase?.sign_in_provider === 'anonymous',
  };
}

/**
 * Builds fail-closed `requireAuth` and `requireReviewer` Express middlewares
 * using injectable verification dependencies for deterministic, secret-free testing.
 */
export function createAuthMiddlewares(options: AuthMiddlewareOptions = {}): {
  requireAuth: express.RequestHandler;
  requireReviewer: express.RequestHandler;
} {
  const verifyIdTokenFn: VerifyIdTokenFn = options.verifyIdToken ?? verifyFirebaseIdToken;
  const resolveExpectedProjectId = () =>
    options.expectedProjectId?.trim() || getFirebaseProjectId();
  const resolveAllowlist = () =>
    options.reviewerAllowlistEmails !== undefined
      ? parseReviewerAllowlist(options.reviewerAllowlistEmails)
      : parseReviewerAllowlist(process.env.REVIEWER_ALLOWLIST_EMAILS);

  const authenticateRequest = async (
    req: express.Request,
    res: express.Response
  ): Promise<AuthenticatedUser | null> => {
    const existing = res.locals.authUser as AuthenticatedUser | undefined;
    if (existing) {
      return existing;
    }

    const token = extractBearerToken(req.headers.authorization);
    if (!token) {
      res.status(401).json({ error: AUTH_REQUIRED_ERROR });
      return null;
    }

    try {
      const decoded = await verifyIdTokenFn(token, true);
      const expectedProjectId = resolveExpectedProjectId();
      if (!decoded || typeof decoded !== 'object' || !isTokenProjectValid(decoded, expectedProjectId)) {
        console.warn('[FloodLens][Auth] Rejected token with invalid identity or project audience (HTTP 401)');
        res.status(401).json({ error: AUTH_INVALID_TOKEN_ERROR });
        return null;
      }

      const authUser = toAuthenticatedUser(decoded, resolveAllowlist());
      res.locals.authUser = authUser;
      return authUser;
    } catch {
      // Fail closed: never leak raw Firebase SDK errors, tokens, headers, or stack traces.
      console.warn('[FloodLens][Auth] Token verification failed (HTTP 401)');
      res.status(401).json({ error: AUTH_INVALID_TOKEN_ERROR });
      return null;
    }
  };

  const requireAuth: express.RequestHandler = (req, res, next) => {
    void authenticateRequest(req, res).then((authUser) => {
      if (authUser) {
        next();
      }
    });
  };

  const requireReviewer: express.RequestHandler = (req, res, next) => {
    void authenticateRequest(req, res).then((authUser) => {
      if (!authUser) {
        return;
      }
      if (authUser.role !== 'reviewer' && authUser.role !== 'admin') {
        res.status(403).json({ error: REVIEWER_FORBIDDEN_ERROR });
        return;
      }
      next();
    });
  };

  return { requireAuth, requireReviewer };
}

const defaultMiddlewares = createAuthMiddlewares();
export const requireAuth: express.RequestHandler = defaultMiddlewares.requireAuth;
export const requireReviewer: express.RequestHandler = defaultMiddlewares.requireReviewer;
