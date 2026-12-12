import fs from 'fs';
import path from 'path';
import { GoogleGenAI, Type } from '@google/genai';
import {
  ImageValidationError,
  MAX_SERVER_IMAGE_BYTES,
  detectImageMimeFromMagicBytes,
  validateAndNormalizeImageDataUrl,
} from './imageValidation.ts';
import type {
  ConfidenceLevel,
  DuplicateAssessment,
  DuplicateCandidate,
  DuplicateRelationship,
  GeminiAnalysis,
  GeminiPairwiseComparison,
  HazardCategory,
  Incident,
  SeverityLevel,
} from '../src/types/incident.ts';
import type { DetectableIncident } from './duplicateDetectionService.ts';

const GEMINI_MODEL = 'gemini-4-hydrogen';
const ALLOWED_IMAGE_DIR = path.resolve(process.cwd(), 'src', 'assets', 'images');
export const GEMINI_REQUEST_TIMEOUT_MS = 20_000;
export const GEMINI_PAIRWISE_TIMEOUT_MS = 15_000;

export class GeminiServiceError extends Error {
  statusCode: number;
  code: string;

  constructor(message: string, statusCode: number, code: string) {
    super(message);
    this.statusCode = statusCode;
    this.code = code;
  }
}

export function isGeminiConfigured(): boolean {
  const key = process.env.GEMINI_API_KEY?.trim();
  return Boolean(key && key !== 'MY_GEMINI_API_KEY');
}

function getGeminiClient(): GoogleGenAI {
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey || apiKey === 'MY_GEMINI_API_KEY') {
    throw new GeminiServiceError(
      'GEMINI_API_KEY is not configured in server environment secrets. Add GEMINI_API_KEY in Settings > Secrets to enable live multimodal analysis.',
      503,
      'GEMINI_NOT_CONFIGURED'
    );
  }

  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      timeout: GEMINI_REQUEST_TIMEOUT_MS,
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

function resolveImagePart(imageUrl?: string): { inlineData: { mimeType: string; data: string } } | null {
  if (!imageUrl) {
    return null;
  }

  // Handle uploaded base64 data URLs using Phase 3A decoded byte limit (450 KB) + magic-byte verification
  if (imageUrl.startsWith('data:image/')) {
    try {
      const { normalizedDataUrl, detectedMime } = validateAndNormalizeImageDataUrl(imageUrl);
      const commaIdx = normalizedDataUrl.indexOf(',');
      const canonicalBase64 = normalizedDataUrl.slice(commaIdx + 1);
      return {
        inlineData: {
          mimeType: detectedMime,
          data: canonicalBase64,
        },
      };
    } catch (err) {
      if (err instanceof ImageValidationError) {
        throw new GeminiServiceError(err.message, err.statusCode, 'INVALID_IMAGE');
      }
      throw new GeminiServiceError('Uploaded image failed validation.', 400, 'INVALID_IMAGE');
    }
  }

  // Handle local generated demo assets safely with strict path confinement, decoded byte limit (450 KB), and magic-byte verification
  if (imageUrl.startsWith('/src/assets/images/')) {
    const fileName = path.basename(imageUrl);
    const resolved = path.resolve(ALLOWED_IMAGE_DIR, fileName);
    if (!resolved.startsWith(ALLOWED_IMAGE_DIR + path.sep)) {
      throw new GeminiServiceError('Invalid asset path.', 400, 'INVALID_ASSET_PATH');
    }
    if (!fs.existsSync(resolved)) {
      return null;
    }
    const stat = fs.statSync(resolved);
    if (stat.size === 0 || stat.size > MAX_SERVER_IMAGE_BYTES) {
      throw new GeminiServiceError(
        `Local asset exceeds the ${Math.round(MAX_SERVER_IMAGE_BYTES / 1024)} KB Gemini image limit.`,
        400,
        'IMAGE_TOO_LARGE'
      );
    }
    const buffer = fs.readFileSync(resolved);
    if (buffer.length === 0 || buffer.length > MAX_SERVER_IMAGE_BYTES) {
      throw new GeminiServiceError(
        `Local asset exceeds the ${Math.round(MAX_SERVER_IMAGE_BYTES / 1024)} KB Gemini image limit.`,
        400,
        'IMAGE_TOO_LARGE'
      );
    }
    const detectedMime = detectImageMimeFromMagicBytes(buffer);
    if (!detectedMime) {
      throw new GeminiServiceError('Local asset failed image signature validation.', 400, 'INVALID_IMAGE');
    }
    return {
      inlineData: {
        mimeType: detectedMime,
        data: buffer.toString('base64'),
      },
    };
  }

  return null;
}

