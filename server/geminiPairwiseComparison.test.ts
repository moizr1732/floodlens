import assert from 'node:assert/strict';
import test from 'node:test';
import { detectDeterministicDuplicates } from './duplicateDetectionService.ts';
import {
  analyzeIncidentWithGemini,
  compareIncidentPairWithGemini,
  GeminiServiceError,
  isGeminiConfigured,
  parseAndValidatePairwiseResponse,
  refineDuplicateAssessmentWithGemini,
  resolveGeminiApiKey,
  type PairwiseGenerateContentFn,
} from './geminiService.ts';
import type { Incident } from '../src/types/incident.ts';

const BASE_TIME = new Date('2026-12-11T18:00:00.000Z').getTime();
const minsBefore = (mins: number) => new Date(BASE_TIME - mins * 60_000).toISOString();

function makeFakeJpegDataUrl(decodedBytes: number): string {
  const buf = Buffer.alloc(Math.max(12, decodedBytes), 0x2a);
  buf[0] = 0xff;
  buf[1] = 0xd8;
  buf[2] = 0xff;
  buf[3] = 0xe0;
  return `data:image/jpeg;base64,${buf.toString('base64')}`;
}

function makeFakePngDataUrl(decodedBytes: number): string {
  const buf = Buffer.alloc(Math.max(12, decodedBytes), 0x1b);
  const sig = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
  sig.forEach((b, i) => {
    buf[i] = b;
  });
  return `data:image/png;base64,${buf.toString('base64')}`;
}

function makeIncident(overrides: Partial<Incident> & { id: string }): Incident {
  return {
    id: overrides.id,
    title: overrides.title ?? 'Submerged lower lanes at Riverbend Underpass',
    description:
      overrides.description ??
      'Murky standing water covering westbound lanes beneath concrete rail overpass near orange traffic cones.',
    category: overrides.category ?? 'Road Flooding',
    severity: overrides.severity ?? 'critical',
    reviewStatus: overrides.reviewStatus ?? 'in_review',
    isDemo: overrides.isDemo ?? false,
    locationName: overrides.locationName ?? 'Riverbend Rail Underpass',
    sector: overrides.sector ?? 'North Basin',
    latitude: overrides.latitude ?? 45.5234,
    longitude: overrides.longitude ?? -122.6762,
    reportedBy: overrides.reportedBy ?? 'Private Citizen Alice (alice@example.com)',
    reportedAt: overrides.reportedAt ?? minsBefore(20),
    updatedAt: overrides.updatedAt ?? minsBefore(20),
    evidenceImageUrl: overrides.evidenceImageUrl,
    evidenceCaption: overrides.evidenceCaption,
    aiAnalysis: overrides.aiAnalysis ?? null,
    reviewerNotes: overrides.reviewerNotes ?? 'Internal sensitive dispatch note',
    auditLog: overrides.auditLog ?? [
      {
        id: 'audit-1',
        timestamp: minsBefore(20),
        actor: 'Dispatcher Bob (bob@agency.gov)',
        action: 'Created',
      },
    ],
  };
}

test('text-only comparison sends minimal non-PII fields and returns validated JSON', async () => {
  const reportA = makeIncident({
    id: 'FL-A',
    reportedBy: 'Secret Reporter Name 123',
    reviewerNotes: 'Confidential internal note',
    evidenceImageUrl: undefined,
  });
  const reportB = makeIncident({
    id: 'FL-B',
    reportedAt: minsBefore(35),
    evidenceImageUrl: makeFakeJpegDataUrl(2048), // Only one report has an image -> text-only comparison
  });

  let capturedPrompt = '';
  let capturedPartsCount = 0;
  let capturedHasInlineImage = false;
  let capturedModel = '';

  const mockGenerate: PairwiseGenerateContentFn = async (params) => {
    capturedModel = params.model;
    capturedPartsCount = params.contents.parts.length;
    capturedHasInlineImage = params.contents.parts.some((p) => 'inlineData' in p);
    capturedPrompt = params.contents.parts
      .filter((p): p is { text: string } => 'text' in p)
      .map((p) => p.text)
      .join('\n');

    return {
      text: JSON.stringify({
        relationship: 'likely_same_incident',
        confidence: 'high',
        explanation:
          'Both reports describe submerged westbound lanes at the Riverbend rail underpass with orange traffic cones within 15 minutes.',
        matchingCues: [
          'Same Riverbend rail underpass corridor',
          'Both describe murky water across westbound lanes',
        ],
        differingCues: ['Visual image comparison skipped because only one report included a photo'],
        evidenceCompared: false,
      }),
    };
  };

  const result = await compareIncidentPairWithGemini(reportA, reportB, {
    distanceMeters: 45,
    timeDeltaMinutes: 15,
    generateContent: mockGenerate,
  });

  assert.equal(capturedModel, 'gemini-4-hydrogen');
  assert.equal(capturedPartsCount, 1);
  assert.equal(capturedHasInlineImage, false);
  // Minimum info only: no PII or internal audit/review notes
  assert.equal(capturedPrompt.includes('Secret Reporter Name 123'), false);
  assert.equal(capturedPrompt.includes('Confidential internal note'), false);
  assert.equal(capturedPrompt.includes('bob@agency.gov'), false);

  assert.equal(result.relationship, 'likely_same_incident');
  assert.equal(result.confidence, 'high');
  assert.equal(result.evidenceCompared, false);
  assert.equal(result.matchingCues.length, 2);
});

