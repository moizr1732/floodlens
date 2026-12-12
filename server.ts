import 'dotenv/config';
import express from 'express';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

if (process.argv.includes('--production')) {
  process.env.NODE_ENV = 'production';
}
import {
  detectDeterministicDuplicates,
  selectEligibleDuplicateCandidates,
} from './server/duplicateDetectionService.ts';
import { testFirestoreReadConnection } from './server/firebaseAdmin.ts';
import {
  analyzeIncidentWithGemini,
  askCopilotWithGemini,
  classifySafeGeminiError,
  GeminiServiceError,
  isGeminiConfigured,
  refineDuplicateAssessmentWithGemini,
  sanitizeCopilotHistory,
} from './server/geminiService.ts';
import {
  ImageValidationError,
  MAX_FIRESTORE_SERIALIZED_BYTES,
  validateAndNormalizeImageDataUrl,
} from './server/imageValidation.ts';
import {
  FirestoreDocumentSizeError,
  FirestoreUnavailableError,
  getIncidentById,
  getSerializedDocBytes,
  listIncidents,
  resetDemoIncidents,
  saveNewIncident,
  updateIncidentRecord,
} from './server/incidentRepository.ts';
import {
  createRateLimitMiddleware,
  DEFAULT_RATE_LIMIT_CONFIGS,
  INCIDENT_ID_REGEX,
  InMemoryRateLimiter,
  resolveTrustProxySetting,
  validateIncidentId,
  validateJsonObjectBody,
  validateQueryParams,
} from './server/rateLimiter.ts';
import {
  createAuthMiddlewares,
  extractBearerToken,
  parseReviewerAllowlist,
  resolveUserRole,
  verifyFirebaseIdToken,
  type VerifyIdTokenFn,
} from './server/authMiddleware.ts';
import { getFirebaseProjectId } from './server/firebaseAdmin.ts';
import { createSecurityHeadersMiddleware } from './server/securityHeaders.ts';
import type {
  AuthenticatedUser,
  CopilotChatRequest,
  CopilotHistoryMessage,
  CreateIncidentPayload,
  DuplicateAssessment,
  DuplicateReviewPayload,
  HazardCategory,
  Incident,
  ReviewStatus,
  SeverityLevel,
  UpdateReviewPayload,
} from './src/types/incident.ts';

const PORT = Number(process.env.PORT) || 3000;
const VALID_SEVERITIES: SeverityLevel[] = ['critical', 'high', 'medium', 'low'];
const VALID_REVIEW_STATUSES: ReviewStatus[] = ['unverified', 'in_review', 'verified', 'dismissed'];
const VALID_CATEGORIES: HazardCategory[] = [
  'Road Flooding',
  'River Overflow',
  'Drainage Backup',
  'Coastal Surge',
  'Infrastructure Risk',
];

function sanitizeString(value: unknown, maxLen: number): string {
  if (typeof value !== 'string') return '';
  return value.trim().slice(0, maxLen);
}

export interface ServerDependencies {
  listIncidents: typeof listIncidents;
  getIncidentById: typeof getIncidentById;
  saveNewIncident: typeof saveNewIncident;
  updateIncidentRecord: typeof updateIncidentRecord;
  resetDemoIncidents: typeof resetDemoIncidents;
  analyzeIncidentWithGemini: typeof analyzeIncidentWithGemini;
  askCopilotWithGemini: typeof askCopilotWithGemini;
  detectDeterministicDuplicates: typeof detectDeterministicDuplicates;
  refineDuplicateAssessmentWithGemini: typeof refineDuplicateAssessmentWithGemini;
  testFirestoreReadConnection: typeof testFirestoreReadConnection;
  isGeminiConfigured: typeof isGeminiConfigured;
  rateLimitClock?: () => number;
  trustProxy?: boolean | number;
  verifyIdToken?: VerifyIdTokenFn;
  expectedProjectId?: string;
  reviewerAllowlistEmails?: string[];
}

const DEFAULT_DEPS: ServerDependencies = {
  listIncidents,
  getIncidentById,
  saveNewIncident,
  updateIncidentRecord,
  resetDemoIncidents,
  analyzeIncidentWithGemini,
  askCopilotWithGemini,
  detectDeterministicDuplicates,
  refineDuplicateAssessmentWithGemini,
  testFirestoreReadConnection,
  isGeminiConfigured,
};