function safeResolveImagePart(
  imageUrl?: string
): { inlineData: { mimeType: string; data: string } } | null {
  try {
    return resolveImagePart(imageUrl);
  } catch {
    return null;
  }
}

export async function analyzeIncidentWithGemini(incident: Incident): Promise<GeminiAnalysis> {
  const ai = getGeminiClient();
  const imagePart = safeResolveImagePart(incident.evidenceImageUrl);

  const promptText = [
    'Analyze this flood/disaster field report for emergency coordination triage.',
    'Be objective, concise, and explicitly call out visual or informational uncertainties.',
    'Do not invent sensor readings, casualty counts, or facts not visible in the evidence or stated in the report.',
    '',
    `Record Type: ${incident.isDemo ? 'Synthetic DEMO training scenario' : 'User-submitted incident report'}`,
    `Title: ${incident.title}`,
    `Category: ${incident.category}`,
    `Reporter Severity Selection: ${incident.severity}`,
    `Location Label: ${incident.locationName} (${incident.sector})`,
    `Description: ${incident.description}`,
    imagePart ? 'An evidence photograph is attached. Examine water turbidity, depth cues, infrastructure, and visibility limits.' : 'No photograph was attached; evaluate based on text report alone and note the missing visual evidence as an uncertainty factor.',
  ].join('\n');

  const parts: Array<{ text: string } | { inlineData: { mimeType: string; data: string } }> = [];
  if (imagePart) {
    parts.push(imagePart);
  }
  parts.push({ text: promptText });

  try {
    const response = await ai.models.generateContent({
      model: GEMINI_MODEL,
      contents: { parts },
      config: {
        systemInstruction:
          'You are a flood risk and disaster evidence analyst assisting human reviewers. Provide conservative, evidence-grounded assessments and highlight uncertainty factors clearly.',
        responseMimeType: 'application/json',
        responseSchema: {
          type: Type.OBJECT,
          properties: {
            summary: {
              type: Type.STRING,
              description: '2-3 sentence objective assessment of visible flood/hazard conditions.',
            },
            observedHazards: {
              type: Type.ARRAY,
              items: { type: Type.STRING },
              description: 'Concise list of observable hazards or infrastructure impacts.',
            },
            estimatedWaterDepth: {
              type: Type.STRING,
              description: 'Qualitative or approximate depth cue (e.g., "Ankle-deep (~10-15 cm)", "Unknown — no depth reference").',
            },
            suggestedSeverity: {
              type: Type.STRING,
              description: 'One of: critical, high, medium, low.',
            },
            confidenceLevel: {
              type: Type.STRING,
              description: 'One of: low, moderate, high.',
            },
            uncertaintyFactors: {
              type: Type.ARRAY,
              items: { type: Type.STRING },
              description: 'Specific limitations, occlusions, missing timestamps, or ambiguities.',
            },
            recommendedVerificationSteps: {
              type: Type.ARRAY,
              items: { type: Type.STRING },
              description: 'Actionable steps for a human reviewer to verify the report.',
            },
          },
          required: [
            'summary',
            'observedHazards',
            'estimatedWaterDepth',
            'suggestedSeverity',
            'confidenceLevel',
            'uncertaintyFactors',
            'recommendedVerificationSteps',
          ],
        },
      },
    });

    const rawText = (response.text ?? '').trim();
    if (!rawText) {
      throw new GeminiServiceError('Gemini returned an empty response.', 502, 'GEMINI_EMPTY_RESPONSE');
    }

    const parsed = JSON.parse(rawText) as {
      summary?: string;
      observedHazards?: string[];
      estimatedWaterDepth?: string;
      suggestedSeverity?: string;
      confidenceLevel?: string;
      uncertaintyFactors?: string[];
      recommendedVerificationSteps?: string[];
    };

    const normalizeSeverity = (val?: string): SeverityLevel => {
      const lower = (val ?? '').toLowerCase();
      if (lower === 'critical' || lower === 'high' || lower === 'medium' || lower === 'low') {
        return lower;
      }
      return incident.severity;
    };

    const normalizeConfidence = (val?: string): ConfidenceLevel => {
      const lower = (val ?? '').toLowerCase();
      if (lower === 'low' || lower === 'moderate' || lower === 'high') {
        return lower;
      }
      return 'moderate';
    };

    return {
      summary: parsed.summary || 'Analysis completed.',
      observedHazards: Array.isArray(parsed.observedHazards) ? parsed.observedHazards.slice(0, 6) : [],
      estimatedWaterDepth: parsed.estimatedWaterDepth || 'Undetermined from available evidence',
      suggestedSeverity: normalizeSeverity(parsed.suggestedSeverity),
      confidenceLevel: normalizeConfidence(parsed.confidenceLevel),
      uncertaintyFactors: Array.isArray(parsed.uncertaintyFactors) ? parsed.uncertaintyFactors.slice(0, 6) : [],
      recommendedVerificationSteps: Array.isArray(parsed.recommendedVerificationSteps)
        ? parsed.recommendedVerificationSteps.slice(0, 5)
        : [],
      modelUsed: GEMINI_MODEL,
      analyzedAt: new Date().toISOString(),
    };
  } catch (err) {
    if (err instanceof GeminiServiceError) {
      throw err;
    }
    const message = err instanceof Error ? err.message : 'Unknown Gemini API error';
    throw new GeminiServiceError(`Gemini analysis failed: ${message}`, 502, 'GEMINI_API_ERROR');
  }
}