test('valid dual-image data URLs (including ~400 KB decoded bytes whose base64 exceeds 450 KB) attach both images', async () => {
  // 400 KB binary JPEG -> ~533 KB base64 string, still under the 450 KB decoded byte ceiling
  const largeValidJpeg = makeFakeJpegDataUrl(400 * 1024);
  const validPng = makeFakePngDataUrl(16 * 1024);

  assert.ok(largeValidJpeg.length > 450 * 1024);

  const reportA = makeIncident({
    id: 'FL-IMG-A',
    evidenceImageUrl: largeValidJpeg,
  });
  const reportB = makeIncident({
    id: 'FL-IMG-B',
    evidenceImageUrl: validPng,
  });

  let inlineParts: Array<{ mimeType: string; data: string }> = [];
  const mockGenerate: PairwiseGenerateContentFn = async (params) => {
    inlineParts = params.contents.parts
      .filter((p): p is { inlineData: { mimeType: string; data: string } } => 'inlineData' in p)
      .map((p) => p.inlineData);
    return {
      text: JSON.stringify({
        relationship: 'related_nearby_event',
        confidence: 'moderate',
        explanation:
          'Photo A shows a flooded rail underpass while Photo B shows an overflowing storm drain grate along the curb; these appear to be separate nearby impacts.',
        matchingCues: ['Same North Basin corridor and storm window'],
        differingCues: ['Distinct physical structures shown in photos (underpass vs curb drain)'],
        evidenceCompared: true,
      }),
    };
  };

  const result = await compareIncidentPairWithGemini(reportA, reportB, {
    distanceMeters: 180,
    timeDeltaMinutes: 12,
    generateContent: mockGenerate,
  });

  assert.equal(inlineParts.length, 2);
  assert.equal(inlineParts[0].mimeType, 'image/jpeg');
  assert.equal(inlineParts[1].mimeType, 'image/png');
  assert.equal(result.relationship, 'related_nearby_event');
  assert.equal(result.evidenceCompared, true);
});

test('malformed or corrupted image data URL safely falls back to text-only comparison', async () => {
  const validJpeg = makeFakeJpegDataUrl(4096);
  const spoofedSignatureDataUrl = `data:image/jpeg;base64,${Buffer.from('plain text masquerading as jpeg').toString('base64')}`;
  const brokenBase64DataUrl = 'data:image/jpeg;base64,***not-base64***';

  for (const badUrl of [spoofedSignatureDataUrl, brokenBase64DataUrl]) {
    let inlineCount = -1;
    const mockGenerate: PairwiseGenerateContentFn = async (params) => {
      inlineCount = params.contents.parts.filter((p) => 'inlineData' in p).length;
      return {
        text: JSON.stringify({
          relationship: 'likely_same_incident',
          confidence: 'moderate',
          explanation: 'Text-only fallback comparison after ignoring invalid image payload.',
          matchingCues: ['Same Riverbend location'],
          differingCues: ['Image comparison unavailable'],
          evidenceCompared: false,
        }),
      };
    };

    const result = await compareIncidentPairWithGemini(
      makeIncident({ id: 'FL-VALID-IMG', evidenceImageUrl: validJpeg }),
      makeIncident({ id: 'FL-BAD-IMG', evidenceImageUrl: badUrl }),
      { distanceMeters: 50, timeDeltaMinutes: 10, generateContent: mockGenerate }
    );

    assert.equal(inlineCount, 0);
    assert.equal(result.evidenceCompared, false);
  }
});