function sanitizeAssessmentForSubmission(assessment: DuplicateAssessment): DuplicateAssessment {
  const candidates = Array.isArray(assessment.candidates)
    ? assessment.candidates.map((cand) => {
        const {
          candidateIncidentId,
          candidateTitle,
          candidateCategory,
          candidateSeverity,
          candidateReviewStatus,
          candidateReportedAt,
          candidateLocationName,
          relationship,
          confidence,
          matchScore,
          distanceMeters,
          timeDeltaMinutes,
          source,
          explanation,
          matchingCues,
          differingCues,
          evidenceCompared,
        } = cand;
        return {
          candidateIncidentId,
          candidateTitle,
          candidateCategory,
          candidateSeverity,
          candidateReviewStatus,
          candidateReportedAt,
          candidateLocationName,
          relationship,
          confidence,
          matchScore,
          distanceMeters,
          timeDeltaMinutes,
          source,
          explanation,
          matchingCues,
          differingCues,
          evidenceCompared,
        };
      })
    : [];

  return {
    ...assessment,
    // Automated submission screening may only ever record 'possible_duplicate' or 'none'
    status: candidates.length > 0 ? 'possible_duplicate' : 'none',
    candidates,
  };
}

/**
 * Strips internal reviewer notes, audit trail logs, and private user identifiers (Firebase UIDs)
 * before serving incidents on public unauthenticated or citizen GET endpoints.
 */
export function sanitizePublicIncident(incident: Incident): Incident {
  const {
    reviewerNotes: _reviewerNotes,
    submittedByUid: _submittedByUid,
    reviewedByUid: _reviewedByUid,
    auditLog: _auditLog,
    duplicateAssessment,
    ...publicBase
  } = incident;

  let sanitizedDuplicateAssessment: DuplicateAssessment | undefined;
  if (duplicateAssessment) {
    const {
      reviewedBy: _reviewedBy,
      reviewedByUid: _dupReviewedByUid,
      reviewNote: _reviewNote,
      ...publicDup
    } = duplicateAssessment;
    sanitizedDuplicateAssessment = publicDup;
  }

  return {
    ...publicBase,
    ...(sanitizedDuplicateAssessment ? { duplicateAssessment: sanitizedDuplicateAssessment } : {}),
    auditLog: [],
  };
}

export type AsyncRouteHandler = (
  req: express.Request,
  res: express.Response,
  next: express.NextFunction
) => unknown;

export function asyncHandler(fn: AsyncRouteHandler): express.RequestHandler {
  return (req, res, next) => {
    Promise.resolve()
      .then(() => fn(req, res, next))
      .catch(next);
  };
}

const ALLOWLISTED_INTERNAL_ERROR_CODES = new Set<string>(['INTERNAL_ERROR']);

function extractValidHttpErrorStatus(err: unknown): number {
  if (!err || typeof err !== 'object') {
    return 500;
  }
  const record = err as { statusCode?: unknown; status?: unknown };
  const candidate =
    typeof record.statusCode === 'number'
      ? record.statusCode
      : typeof record.status === 'number'
        ? record.status
        : undefined;
  if (
    typeof candidate === 'number' &&
    Number.isInteger(candidate) &&
    candidate >= 400 &&
    candidate <= 599
  ) {
    return candidate;
  }
  return 500;
}

export const apiErrorHandler: express.ErrorRequestHandler = (err, _req, res, next) => {
  if (res.headersSent) {
    return next(err);
  }

  const status = extractValidHttpErrorStatus(err);
  const errObj = err && typeof err === 'object' ? (err as { type?: unknown }) : null;

  if (
    err instanceof SyntaxError &&
    status === 400 &&
    ('body' in err || errObj?.type === 'entity.parse.failed')
  ) {
    res.status(400).json({ error: 'Invalid JSON request payload.' });
    return;
  }

  if (status === 413 || errObj?.type === 'entity.too.large') {
    res.status(413).json({ error: 'Request payload exceeds the 10 MB limit.' });
    return;
  }

  if (
    status >= 400 &&
    status < 500 &&
    (err instanceof FirestoreDocumentSizeError ||
      err instanceof ImageValidationError ||
      err instanceof GeminiServiceError)
  ) {
    res.status(status).json({ error: err.message });
    return;
  }

  if (err instanceof FirestoreUnavailableError) {
    res.status(err.statusCode).json({
      error: err.message,
      code: err.code,
    });
    return;
  }

  if (status >= 400 && status < 500) {
    console.error('[FloodLens] Unhandled 4xx error:', err);
    res.status(status).json({ error: 'Invalid request.' });
    return;
  }

  console.error('[FloodLens] Uncaught server error:', err);
  const allowlistedCode =
    typeof res.locals?.errorCode === 'string' &&
    ALLOWLISTED_INTERNAL_ERROR_CODES.has(res.locals.errorCode)
      ? res.locals.errorCode
      : undefined;

  if (allowlistedCode) {
    res.status(status).json({
      error: 'An unexpected server error occurred.',
      code: allowlistedCode,
    });
    return;
  }

  res.status(status).json({
    error: 'An unexpected server error occurred.',
  });
};