export const MAX_GEMINI_PAIRWISE_CANDIDATES = 2;

const ALLOWED_PAIRWISE_RELATIONSHIPS = new Set<DuplicateRelationship>([
  'likely_same_incident',
  'related_nearby_event',
  'distinct_incidents',
]);

const ALLOWED_CONFIDENCE_LEVELS = new Set<ConfidenceLevel>(['low', 'moderate', 'high']);

export interface PairwiseIncidentInput {
  title: string;
  description: string;
  category: HazardCategory;
  severity: SeverityLevel;
  locationName: string;
  sector: string;
  reportedAt: string;
  evidenceCaption?: string;
  evidenceImageUrl?: string;
  aiAnalysis?: GeminiAnalysis | null;
}

export type PairwiseGenerateContentFn = (params: {
  model: string;
  contents: {
    parts: Array<{ text: string } | { inlineData: { mimeType: string; data: string } }>;
  };
  config: Record<string, unknown>;
}) => Promise<{ text?: string }>;

export interface PairwiseComparisonOptions {
  distanceMeters?: number | null;
  timeDeltaMinutes?: number | null;
  timeoutMs?: number;
  generateContent?: PairwiseGenerateContentFn;
}

export interface DuplicateRefinementResult {
  assessment: DuplicateAssessment;
  geminiComparisonAvailable: boolean;
  comparedCount: number;
  unavailableReason?: string;
}

export function buildPairwisePromptPayload(
  reportA: PairwiseIncidentInput,
  reportB: PairwiseIncidentInput,
  options: {
    distanceMeters?: number | null;
    timeDeltaMinutes?: number | null;
    bothImagesAttached: boolean;
  }
): string {
  const formatReportBlock = (label: string, r: PairwiseIncidentInput) => {
    const hazards =
      r.aiAnalysis?.observedHazards && r.aiAnalysis.observedHazards.length > 0
        ? r.aiAnalysis.observedHazards.slice(0, 5).join('; ')
        : 'None recorded';
    return [
      `${label}:`,
      `- Title: ${r.title}`,
      `- Category: ${r.category}`,
      `- Severity: ${r.severity}`,
      `- Location Label: ${r.locationName}`,
      `- Sector: ${r.sector}`,
      `- Reported At: ${r.reportedAt}`,
      `- Description: ${r.description}`,
      `- Observed AI Hazards: ${hazards}`,
      r.evidenceCaption ? `- Photo Caption: ${r.evidenceCaption}` : null,
    ]
      .filter(Boolean)
      .join('\n');
  };

  const distanceSummary =
    typeof options.distanceMeters === 'number' && Number.isFinite(options.distanceMeters)
      ? `${options.distanceMeters} meters apart`
      : 'Unknown (coordinates missing or unavailable)';
  const timeSummary =
    typeof options.timeDeltaMinutes === 'number' && Number.isFinite(options.timeDeltaMinutes)
      ? `${options.timeDeltaMinutes} minutes apart`
      : 'Unknown (timestamp comparison unavailable)';

  return [
    'Compare two disaster/flood reports for emergency triage duplicate intelligence.',
    'Determine whether they describe:',
    '- likely_same_incident: the exact same physical hazard event/location reported twice.',
    '- related_nearby_event: distinct local impacts or cascading hazards in the same storm corridor/area.',
    '- distinct_incidents: unrelated incidents that do not represent the same event.',
    '',
    'Strict Rules:',
    '- Never output or recommend confirmed_duplicate or not_duplicate (only human reviewers make final decisions).',
    '- Never invent observations, matching cues, image details, coordinates, or verification results.',
    '- If coordinates or timestamps are marked Unknown, do not assume proximity or exact time overlap.',
    options.bothImagesAttached
      ? '- Two evidence images are attached (Image A corresponds to Report A; Image B corresponds to Report B). Compare visible landmarks, structures, road geometry, signage, and flood conditions objectively, and set evidenceCompared to true only if you actually compared them.'
      : '- Comparable photographs are NOT available for both reports. Perform text-only comparison, set evidenceCompared to false, and do not claim visual image comparison.',
    '',
    `Measured Geographic Distance: ${distanceSummary}`,
    `Measured Time Delta: ${timeSummary}`,
    '',
    formatReportBlock('Report A (Target)', reportA),
    '',
    formatReportBlock('Report B (Candidate)', reportB),
  ].join('\n');
}