test('oversized uploaded (>450 KB decoded) images are excluded while optimized local demo images (<=450 KB) are attached to Gemini', async () => {
  const oversizedUploaded = makeFakeJpegDataUrl(451 * 1024);
  const validSmall = makeFakeJpegDataUrl(2048);

  // Case 1: Oversized uploaded data URL paired with valid image -> text-only
  let uploadedInlineCount = -1;
  await compareIncidentPairWithGemini(
    makeIncident({ id: 'FL-OVER-UP-A', evidenceImageUrl: oversizedUploaded }),
    makeIncident({ id: 'FL-OVER-UP-B', evidenceImageUrl: validSmall }),
    {
      generateContent: async (params) => {
        uploadedInlineCount = params.contents.parts.filter((p) => 'inlineData' in p).length;
        return {
          text: JSON.stringify({
            relationship: 'likely_same_incident',
            confidence: 'moderate',
            explanation: 'Compared via text only; oversized photo excluded.',
            matchingCues: ['Same intersection'],
            differingCues: ['Photo comparison unavailable'],
            evidenceCompared: false,
          }),
        };
      },
    }
  );
  assert.equal(uploadedInlineCount, 0);

  // Case 2: Optimized local demo assets (<=380 KB on disk after Milestone 7.1) -> both attached
  let demoInlineCount = -1;
  const demoResult = await compareIncidentPairWithGemini(
    makeIncident({
      id: 'FL-DEMO-A',
      evidenceImageUrl: '/src/assets/images/demo_flood_underpass_1797013749844.jpg',
    }),
    makeIncident({
      id: 'FL-DEMO-B',
      evidenceImageUrl: '/src/assets/images/demo_drain_backup_1797013750088.jpg',
    }),
    {
      generateContent: async (params) => {
        demoInlineCount = params.contents.parts.filter((p) => 'inlineData' in p).length;
        return {
          text: JSON.stringify({
            relationship: 'related_nearby_event',
            confidence: 'moderate',
            explanation: 'Compared both optimized demo evidence photographs.',
            matchingCues: ['Same corridor'],
            differingCues: ['Different structures visible in photos'],
            evidenceCompared: true,
          }),
        };
      },
    }
  );
  assert.equal(demoInlineCount, 2);
  assert.equal(demoResult.evidenceCompared, true);
});

test('parseAndValidatePairwiseResponse rejects empty response, invalid JSON, bad enums, bad arrays, and hallucinated evidenceCompared', () => {
  assert.throws(() => parseAndValidatePairwiseResponse('   ', false), {
    code: 'GEMINI_EMPTY_RESPONSE',
  });

  assert.throws(() => parseAndValidatePairwiseResponse('{not valid json', false), {
    code: 'GEMINI_INVALID_JSON',
  });

  // Forbidden review decisions in relationship
  for (const forbidden of ['confirmed_duplicate', 'not_duplicate']) {
    assert.throws(
      () =>
        parseAndValidatePairwiseResponse(
          JSON.stringify({
            relationship: forbidden,
            confidence: 'high',
            explanation: 'Forbidden decision.',
            matchingCues: [],
            differingCues: [],
            evidenceCompared: false,
          }),
          false
        ),
      { code: 'GEMINI_INVALID_FIELDS' }
    );
  }

  // Invalid confidence enum
  assert.throws(
    () =>
      parseAndValidatePairwiseResponse(
        JSON.stringify({
          relationship: 'likely_same_incident',
          confidence: 'extreme',
          explanation: 'Invalid confidence enum.',
          matchingCues: ['cue'],
          differingCues: [],
          evidenceCompared: false,
        }),
        false
      ),
    { code: 'GEMINI_INVALID_FIELDS' }
  );

  // Non-array matchingCues / differingCues
  assert.throws(
    () =>
      parseAndValidatePairwiseResponse(
        JSON.stringify({
          relationship: 'likely_same_incident',
          confidence: 'high',
          explanation: 'Non-array matchingCues.',
          matchingCues: 'same road',
          differingCues: [],
          evidenceCompared: false,
        }),
        false
      ),
    { code: 'GEMINI_INVALID_FIELDS' }
  );

  assert.throws(
    () =>
      parseAndValidatePairwiseResponse(
        JSON.stringify({
          relationship: 'likely_same_incident',
          confidence: 'high',
          explanation: 'Non-array differingCues.',
          matchingCues: [],
          differingCues: { cue: 'different' },
          evidenceCompared: false,
        }),
        false
      ),
    { code: 'GEMINI_INVALID_FIELDS' }
  );

  // Arrays containing non-string values
  assert.throws(
    () =>
      parseAndValidatePairwiseResponse(
        JSON.stringify({
          relationship: 'likely_same_incident',
          confidence: 'high',
          explanation: 'Non-string item in matchingCues.',
          matchingCues: ['valid cue', 42],
          differingCues: [],
          evidenceCompared: false,
        }),
        false
      ),
    { code: 'GEMINI_INVALID_FIELDS' }
  );

  assert.throws(
    () =>
      parseAndValidatePairwiseResponse(
        JSON.stringify({
          relationship: 'likely_same_incident',
          confidence: 'high',
          explanation: 'Non-string item in differingCues.',
          matchingCues: [],
          differingCues: [null],
          evidenceCompared: false,
        }),
        false
      ),
    { code: 'GEMINI_INVALID_FIELDS' }
  );

  // Empty explanation
  assert.throws(
    () =>
      parseAndValidatePairwiseResponse(
        JSON.stringify({
          relationship: 'likely_same_incident',
          confidence: 'high',
          explanation: '',
          matchingCues: ['cue'],
          differingCues: [],
          evidenceCompared: false,
        }),
        false
      ),
    { code: 'GEMINI_INVALID_FIELDS' }
  );

  // Claiming evidenceCompared=true without both images must fail validation
  assert.throws(
    () =>
      parseAndValidatePairwiseResponse(
        JSON.stringify({
          relationship: 'likely_same_incident',
          confidence: 'moderate',
          explanation: 'Compared photos.',
          matchingCues: ['Same road'],
          differingCues: [],
          evidenceCompared: true,
        }),
        false
      ),
    { code: 'GEMINI_INVALID_FIELDS' }
  );
});