const validateCreateIncidentInput: express.RequestHandler = (req, res, next) => {
  const body = req.body as Partial<CreateIncidentPayload>;
  const title = sanitizeString(body.title, 140);
  const description = sanitizeString(body.description, 2000);
  const locationName = sanitizeString(body.locationName, 140);

  if (!title || !description || !locationName) {
    res.status(400).json({ error: 'Title, description, and location name are required.' });
    return;
  }

  const hasExplicitCoords =
    typeof body.latitude === 'number' &&
    Number.isFinite(body.latitude) &&
    typeof body.longitude === 'number' &&
    Number.isFinite(body.longitude);

  const latitude = hasExplicitCoords ? (body.latitude as number) : 45.52;
  const longitude = hasExplicitCoords ? (body.longitude as number) : -122.67;

  if (latitude < -90 || latitude > 90 || longitude < -180 || longitude > 180) {
    res
      .status(400)
      .json({ error: 'Coordinates must be valid latitude (-90..90) and longitude (-180..180).' });
    return;
  }

  let evidenceImageUrl: string | undefined;
  if (typeof body.evidenceImageDataUrl === 'string' && body.evidenceImageDataUrl.trim().length > 0) {
    try {
      const validated = validateAndNormalizeImageDataUrl(body.evidenceImageDataUrl);
      evidenceImageUrl = validated.normalizedDataUrl;
    } catch (err) {
      if (err instanceof ImageValidationError) {
        res.status(err.statusCode).json({ error: err.message });
        return;
      }
      res.status(400).json({ error: 'Invalid evidence image payload.' });
      return;
    }
  }

  res.locals.validatedCreateIncident = {
    title,
    description,
    locationName,
    hasExplicitCoords,
    latitude,
    longitude,
    evidenceImageUrl,
  };
  next();
};

const validateReviewInput: express.RequestHandler = (req, res, next) => {
  const body = req.body as Partial<UpdateReviewPayload>;
  if (!VALID_REVIEW_STATUSES.includes(body.reviewStatus as ReviewStatus)) {
    res.status(400).json({ error: 'Invalid review status.' });
    return;
  }
  next();
};

const validateDuplicateReviewInput: express.RequestHandler = (req, res, next) => {
  const body = req.body as Partial<DuplicateReviewPayload>;
  if (body.decision !== 'confirmed_duplicate' && body.decision !== 'not_duplicate') {
    res.status(400).json({
      error: 'Invalid duplicate review decision. Must be confirmed_duplicate or not_duplicate.',
    });
    return;
  }

  if (typeof body.reviewerName !== 'string') {
    res.status(400).json({ error: 'reviewerName is required and must be a string.' });
    return;
  }
  const reviewerName = body.reviewerName.trim();
  if (reviewerName.length === 0 || reviewerName.length > 100) {
    res.status(400).json({
      error: 'reviewerName must be a non-empty string up to 100 characters.',
    });
    return;
  }

  let reviewNote: string | undefined;
  if (body.reviewNote !== undefined && body.reviewNote !== null) {
    if (typeof body.reviewNote !== 'string') {
      res.status(400).json({ error: 'reviewNote must be a string when provided.' });
      return;
    }
    const trimmedNote = body.reviewNote.trim();
    if (trimmedNote.length > 1000) {
      res.status(400).json({ error: 'reviewNote must not exceed 1000 characters.' });
      return;
    }
    reviewNote = trimmedNote || undefined;
  }

  let primaryIncidentId: string | undefined;
  if (body.decision === 'confirmed_duplicate') {
    if (typeof body.primaryIncidentId !== 'string' || body.primaryIncidentId.trim().length === 0) {
      res.status(400).json({
        error: 'primaryIncidentId is required when decision is confirmed_duplicate.',
      });
      return;
    }
    primaryIncidentId = body.primaryIncidentId.trim();
    if (!INCIDENT_ID_REGEX.test(primaryIncidentId)) {
      res.status(400).json({ error: 'Invalid primaryIncidentId format.' });
      return;
    }
    if (primaryIncidentId === req.params.id) {
      res.status(400).json({
        error: 'An incident cannot reference itself as its primary incident.',
      });
      return;
    }
  } else if (body.primaryIncidentId !== undefined && typeof body.primaryIncidentId !== 'string') {
    res.status(400).json({ error: 'primaryIncidentId must be a string when provided.' });
    return;
  }

  res.locals.validatedDuplicateReview = {
    decision: body.decision,
    reviewerName,
    reviewNote,
    primaryIncidentId,
  };
  next();
};

const MAX_COPILOT_MESSAGE_LENGTH = 1000;