export function parseAndValidatePairwiseResponse(
  rawText: string,
  bothImagesAttached: boolean
): GeminiPairwiseComparison {
  const trimmed = rawText.trim();
  if (!trimmed) {
    throw new GeminiServiceError('Gemini returned an empty pairwise comparison.', 502, 'GEMINI_EMPTY_RESPONSE');
  }

  let parsedUnknown: unknown;
  try {
    parsedUnknown = JSON.parse(trimmed);
  } catch {
    throw new GeminiServiceError('Gemini returned invalid JSON for pairwise comparison.', 502, 'GEMINI_INVALID_JSON');
  }

  if (!parsedUnknown || typeof parsedUnknown !== 'object' || Array.isArray(parsedUnknown)) {
    throw new GeminiServiceError('Gemini pairwise comparison must be a JSON object.', 502, 'GEMINI_INVALID_FIELDS');
  }

  const parsed = parsedUnknown as Record<string, unknown>;

  if (
    typeof parsed.relationship !== 'string' ||
    !ALLOWED_PAIRWISE_RELATIONSHIPS.has(parsed.relationship as DuplicateRelationship)
  ) {
    throw new GeminiServiceError(
      `Invalid pairwise relationship field: ${String(parsed.relationship)}`,
      502,
      'GEMINI_INVALID_FIELDS'
    );
  }

  if (
    typeof parsed.confidence !== 'string' ||
    !ALLOWED_CONFIDENCE_LEVELS.has(parsed.confidence as ConfidenceLevel)
  ) {
    throw new GeminiServiceError(
      `Invalid pairwise confidence field: ${String(parsed.confidence)}`,
      502,
      'GEMINI_INVALID_FIELDS'
    );
  }

  if (typeof parsed.explanation !== 'string' || parsed.explanation.trim().length === 0) {
    throw new GeminiServiceError('Missing or empty pairwise explanation field.', 502, 'GEMINI_INVALID_FIELDS');
  }

  if (
    !Array.isArray(parsed.matchingCues) ||
    !parsed.matchingCues.every((item) => typeof item === 'string')
  ) {
    throw new GeminiServiceError('Invalid matchingCues array in Gemini response.', 502, 'GEMINI_INVALID_FIELDS');
  }

  if (
    !Array.isArray(parsed.differingCues) ||
    !parsed.differingCues.every((item) => typeof item === 'string')
  ) {
    throw new GeminiServiceError('Invalid differingCues array in Gemini response.', 502, 'GEMINI_INVALID_FIELDS');
  }

  if (typeof parsed.evidenceCompared !== 'boolean') {
    throw new GeminiServiceError('Invalid evidenceCompared boolean in Gemini response.', 502, 'GEMINI_INVALID_FIELDS');
  }

  if (!bothImagesAttached && parsed.evidenceCompared) {
    throw new GeminiServiceError(
      'Gemini reported evidenceCompared=true when comparable dual images were not supplied.',
      502,
      'GEMINI_INVALID_FIELDS'
    );
  }

  return {
    relationship: parsed.relationship as DuplicateRelationship,
    confidence: parsed.confidence as ConfidenceLevel,
    explanation: parsed.explanation.trim(),
    matchingCues: parsed.matchingCues.map((c) => c.trim()).filter(Boolean).slice(0, 6),
    differingCues: parsed.differingCues.map((c) => c.trim()).filter(Boolean).slice(0, 6),
    evidenceCompared: bothImagesAttached ? parsed.evidenceCompared : false,
  };
}