test('refineDuplicateAssessmentWithGemini handles partial success (1 enriches, 1 stays deterministic_only, status partial)', async () => {
  const target = makeIncident({ id: 'FL-PART-TARGET', reportedAt: minsBefore(5) });
  const existing = [
    makeIncident({ id: 'FL-PART-1', reportedAt: minsBefore(10) }),
    makeIncident({
      id: 'FL-PART-2',
      title: 'Westbound lanes submerged near Riverbend underpass',
      reportedAt: minsBefore(20),
    }),
  ];

  const deterministic = detectDeterministicDuplicates(target, existing);
  assert.equal(deterministic.candidates.length, 2);

  let callIndex = 0;
  const result = await refineDuplicateAssessmentWithGemini(target, existing, deterministic, {
    generateContent: async () => {
      callIndex += 1;
      if (callIndex === 2) {
        throw new Error('Upstream transient failure on second pair');
      }
      return {
        text: JSON.stringify({
          relationship: 'likely_same_incident',
          confidence: 'high',
          explanation: 'Matched same westbound underpass hazard.',
          matchingCues: ['Riverbend rail underpass westbound lanes'],
          differingCues: ['No photo comparison'],
          evidenceCompared: false,
        }),
      };
    },
  });

  assert.equal(result.geminiComparisonAvailable, true);
  assert.equal(result.comparedCount, 1);
  assert.equal(result.assessment.status, 'possible_duplicate');
  assert.equal(result.assessment.aiComparisonStatus, 'partial');
  assert.ok(result.assessment.aiComparisonNote?.includes('1/2'));

  assert.equal(result.assessment.candidates[0].source, 'deterministic_plus_gemini');
  assert.equal(
    result.assessment.candidates[0].explanation,
    'Matched same westbound underpass hazard.'
  );
  assert.deepEqual(result.assessment.candidates[1], deterministic.candidates[1]);
});