const validateCopilotChatInput: express.RequestHandler = (req, res, next) => {
  const body = req.body as Partial<CopilotChatRequest>;

  if (typeof body.message !== 'string') {
    res.status(400).json({ error: 'A non-empty question message is required.' });
    return;
  }

  const message = body.message.trim();
  if (message.length === 0) {
    res.status(400).json({ error: 'Question message cannot be empty.' });
    return;
  }
  if (message.length > MAX_COPILOT_MESSAGE_LENGTH) {
    res.status(400).json({
      error: `Question message must not exceed ${MAX_COPILOT_MESSAGE_LENGTH} characters.`,
    });
    return;
  }

  // Safely sanitize history: excludes empty/malformed entries, truncates oversized items to <= 2000 chars,
  // and keeps recent turns so invalid or long prior history never blocks or crashes the latest user message.
  const sanitizedHistory = sanitizeCopilotHistory(body.history);

  res.locals.validatedCopilotChat = {
    message,
    history: sanitizedHistory,
  };
  next();
};

const guardResetDemoProduction: express.RequestHandler = (_req, res, next) => {
  if (process.env.NODE_ENV === 'production' || process.env.VERCEL_ENV === 'production') {
    res.status(403).json({ error: 'Demo dataset reset is disabled in production mode.' });
    return;
  }
  next();
};