export async function compareIncidentPairWithGemini(
  reportA: PairwiseIncidentInput,
  reportB: PairwiseIncidentInput,
  options: PairwiseComparisonOptions = {}
): Promise<GeminiPairwiseComparison> {
  const imagePartA = safeResolveImagePart(reportA.evidenceImageUrl);
  const imagePartB = safeResolveImagePart(reportB.evidenceImageUrl);
  const bothImagesAttached = Boolean(imagePartA && imagePartB);

  const promptText = buildPairwisePromptPayload(reportA, reportB, {
    distanceMeters: options.distanceMeters,
    timeDeltaMinutes: options.timeDeltaMinutes,
    bothImagesAttached,
  });

  const parts: Array<{ text: string } | { inlineData: { mimeType: string; data: string } }> = [];
  if (bothImagesAttached && imagePartA && imagePartB) {
    parts.push({ text: 'Evidence Image for Report A (Target):' });
    parts.push(imagePartA);
    parts.push({ text: 'Evidence Image for Report B (Candidate):' });
    parts.push(imagePartB);
  }
  parts.push({ text: promptText });

  const callGenerateContent: PairwiseGenerateContentFn =
    options.generateContent ??
    (async (params) => {
      const ai = getGeminiClient();
      return ai.models.generateContent(params);
    });

  const timeoutMs =
    typeof options.timeoutMs === 'number' && options.timeoutMs > 0
      ? options.timeoutMs
      : GEMINI_PAIRWISE_TIMEOUT_MS;
  const abortController = new AbortController();
  let timeoutId: ReturnType<typeof setTimeout> | undefined;

  try {
    const requestPromise = callGenerateContent({
      model: GEMINI_MODEL,
      contents: { parts },
      config: {
        abortSignal: abortController.signal,
        systemInstruction:
          'You are an emergency operations triage analyst comparing two flood/disaster reports. Return conservative, evidence-grounded structured JSON. Never fabricate visual cues, coordinates, or review decisions.',
        responseMimeType: 'application/json',
        responseSchema: {
          type: Type.OBJECT,
          properties: {
            relationship: {
              type: Type.STRING,
              description:
                'Must be strictly one of: likely_same_incident, related_nearby_event, distinct_incidents.',
            },
            confidence: {
              type: Type.STRING,
              description: 'Must be strictly one of: low, moderate, high.',
            },
            explanation: {
              type: Type.STRING,
              description:
                'Concise 1-3 sentence explanation citing only observed cues and uncertainties.',
            },
            matchingCues: {
              type: Type.ARRAY,
              items: { type: Type.STRING },
              description: 'Concrete matching clues observed across the two reports.',
            },
            differingCues: {
              type: Type.ARRAY,
              items: { type: Type.STRING },
              description: 'Concrete differences, missing info, or uncertainty factors.',
            },
            evidenceCompared: {
              type: Type.BOOLEAN,
              description:
                'True only if both evidence images were attached and visually compared; false otherwise.',
            },
          },
          required: [
            'relationship',
            'confidence',
            'explanation',
            'matchingCues',
            'differingCues',
            'evidenceCompared',
          ],
        },
      },
    });

    const timeoutPromise = new Promise<never>((_, reject) => {
      timeoutId = setTimeout(() => {
        abortController.abort();
        reject(
          new GeminiServiceError(
            `Gemini pairwise comparison timed out after ${timeoutMs}ms.`,
            504,
            'GEMINI_TIMEOUT'
          )
        );
      }, timeoutMs);
    });

    const response = await Promise.race([requestPromise, timeoutPromise]);

    return parseAndValidatePairwiseResponse(response.text ?? '', bothImagesAttached);
  } catch (err) {
    if (err instanceof GeminiServiceError) {
      throw err;
    }
    const message = err instanceof Error ? err.message : 'Unknown Gemini API error';
    throw new GeminiServiceError(
      `Gemini pairwise comparison failed: ${message}`,
      502,
      'GEMINI_API_ERROR'
    );
  } finally {
    if (timeoutId !== undefined) {
      clearTimeout(timeoutId);
    }
  }
}