test('refineDuplicateAssessmentWithGemini preserves deterministic assessment unchanged on Gemini error, timeout, or invalid JSON', async () => {
  const target = makeIncident({ id: 'FL-TARGET', reportedAt: minsBefore(5) });
  const existing = [
    makeIncident({ id: 'FL-CAND-1', reportedAt: minsBefore(20) }),
    makeIncident({
      id: 'FL-CAND-2',
      title: 'Westbound lanes submerged near Riverbend underpass',
      reportedAt: minsBefore(25),
    }),
  ];
  const deterministic = detectDeterministicDuplicates(target, existing);
  assert.equal(deterministic.status, 'possible_duplicate');
  assert.equal(deterministic.candidates.length, 2);

  // Case 1: Gemini SDK throws an upstream error
  const errorResult = await refineDuplicateAssessmentWithGemini(target, existing, deterministic, {
    generateContent: async () => {
      throw new Error('503 Service Unavailable');
    },
  });

  assert.equal(errorResult.geminiComparisonAvailable, false);
  assert.equal(errorResult.comparedCount, 0);
  assert.equal(errorResult.assessment.status, 'possible_duplicate');
  assert.equal(errorResult.assessment.aiComparisonStatus, 'unavailable');
  assert.ok(errorResult.assessment.aiComparisonNote?.includes('unavailable'));
  assert.deepEqual(errorResult.assessment.candidates, deterministic.candidates);

  // Case 2: Gemini returns invalid JSON
  const invalidJsonResult = await refineDuplicateAssessmentWithGemini(
    target,
    existing,
    deterministic,
    {
      generateContent: async () => ({ text: 'corrupted-json' }),
    }
  );

  assert.equal(invalidJsonResult.geminiComparisonAvailable, false);
  assert.equal(invalidJsonResult.assessment.aiComparisonStatus, 'unavailable');
  assert.deepEqual(invalidJsonResult.assessment.candidates, deterministic.candidates);

  // Case 3: Request times out -> aborts signal, preserves deterministic fallback
  let observedSignal: AbortSignal | undefined;
  const timeoutResult = await refineDuplicateAssessmentWithGemini(target, existing, deterministic, {
    timeoutMs: 25,
    generateContent: async (params) => {
      observedSignal = params.config.abortSignal as AbortSignal | undefined;
      return new Promise(() => {
        // Never resolves to exercise bounded request timeout
      });
    },
  });

  assert.equal(observedSignal?.aborted, true);
  assert.equal(timeoutResult.geminiComparisonAvailable, false);
  assert.equal(timeoutResult.comparedCount, 0);
  assert.equal(timeoutResult.assessment.aiComparisonStatus, 'unavailable');
  assert.ok(timeoutResult.assessment.aiComparisonNote?.toLowerCase().includes('timed out'));
  assert.deepEqual(timeoutResult.assessment.candidates, deterministic.candidates);
});

test('refineDuplicateAssessmentWithGemini preserves deterministic assessment when GEMINI_API_KEY is missing', async () => {
  const target = makeIncident({ id: 'FL-TARGET-NOKEY', reportedAt: minsBefore(5) });
  const existing = [makeIncident({ id: 'FL-CAND-NOKEY', reportedAt: minsBefore(20) })];
  const deterministic = detectDeterministicDuplicates(target, existing);

  const prevPrimary = process.env.GEMINI_KEY_API;
  const prevFallback = process.env.GEMINI_API_KEY;
  delete process.env.GEMINI_KEY_API;
  delete process.env.GEMINI_API_KEY;
  try {
    const result = await refineDuplicateAssessmentWithGemini(target, existing, deterministic);
    assert.equal(result.geminiComparisonAvailable, false);
    assert.equal(result.comparedCount, 0);
    assert.equal(result.assessment.aiComparisonStatus, 'unavailable');
    assert.deepEqual(result.assessment.candidates, deterministic.candidates);
  } finally {
    if (prevPrimary !== undefined) {
      process.env.GEMINI_KEY_API = prevPrimary;
    } else {
      delete process.env.GEMINI_KEY_API;
    }
    if (prevFallback !== undefined) {
      process.env.GEMINI_API_KEY = prevFallback;
    } else {
      delete process.env.GEMINI_API_KEY;
    }
  }
});

