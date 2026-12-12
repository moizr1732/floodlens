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
  GeminiServiceError,
  isGeminiConfigured,
  refineDuplicateAssessmentWithGemini,
} from './server/geminiService.ts';
import {
  ImageValidationError,
  MAX_FIRESTORE_SERIALIZED_BYTES,
  validateAndNormalizeImageDataUrl,
} from './server/imageValidation.ts';
import {
  FirestoreDocumentSizeError,
  getIncidentById,
  getSerializedDocBytes,
  listIncidents,
  resetDemoIncidents,
  saveNewIncident,
  updateIncidentRecord,
} from './server/incidentRepository.ts';
import type {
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
  detectDeterministicDuplicates: typeof detectDeterministicDuplicates;
  refineDuplicateAssessmentWithGemini: typeof refineDuplicateAssessmentWithGemini;
  testFirestoreReadConnection: typeof testFirestoreReadConnection;
  isGeminiConfigured: typeof isGeminiConfigured;
}

const DEFAULT_DEPS: ServerDependencies = {
  listIncidents,
  getIncidentById,
  saveNewIncident,
  updateIncidentRecord,
  resetDemoIncidents,
  analyzeIncidentWithGemini,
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

export function createApiApp(customDeps: Partial<ServerDependencies> = {}): express.Express {
  const deps: ServerDependencies = { ...DEFAULT_DEPS, ...customDeps };
  const app = express();
  app.use(express.json({ limit: '10mb' }));

  type AsyncRouteHandler = (
    req: express.Request,
    res: express.Response,
    next: express.NextFunction
  ) => Promise<unknown>;

  const asyncHandler = (fn: AsyncRouteHandler): express.RequestHandler => {
    return (req, res, next) => {
      fn(req, res, next).catch(next);
    };
  };

  app.get(
    '/api/health',
    asyncHandler(async (_req, res) => {
      const firestoreCheck = await deps.testFirestoreReadConnection();
      const geminiReady = deps.isGeminiConfigured();

      res.json({
        status: 'ok',
        geminiConfigured: geminiReady,
        persistenceMode: firestoreCheck.connected
          ? `Cloud Firestore (${firestoreCheck.projectId} · default) + JSON fallback`
          : 'Local JSON fallback (Firestore unavailable)',
        integrations: {
          gemini: {
            ready: geminiReady,
            mode: geminiReady
              ? 'Server-side Gemini API active'
              : 'Requires GEMINI_API_KEY in Secrets',
          },
          firestore: {
            ready: firestoreCheck.connected,
            mode: firestoreCheck.connected
              ? `Cloud Firestore active (${firestoreCheck.projectId} · default)`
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
    asyncHandler(async (_req, res) => {
      const { incidents } = await deps.listIncidents();
      res.json({ incidents });
    })
  );

  app.get(
    '/api/incidents/:id',
    asyncHandler(async (req, res) => {
      const found = await deps.getIncidentById(req.params.id);
      if (!found) {
        res.status(404).json({ error: 'Incident not found' });
        return;
      }
      res.json({ incident: found });
    })
  );

  app.post(
    '/api/incidents',
    asyncHandler(async (req, res) => {
    const body = req.body as Partial<CreateIncidentPayload>;
    const title = sanitizeString(body.title, 140);
    const description = sanitizeString(body.description, 2000);
    const locationName = sanitizeString(body.locationName, 140);
    const sector = sanitizeString(body.sector, 80) || 'Field Submission';
    const reportedBy = sanitizeString(body.reportedBy, 80) || 'Field Reporter';
    const evidenceCaption = sanitizeString(body.evidenceCaption, 180);

    if (!title || !description || !locationName) {
      res.status(400).json({ error: 'Title, description, and location name are required.' });
      return;
    }

    const severity: SeverityLevel = VALID_SEVERITIES.includes(body.severity as SeverityLevel)
      ? (body.severity as SeverityLevel)
      : 'medium';

    const category: HazardCategory = VALID_CATEGORIES.includes(body.category as HazardCategory)
      ? (body.category as HazardCategory)
      : 'Road Flooding';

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
        const msg = err instanceof Error ? err.message : 'Gemini analysis unavailable';
        newIncident.analysisError = msg;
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
          const reason = err instanceof Error ? err.message : 'Gemini comparison unavailable';
          newIncident.duplicateAssessment = sanitizeAssessmentForSubmission({
            ...deterministicAssessment,
            aiComparisonStatus: 'unavailable',
            aiComparisonNote: `Gemini pairwise comparison unavailable (${reason}). Deterministic assessment preserved.`,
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
    asyncHandler(async (req, res) => {
    const current = await deps.getIncidentById(req.params.id);
    if (!current) {
      res.status(404).json({ error: 'Incident not found' });
      return;
    }

    const body = req.body as Partial<UpdateReviewPayload>;
    if (!VALID_REVIEW_STATUSES.includes(body.reviewStatus as ReviewStatus)) {
      res.status(400).json({ error: 'Invalid review status.' });
      return;
    }

    const reviewerName = sanitizeString(body.reviewerName, 80) || 'Operations Reviewer';
    const reviewerNotes = sanitizeString(body.reviewerNotes, 1000);
    const nextSeverity =
      body.severity && VALID_SEVERITIES.includes(body.severity) ? body.severity : current.severity;
    const now = new Date().toISOString();

    const updated: Incident = {
      ...current,
      reviewStatus: body.reviewStatus as ReviewStatus,
      severity: nextSeverity,
      reviewerNotes: reviewerNotes || current.reviewerNotes,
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
    asyncHandler(async (req, res) => {
    const rawBody = req.body;
    if (!rawBody || typeof rawBody !== 'object' || Array.isArray(rawBody)) {
      res.status(400).json({ error: 'Invalid duplicate review payload.' });
      return;
    }

    const body = rawBody as Partial<DuplicateReviewPayload>;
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
            reviewedAt: now,
            ...(reviewNote ? { reviewNote } : {}),
          }
        : {
            ...preservedAssessment,
            status: 'not_duplicate',
            reviewedBy: reviewerName,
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
      const message = err instanceof Error ? err.message : 'Failed to persist duplicate review.';
      res.status(500).json({ error: message });
    }
  })
);

  app.post(
    '/api/incidents/:id/analyze',
    asyncHandler(async (req, res) => {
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
        const message = err instanceof Error ? err.message : 'Unexpected analysis error';
        res.status(500).json({ error: message, code: 'INTERNAL_ERROR' });
      }
    })
  );

  app.post(
    '/api/reset-demo',
    asyncHandler(async (_req, res) => {
      if (process.env.NODE_ENV === 'production') {
        res.status(403).json({ error: 'Demo dataset reset is disabled in production mode.' });
        return;
      }
      const result = await deps.resetDemoIncidents();
      res.json({ incidents: result.incidents, persistedTo: result.persistedTo });
    })
  );

  const errorHandler: express.ErrorRequestHandler = (err, _req, res, next) => {
    if (res.headersSent) {
      return next(err);
    }
    console.error('[FloodLens] Uncaught server error:', err);
    const status = (err as { statusCode?: number }).statusCode || 500;
    const message = err instanceof Error ? err.message : 'Internal Server Error';
    res.status(status).json({
      error: status === 500 ? 'An unexpected server error occurred.' : message,
    });
  };
  app.use(errorHandler);

  return app;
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
    const distDir = path.resolve(process.cwd(), 'dist');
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