export function createApiApp(customDeps: Partial<ServerDependencies> = {}): express.Express {
  const deps: ServerDependencies = { ...DEFAULT_DEPS, ...customDeps };
  const app = express();
  app.disable('x-powered-by');
  const trustProxy =
    deps.trustProxy !== undefined ? deps.trustProxy : resolveTrustProxySetting();
  app.set('trust proxy', trustProxy);
  app.use(createSecurityHeadersMiddleware());
  app.use(express.json({ limit: '10mb' }));
  app.use('/api', validateQueryParams);

  const readRateLimit = createRateLimitMiddleware(
    new InMemoryRateLimiter({ ...DEFAULT_RATE_LIMIT_CONFIGS.read, now: deps.rateLimitClock }),
    DEFAULT_RATE_LIMIT_CONFIGS.read.message
  );
  const submitRateLimit = createRateLimitMiddleware(
    new InMemoryRateLimiter({ ...DEFAULT_RATE_LIMIT_CONFIGS.submit, now: deps.rateLimitClock }),
    DEFAULT_RATE_LIMIT_CONFIGS.submit.message
  );
  const analyzeRateLimit = createRateLimitMiddleware(
    new InMemoryRateLimiter({ ...DEFAULT_RATE_LIMIT_CONFIGS.analyze, now: deps.rateLimitClock }),
    DEFAULT_RATE_LIMIT_CONFIGS.analyze.message
  );
  const duplicateReviewRateLimit = createRateLimitMiddleware(
    new InMemoryRateLimiter({
      ...DEFAULT_RATE_LIMIT_CONFIGS.duplicateReview,
      now: deps.rateLimitClock,
    }),
    DEFAULT_RATE_LIMIT_CONFIGS.duplicateReview.message
  );
  const reviewRateLimit = createRateLimitMiddleware(
    new InMemoryRateLimiter({ ...DEFAULT_RATE_LIMIT_CONFIGS.review, now: deps.rateLimitClock }),
    DEFAULT_RATE_LIMIT_CONFIGS.review.message
  );
  const resetDemoRateLimit = createRateLimitMiddleware(
    new InMemoryRateLimiter({
      ...DEFAULT_RATE_LIMIT_CONFIGS.resetDemo,
      now: deps.rateLimitClock,
    }),
    DEFAULT_RATE_LIMIT_CONFIGS.resetDemo.message
  );
  const copilotRateLimit = createRateLimitMiddleware(
    new InMemoryRateLimiter({
      ...DEFAULT_RATE_LIMIT_CONFIGS.copilot,
      now: deps.rateLimitClock,
    }),
    DEFAULT_RATE_LIMIT_CONFIGS.copilot.message
  );

  const { requireAuth, requireReviewer } = createAuthMiddlewares({
    verifyIdToken: deps.verifyIdToken,
    expectedProjectId: deps.expectedProjectId,
    reviewerAllowlistEmails: deps.reviewerAllowlistEmails,
  });

  const isRequestFromVerifiedReviewer = async (req: express.Request): Promise<boolean> => {
    const token = extractBearerToken(req.headers.authorization);
    if (!token) {
      return false;
    }
    try {
      const verifyFn = deps.verifyIdToken ?? verifyFirebaseIdToken;
      const decoded = await verifyFn(token, true);
      const expectedProject = deps.expectedProjectId?.trim() || getFirebaseProjectId();
      if (
        !decoded ||
        typeof decoded !== 'object' ||
        typeof decoded.uid !== 'string' ||
        decoded.uid.trim().length === 0 ||
        decoded.aud !== expectedProject ||
        (decoded.iss !== undefined &&
          decoded.iss !== `https://securetoken.google.com/${expectedProject}`)
      ) {
        return false;
      }
      const allowlist =
        deps.reviewerAllowlistEmails !== undefined
          ? parseReviewerAllowlist(deps.reviewerAllowlistEmails)
          : parseReviewerAllowlist(process.env.REVIEWER_ALLOWLIST_EMAILS);
      const role = resolveUserRole(decoded, allowlist);
      return role === 'reviewer' || role === 'admin';
    } catch {
      return false;
    }
  };

  app.get(
    '/api/health',
    readRateLimit,
    asyncHandler(async (_req, res) => {
      const firestoreCheck = await deps.testFirestoreReadConnection();
      const geminiReady = deps.isGeminiConfigured();
      const isProd =
        process.env.NODE_ENV === 'production' || process.env.VERCEL_ENV === 'production';

      res.json({
        status: 'ok',
        geminiConfigured: geminiReady,
        persistenceMode: firestoreCheck.connected
          ? isProd
            ? `Cloud Firestore (${firestoreCheck.projectId} · default)`
            : `Cloud Firestore (${firestoreCheck.projectId} · default) + JSON fallback`
          : isProd
            ? 'Cloud Firestore unavailable'
            : 'Local JSON fallback (Firestore unavailable)',
        integrations: {
          gemini: {
            ready: geminiReady,
            mode: geminiReady
              ? 'Server-side Gemini API active'
              : 'Requires GEMINI_KEY_API or GEMINI_API_KEY in Secrets',
          },
          firestore: {
            ready: firestoreCheck.connected,
            mode: firestoreCheck.connected
              ? `Cloud Firestore active (${firestoreCheck.projectId} · default)`
              : isProd
                ? 'Cloud Firestore unavailable'
                : `Fallback JSON active (${firestoreCheck.error || 'connection check failed'})`,
          },
          storage: {
            ready: false,
            mode: 'Optimized JPEG inline in Firestore (Spark MVP · <= 400 KB)',
          },
          googleMaps: {
            ready: false,
            mode: 'Interactive basin grid (ready for Google Maps Platform)',
          },
        },
      });
    })
  );

  app.get(
    '/api/incidents',
    readRateLimit,
    asyncHandler(async (req, res) => {
      const [{ incidents }, isReviewer] = await Promise.all([
        deps.listIncidents(),
        isRequestFromVerifiedReviewer(req),
      ]);
      res.json({
        incidents: isReviewer ? incidents : incidents.map(sanitizePublicIncident),
      });
    })
  );

  app.get(
    '/api/incidents/:id',
    validateIncidentId,
    readRateLimit,
    asyncHandler(async (req, res) => {
      const [found, isReviewer] = await Promise.all([
        deps.getIncidentById(req.params.id),
        isRequestFromVerifiedReviewer(req),
      ]);
      if (!found) {
        res.status(404).json({ error: 'Incident not found' });
        return;
      }
      res.json({ incident: isReviewer ? found : sanitizePublicIncident(found) });
    })
  );

  app.get(
    '/api/auth/me',
    requireAuth,
    readRateLimit,
    asyncHandler(async (_req, res) => {
      const user = res.locals.authUser as AuthenticatedUser;
      res.json({ user });
    })
  );

  app.post(
    '/api/incidents',
    requireAuth,
    validateJsonObjectBody('Invalid incident report payload.'),
    validateCreateIncidentInput,
    submitRateLimit,
    asyncHandler(async (req, res) => {
    const authUser = res.locals.authUser as AuthenticatedUser;
    const body = req.body as Partial<CreateIncidentPayload>;
    const {
      title,
      description,
      locationName,
      hasExplicitCoords,
      latitude,
      longitude,
      evidenceImageUrl,
    } = res.locals.validatedCreateIncident as {
      title: string;
      description: string;
      locationName: string;
      hasExplicitCoords: boolean;
      latitude: number;
      longitude: number;
      evidenceImageUrl?: string;
    };
    const sector = sanitizeString(body.sector, 80) || 'Field Submission';
    const reportedBy = sanitizeString(body.reportedBy, 80) || 'Field Reporter';
    const evidenceCaption = sanitizeString(body.evidenceCaption, 180);

    const severity: SeverityLevel = VALID_SEVERITIES.includes(body.severity as SeverityLevel)
      ? (body.severity as SeverityLevel)
      : 'medium';

    const category: HazardCategory = VALID_CATEGORIES.includes(body.category as HazardCategory)
      ? (body.category as HazardCategory)
      : 'Road Flooding';

    const now = new Date().toISOString();
    const id = `FL-RPT-${String(Math.floor(1000 + Math.random() * 9000))}`;

    const newIncident: Incident = {
      id,
      title,
      description,
      category,
      severity,
      reviewStatus: 'unverified',
      isDemo: false,
      locationName,
      sector,
      latitude: Number(latitude.toFixed(4)),
      longitude: Number(longitude.toFixed(4)),
      reportedBy,
      submittedByUid: authUser.uid,
      reportedAt: now,
      updatedAt: now,
      evidenceImageUrl,
      evidenceCaption:
        evidenceCaption || (evidenceImageUrl ? 'Optimized field evidence image' : undefined),
      aiAnalysis: null,
      analysisError: null,
      auditLog: [
        {
          id: `aud-${Date.now()}`,
          timestamp: now,
          actor: reportedBy,
          action: 'Submitted field incident report',
        },
      ],
    };

    const initialDocBytes = getSerializedDocBytes(newIncident);
    if (initialDocBytes > MAX_FIRESTORE_SERIALIZED_BYTES) {
      res.status(400).json({
        error: `Complete report document (${Math.round(
          initialDocBytes / 1024
        )} KB) exceeds the safe 920 KB Firestore document limit. Use a smaller photo or shorter description.`,
      });
      return;
    }

    if (body.runAiAnalysis) {
      try {
        const analysis = await deps.analyzeIncidentWithGemini(newIncident);
        newIncident.aiAnalysis = analysis;
        newIncident.auditLog.push({
          id: `aud-${Date.now() + 1}`,
          timestamp: analysis.analyzedAt,
          actor: `Gemini (${analysis.modelUsed})`,
          action: 'Completed multimodal evidence analysis',
        });
      } catch (err) {
        const safeErr = classifySafeGeminiError(err, 'analysis');
        newIncident.analysisError = safeErr.message;
      }
    }

    // Phase 4.3: Run deterministic duplicate detection + top-2 Gemini refinement (never blocks submission)
    try {
      const { incidents: existingIncidents } = await deps.listIncidents();
      const eligibleIncidents = selectEligibleDuplicateCandidates(existingIncidents, newIncident.id);

      const detectTarget = {
        ...newIncident,
        latitude: hasExplicitCoords ? newIncident.latitude : null,
        longitude: hasExplicitCoords ? newIncident.longitude : null,
      };

      const deterministicAssessment = deps.detectDeterministicDuplicates(
        detectTarget,
        eligibleIncidents
      );

      if (deterministicAssessment.candidates.length > 0) {
        try {
          const refined = await deps.refineDuplicateAssessmentWithGemini(
            detectTarget,
            eligibleIncidents,
            deterministicAssessment
          );
          newIncident.duplicateAssessment = sanitizeAssessmentForSubmission(refined.assessment);
        } catch (err) {
          const safeErr = classifySafeGeminiError(err, 'pairwise');
          newIncident.duplicateAssessment = sanitizeAssessmentForSubmission({
            ...deterministicAssessment,
            aiComparisonStatus: 'unavailable',
            aiComparisonNote: `Gemini pairwise comparison unavailable (${safeErr.message}). Deterministic assessment preserved.`,
          });
        }
      } else {
        newIncident.duplicateAssessment = sanitizeAssessmentForSubmission({
          ...deterministicAssessment,
          aiComparisonStatus: 'not_needed',
        });
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Duplicate detection failed';
      console.error(`[FloodLens] Duplicate detection failed for ${newIncident.id}:`, msg);
      newIncident.duplicateAssessment = {
        status: 'none',
        candidates: [],
        lastCheckedAt: new Date().toISOString(),
        aiComparisonStatus: 'unavailable',
        aiComparisonNote: `Duplicate detection unavailable (${msg}). Incident saved without automated duplicate screening.`,
      };
    }

    const finalDocBytes = getSerializedDocBytes(newIncident);
    if (finalDocBytes > MAX_FIRESTORE_SERIALIZED_BYTES) {
      res.status(400).json({
        error: `Enriched incident document (${Math.round(
          finalDocBytes / 1024
        )} KB) exceeds the safe 920 KB Firestore document limit after AI and duplicate analysis. Use a smaller photo or shorter description.`,
      });
      return;
    }

    try {
      const saved = await deps.saveNewIncident(newIncident);
      res.status(201).json({ incident: saved.incident, persistedTo: saved.persistedTo });
    } catch (err) {
      if (err instanceof FirestoreDocumentSizeError) {
        res.status(err.statusCode).json({ error: err.message });
        return;
      }
      throw err;
    }
  })
);

  app.patch(
    '/api/incidents/:id/review',
    requireReviewer,
    validateIncidentId,
    validateJsonObjectBody('Invalid review payload.'),
    validateReviewInput,
    reviewRateLimit,
    asyncHandler(async (req, res) => {
    const authUser = res.locals.authUser as AuthenticatedUser;
    const current = await deps.getIncidentById(req.params.id);
    if (!current) {
      res.status(404).json({ error: 'Incident not found' });
      return;
    }

    const body = req.body as Partial<UpdateReviewPayload>;

    const reviewerName =
      sanitizeString(body.reviewerName, 80) ||
      authUser.displayName ||
      authUser.email ||
      'Operations Reviewer';
    const reviewerNotes = sanitizeString(body.reviewerNotes, 1000);
    const nextSeverity =
      body.severity && VALID_SEVERITIES.includes(body.severity) ? body.severity : current.severity;
    const now = new Date().toISOString();

    const updated: Incident = {
      ...current,
      reviewStatus: body.reviewStatus as ReviewStatus,
      severity: nextSeverity,
      reviewerNotes: reviewerNotes || current.reviewerNotes,
      reviewedByUid: authUser.uid,
      updatedAt: now,
      auditLog: [
        ...current.auditLog,
        {
          id: `aud-${Date.now()}`,
          timestamp: now,
          actor: reviewerName,
          action: `Verification status changed to ${body.reviewStatus}${
            nextSeverity !== current.severity ? ` (severity set to ${nextSeverity})` : ''
          }`,
          note: reviewerNotes || undefined,
        },
      ],
    };

    try {
      const saved = await deps.updateIncidentRecord(updated);
      res.json({ incident: saved.incident, persistedTo: saved.persistedTo });
    } catch (err) {
      if (err instanceof FirestoreDocumentSizeError) {
        res.status(err.statusCode).json({ error: err.message });
        return;
      }
      throw err;
    }
  })
);

  app.post(
    '/api/incidents/:id/duplicate-review',
    requireReviewer,
    validateIncidentId,
    validateJsonObjectBody('Invalid duplicate review payload.'),
    validateDuplicateReviewInput,
    duplicateReviewRateLimit,
    asyncHandler(async (req, res) => {
    const authUser = res.locals.authUser as AuthenticatedUser;
    const {
      decision,
      reviewerName,
      reviewNote,
      primaryIncidentId,
    } = res.locals.validatedDuplicateReview as {
      decision: DuplicateReviewPayload['decision'];
      reviewerName: string;
      reviewNote?: string;
      primaryIncidentId?: string;
    };
    const body = { decision };

    const current = await deps.getIncidentById(req.params.id);
    if (!current) {
      res.status(404).json({ error: 'Incident not found' });
      return;
    }

    const currentDupStatus = current.duplicateAssessment?.status;
    if (!current.duplicateAssessment || currentDupStatus !== 'possible_duplicate') {
      if (currentDupStatus === 'confirmed_duplicate' || currentDupStatus === 'not_duplicate') {
        res.status(409).json({
          error: `Duplicate review has already been completed (${currentDupStatus}) and cannot be overwritten.`,
        });
        return;
      }
      res.status(409).json({
        error: `Incident is not currently awaiting duplicate review (current status: ${
          currentDupStatus ?? 'none'
        }).`,
      });
      return;
    }

    if (body.decision === 'confirmed_duplicate' && primaryIncidentId) {
      const primary = await deps.getIncidentById(primaryIncidentId);
      if (!primary) {
        res.status(404).json({ error: 'Primary incident not found.' });
        return;
      }
      if (primary.id === current.id) {
        res.status(400).json({
          error: 'An incident cannot reference itself as its primary incident.',
        });
        return;
      }
      if (primary.reviewStatus === 'dismissed') {
        res.status(400).json({
          error: 'Cannot confirm duplicate against a dismissed primary incident.',
        });
        return;
      }
      if (primary.duplicateAssessment?.status === 'confirmed_duplicate') {
        res.status(400).json({
          error: 'Cannot use an incident already marked confirmed_duplicate as the primary incident.',
        });
        return;
      }
    }

    const now = new Date().toISOString();
    const { primaryIncidentId: _prevPrimary, ...preservedAssessment } = current.duplicateAssessment;

    const nextDuplicateAssessment: DuplicateAssessment =
      body.decision === 'confirmed_duplicate'
        ? {
            ...preservedAssessment,
            status: 'confirmed_duplicate',
            primaryIncidentId,
            reviewedBy: reviewerName,
            reviewedByUid: authUser.uid,
            reviewedAt: now,
            ...(reviewNote ? { reviewNote } : {}),
          }
        : {
            ...preservedAssessment,
            status: 'not_duplicate',
            reviewedBy: reviewerName,
            reviewedByUid: authUser.uid,
            reviewedAt: now,
            ...(reviewNote ? { reviewNote } : {}),
          };

    const auditEntry = {
      id: `aud-${Date.now()}`,
      timestamp: now,
      actor: reviewerName,
      action:
        body.decision === 'confirmed_duplicate'
          ? `Duplicate review decision: confirmed_duplicate (primary incident: ${primaryIncidentId})`
          : 'Duplicate review decision: not_duplicate',
      ...(reviewNote ? { note: reviewNote } : {}),
    };

    const updated: Incident = {
      ...current,
      duplicateAssessment: nextDuplicateAssessment,
      updatedAt: now,
      auditLog: [...current.auditLog, auditEntry],
    };

    const updatedDocBytes = getSerializedDocBytes(updated);
    if (updatedDocBytes > MAX_FIRESTORE_SERIALIZED_BYTES) {
      res.status(400).json({
        error: `Reviewed incident document (${Math.round(
          updatedDocBytes / 1024
        )} KB) exceeds the safe 920 KB Firestore document limit. Cannot persist review without risking evidence loss.`,
      });
      return;
    }

    try {
      const saved = await deps.updateIncidentRecord(updated);
      res.json({ incident: saved.incident, persistedTo: saved.persistedTo });
    } catch (err) {
      if (err instanceof FirestoreDocumentSizeError) {
        res.status(err.statusCode).json({ error: err.message });
        return;
      }
      throw err;
    }
  })
);

  app.post(
    '/api/incidents/:id/analyze',
    requireReviewer,
    validateIncidentId,
    analyzeRateLimit,
    asyncHandler(async (req, res) => {
      res.locals.errorCode = 'INTERNAL_ERROR';
      const current = await deps.getIncidentById(req.params.id);
      if (!current) {
        res.status(404).json({ error: 'Incident not found' });
        return;
      }

      try {
        const analysis = await deps.analyzeIncidentWithGemini(current);
        const updated: Incident = {
          ...current,
          aiAnalysis: analysis,
          analysisError: null,
          updatedAt: analysis.analyzedAt,
          auditLog: [
            ...current.auditLog,
            {
              id: `aud-${Date.now()}`,
              timestamp: analysis.analyzedAt,
              actor: `Gemini (${analysis.modelUsed})`,
              action: 'Completed multimodal evidence analysis',
            },
          ],
        };
        const saved = await deps.updateIncidentRecord(updated);
        res.json({ incident: saved.incident, persistedTo: saved.persistedTo });
      } catch (err) {
        if (err instanceof FirestoreDocumentSizeError) {
          res.status(err.statusCode).json({ error: err.message, code: 'DOCUMENT_TOO_LARGE' });
          return;
        }
        if (err instanceof GeminiServiceError) {
          res.status(err.statusCode).json({ error: err.message, code: err.code });
          return;
        }
        throw err;
      }
    })
  );

  app.post(
    '/api/copilot/chat',
    requireAuth,
    validateJsonObjectBody('Invalid Copilot chat payload.'),
    validateCopilotChatInput,
    copilotRateLimit,
    asyncHandler(async (_req, res) => {
      res.locals.errorCode = 'INTERNAL_ERROR';
      const { message, history } = res.locals.validatedCopilotChat as {
        message: string;
        history: CopilotHistoryMessage[];
      };

      // Strictly read-only: retrieve current incident records via the existing repository
      const { incidents } = await deps.listIncidents();

      try {
        const reply = await deps.askCopilotWithGemini({
          message,
          history,
          incidents,
        });
        res.json(reply);
      } catch (err) {
        if (err instanceof GeminiServiceError) {
          res.status(err.statusCode).json({ error: err.message, code: err.code });
          return;
        }
        throw err;
      }
    })
  );

  app.post(
    '/api/reset-demo',
    guardResetDemoProduction,
    requireReviewer,
    resetDemoRateLimit,
    asyncHandler(async (_req, res) => {
      const result = await deps.resetDemoIncidents();
      res.json({ incidents: result.incidents, persistedTo: result.persistedTo });
    })
  );

  app.use(apiErrorHandler);

  return app;
}

export function mountProductionStaticFrontend(
  app: express.Express,
  distDir: string = path.resolve(process.cwd(), 'dist')
): void {
  const indexHtmlPath = path.join(distDir, 'index.html');
  if (!fs.existsSync(indexHtmlPath)) {
    throw new Error(
      `Production build missing at ${indexHtmlPath}. Run "npm run build" before starting in production mode.`
    );
  }
  app.use(express.static(distDir));
  app.get('*', (_req, res) => {
    res.sendFile(indexHtmlPath);
  });
}

async function startServer() {
  const app = createApiApp();

  if (process.env.NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    mountProductionStaticFrontend(app);
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`FloodLens server listening on http://localhost:${PORT}`);
  });
}

const isMainEntry = (() => {
  if (!process.argv[1]) return false;
  try {
    return fs.realpathSync(path.resolve(process.argv[1])) === fs.realpathSync(fileURLToPath(import.meta.url));
  } catch {
    return false;
  }
})();

if (isMainEntry) {
  startServer();
}