test('Gemini API key resolution prioritizes GEMINI_KEY_API, falls back to GEMINI_API_KEY, and fails safely with GEMINI_NOT_CONFIGURED when both are missing', async () => {
  // 1. New variable GEMINI_KEY_API takes priority when both are set
  assert.equal(
    resolveGeminiApiKey({
      GEMINI_KEY_API: 'new-test-key',
      GEMINI_API_KEY: 'legacy-test-key',
    }),
    'new-test-key'
  );

  // 2. Falls back to GEMINI_API_KEY when GEMINI_KEY_API is missing, empty, or placeholder
  assert.equal(
    resolveGeminiApiKey({
      GEMINI_API_KEY: 'legacy-test-key',
    }),
    'legacy-test-key'
  );
  assert.equal(
    resolveGeminiApiKey({
      GEMINI_KEY_API: '   ',
      GEMINI_API_KEY: 'legacy-test-key',
    }),
    'legacy-test-key'
  );
  assert.equal(
    resolveGeminiApiKey({
      GEMINI_KEY_API: 'MY_GEMINI_API_KEY',
      GEMINI_API_KEY: 'legacy-test-key',
    }),
    'legacy-test-key'
  );

  // 3. Both missing or placeholders -> null + GEMINI_NOT_CONFIGURED (503)
  assert.equal(resolveGeminiApiKey({}), null);
  assert.equal(
    resolveGeminiApiKey({
      GEMINI_KEY_API: 'MY_GEMINI_API_KEY',
      GEMINI_API_KEY: 'MY_GEMINI_API_KEY',
    }),
    null
  );

  const prevPrimary = process.env.GEMINI_KEY_API;
  const prevFallback = process.env.GEMINI_API_KEY;
  try {
    process.env.GEMINI_KEY_API = 'primary-env-key';
    process.env.GEMINI_API_KEY = 'legacy-env-key';
    assert.equal(isGeminiConfigured(), true);
    assert.equal(resolveGeminiApiKey(), 'primary-env-key');

    delete process.env.GEMINI_KEY_API;
    assert.equal(isGeminiConfigured(), true);
    assert.equal(resolveGeminiApiKey(), 'legacy-env-key');

    delete process.env.GEMINI_API_KEY;
    assert.equal(isGeminiConfigured(), false);
    assert.equal(resolveGeminiApiKey(), null);

    await assert.rejects(
      () => analyzeIncidentWithGemini(makeIncident({ id: 'FL-NOKEY-TEST' })),
      (err) =>
        err instanceof GeminiServiceError &&
        err.statusCode === 503 &&
        err.code === 'GEMINI_NOT_CONFIGURED'
    );
  } finally {
    if (prevPrimary !== undefined) {
      process.env.GEMINI_KEY_API = prevPrimary;
    } else {
      delete process.env.GEMINI_KEY_API;
    }
    if (prevFallback !== undefined) {
      process.env.GEMINI_API_KEY = prevFallback;
    } else {
      delete process.env.GEMINI_API_KEY;
    }
  }
});

test('refineDuplicateAssessmentWithGemini compares at most top 2 candidates and never auto-resolves status', async () => {
  const target = makeIncident({ id: 'FL-TOP-TARGET', reportedAt: minsBefore(5) });
  const existing = [
    makeIncident({ id: 'FL-TOP-1', reportedAt: minsBefore(10) }),
    makeIncident({ id: 'FL-TOP-2', reportedAt: minsBefore(18) }),
    makeIncident({ id: 'FL-TOP-3', reportedAt: minsBefore(35) }),
    makeIncident({ id: 'FL-TOP-4', reportedAt: minsBefore(50) }),
  ];

  const deterministic = detectDeterministicDuplicates(target, existing);
  assert.equal(deterministic.candidates.length, 4);

  let callCount = 0;
  const result = await refineDuplicateAssessmentWithGemini(target, existing, deterministic, {
    generateContent: async () => {
      callCount += 1;
      return {
        text: JSON.stringify({
          // Even if Gemini classifies as distinct_incidents, assessment.status stays 'possible_duplicate' for human review
          relationship: 'distinct_incidents',
          confidence: 'moderate',
          explanation: 'Separate access lanes described despite proximity.',
          matchingCues: ['Same Riverbend corridor'],
          differingCues: ['Different approach angle'],
          evidenceCompared: false,
        }),
      };
    },
  });

  assert.equal(callCount, 2);
  assert.equal(result.comparedCount, 2);
  assert.equal(result.geminiComparisonAvailable, true);
  assert.equal(result.assessment.aiComparisonStatus, 'completed');
  assert.equal(result.assessment.status, 'possible_duplicate');

  // Top 2 enriched by Gemini, remaining 2 preserved as deterministic_only
  assert.equal(result.assessment.candidates[0].source, 'deterministic_plus_gemini');
  assert.equal(result.assessment.candidates[0].relationship, 'distinct_incidents');
  assert.equal(result.assessment.candidates[1].source, 'deterministic_plus_gemini');
  assert.equal(result.assessment.candidates[2].source, 'deterministic_only');
  assert.equal(result.assessment.candidates[3].source, 'deterministic_only');
});