export async function refineDuplicateAssessmentWithGemini(
  target: DetectableIncident & { evidenceCaption?: string },
  existingIncidents: Array<DetectableIncident & { evidenceCaption?: string }>,
  deterministicAssessment: DuplicateAssessment,
  options: { generateContent?: PairwiseGenerateContentFn; timeoutMs?: number } = {}
): Promise<DuplicateRefinementResult> {
  if (deterministicAssessment.candidates.length === 0) {
    return {
      assessment: {
        ...deterministicAssessment,
        status: 'none',
        candidates: [],
        aiComparisonStatus: 'not_needed',
      },
      geminiComparisonAvailable: true,
      comparedCount: 0,
    };
  }

  if (!options.generateContent && !isGeminiConfigured()) {
    const reason = 'Gemini pairwise comparison unavailable (API key not configured).';
    return {
      assessment: {
        ...deterministicAssessment,
        candidates: [...deterministicAssessment.candidates],
        aiComparisonStatus: 'unavailable',
        aiComparisonNote: reason,
      },
      geminiComparisonAvailable: false,
      comparedCount: 0,
      unavailableReason: reason,
    };
  }

  const incidentById = new Map(existingIncidents.map((inc) => [inc.id, inc]));
  const topCandidates = deterministicAssessment.candidates.slice(0, MAX_GEMINI_PAIRWISE_CANDIDATES);
  const updatedById = new Map<string, DuplicateCandidate>();
  const failureReasons: string[] = [];
  let succeededCount = 0;

  for (const cand of topCandidates) {
    const candidateIncident = incidentById.get(cand.candidateIncidentId);
    if (!candidateIncident) {
      failureReasons.push(`Candidate ${cand.candidateIncidentId} record unavailable for comparison.`);
      continue;
    }

    try {
      const comparison = await compareIncidentPairWithGemini(target, candidateIncident, {
        distanceMeters: cand.distanceMeters,
        timeDeltaMinutes: cand.timeDeltaMinutes,
        timeoutMs: options.timeoutMs,
        generateContent: options.generateContent,
      });

      updatedById.set(cand.candidateIncidentId, {
        ...cand,
        relationship: comparison.relationship,
        confidence: comparison.confidence,
        source: 'deterministic_plus_gemini',
        explanation: comparison.explanation,
        matchingCues:
          comparison.matchingCues.length > 0 ? comparison.matchingCues : cand.matchingCues,
        differingCues:
          comparison.differingCues.length > 0 ? comparison.differingCues : cand.differingCues,
        evidenceCompared: comparison.evidenceCompared,
      });
      succeededCount += 1;
    } catch (err) {
      const reason = err instanceof Error ? err.message : 'Comparison failed';
      failureReasons.push(reason);
    }
  }

  const finalCandidates = deterministicAssessment.candidates.map(
    (cand) => updatedById.get(cand.candidateIncidentId) ?? cand
  );

  // Never alter status away from deterministic 'possible_duplicate' | 'none'; human reviewer decides final outcome.
  const safeStatus = finalCandidates.length > 0 ? 'possible_duplicate' : 'none';

  if (succeededCount === 0) {
    const reason = `Gemini pairwise comparison unavailable (${failureReasons[0] ?? 'upstream error'}). Deterministic assessment preserved.`;
    return {
      assessment: {
        ...deterministicAssessment,
        status: safeStatus,
        candidates: finalCandidates,
        aiComparisonStatus: 'unavailable',
        aiComparisonNote: reason,
      },
      geminiComparisonAvailable: false,
      comparedCount: 0,
      unavailableReason: reason,
    };
  }

  if (succeededCount < topCandidates.length) {
    const reason = `Gemini pairwise comparison partially unavailable (${succeededCount}/${topCandidates.length} compared).`;
    return {
      assessment: {
        ...deterministicAssessment,
        status: safeStatus,
        candidates: finalCandidates,
        aiComparisonStatus: 'partial',
        aiComparisonNote: reason,
      },
      geminiComparisonAvailable: true,
      comparedCount: succeededCount,
      unavailableReason: reason,
    };
  }

  return {
    assessment: {
      ...deterministicAssessment,
      status: safeStatus,
      candidates: finalCandidates,
      aiComparisonStatus: 'completed',
    },
    geminiComparisonAvailable: true,
    comparedCount: succeededCount,
  };
}
