import assert from 'node:assert/strict';
import http from 'node:http';
import test from 'node:test';
import { createApiApp, type ServerDependencies } from '../server.ts';
import { detectDeterministicDuplicates } from './duplicateDetectionService.ts';
import {
  analyzeIncidentWithGemini,
  classifySafeGeminiError,
  compareIncidentPairWithGemini,
  GEMINI_SERVICE_QUOTA_ERROR_MESSAGE,
  GeminiServiceError,
  refineDuplicateAssessmentWithGemini,
} from './geminiService.ts';
import {
  analyzeIncident,
  GEMINI_ANALYSIS_QUOTA_ERROR_MESSAGE,
  IncidentApiError,
} from '../src/services/incidentApi.ts';
import type { Incident } from '../src/types/incident.ts';

const EXPECTED_QUOTA_MESSAGE =
  'Gemini is temporarily unavailable because the AI service has reached its usage limit. Please try again later.';

function makeIncident(overrides: Partial<Incident> & { id: string }): Incident {
  return {
    id: overrides.id,
    title: overrides.title ?? 'Flooded underpass at North Riverbend',
    description:
      overrides.description ??
      'Standing water across two westbound lanes under the concrete rail overpass.',
    category: overrides.category ?? 'Road Flooding',
    severity: overrides.severity ?? 'high',
    reviewStatus: overrides.reviewStatus ?? 'unverified',
    isDemo: overrides.isDemo ?? false,
    locationName: overrides.locationName ?? 'North Riverbend Underpass',
    sector: overrides.sector ?? 'North Basin',
    latitude: overrides.latitude ?? 45.5234,
    longitude: overrides.longitude ?? -122.6762,
    reportedBy: overrides.reportedBy ?? 'Field Observer',
    reportedAt: overrides.reportedAt ?? '2026-12-12T00:00:00.000Z',
    updatedAt: overrides.updatedAt ?? '2026-12-12T00:00:00.000Z',
    evidenceImageUrl: overrides.evidenceImageUrl,
    evidenceCaption: overrides.evidenceCaption,
    aiAnalysis: overrides.aiAnalysis ?? null,
    analysisError: overrides.analysisError ?? null,
    duplicateAssessment: overrides.duplicateAssessment,
    auditLog: overrides.auditLog ?? [
      {
        id: 'aud-initial',
        timestamp: '2026-12-12T00:00:00.000Z',
        actor: 'Field Observer',
        action: 'Submitted field incident report',
      },
    ],
  };
}

const TEST_AUTH_PROJECT_ID = 'floodlens-ea119';
const TEST_REVIEWER_AUTH_HEADER = 'Bearer test-reviewer-token';

async function withServer(
  deps: Partial<ServerDependencies>,
  fn: (baseUrl: string) => Promise<void>
): Promise<void> {
  const app = createApiApp({
    expectedProjectId: TEST_AUTH_PROJECT_ID,
    verifyIdToken: async (token) => {
      if (token !== 'test-reviewer-token') {
        throw new Error('Invalid test token');
      }
      return {
        uid: 'test-reviewer-uid',
        aud: TEST_AUTH_PROJECT_ID,
        iss: `https://securetoken.google.com/${TEST_AUTH_PROJECT_ID}`,
        email: 'reviewer@floodlens.test',
        email_verified: true,
        role: 'reviewer',
        firebase: { sign_in_provider: 'password' },
      };
    },
    ...deps,
  });
  const server = http.createServer(app);
  await new Promise<void>((resolve) => {
    server.listen(0, '127.0.0.1', () => resolve());
  });
  const addr = server.address();
  assert.ok(addr && typeof addr === 'object');
  const baseUrl = `http://127.0.0.1:${addr.port}`;
  try {
    await fn(baseUrl);
  } finally {
    await new Promise<void>((resolve, reject) => {
      server.close((err) => (err ? reject(err) : resolve()));
    });
  }
}

test('analyzeIncidentWithGemini preserves successful response behavior unchanged', async () => {
  const incident = makeIncident({ id: 'FL-RPT-5101' });
  let callCount = 0;

  const analysis = await analyzeIncidentWithGemini(incident, {
    generateContent: async (params) => {
      callCount += 1;
      assert.equal(params.model, 'gemini-4-hydrogen');
      return {
        text: JSON.stringify({
          summary: 'Standing water spans westbound lanes with visible curb pooling.',
          observedHazards: ['Submerged travel lanes', 'Reduced traction'],
          estimatedWaterDepth: 'Ankle-to-shin deep (~15-25 cm)',
          suggestedSeverity: 'high',
          confidenceLevel: 'moderate',
          uncertaintyFactors: ['No depth marker visible'],
          recommendedVerificationSteps: ['Verify via municipal traffic camera'],
        }),
      };
    },
  });

  assert.equal(callCount, 1);
  assert.equal(analysis.summary, 'Standing water spans westbound lanes with visible curb pooling.');
  assert.deepEqual(analysis.observedHazards, ['Submerged travel lanes', 'Reduced traction']);
  assert.equal(analysis.estimatedWaterDepth, 'Ankle-to-shin deep (~15-25 cm)');
  assert.equal(analysis.suggestedSeverity, 'high');
  assert.equal(analysis.confidenceLevel, 'moderate');
  assert.equal(analysis.modelUsed, 'gemini-4-hydrogen');
  assert.ok(analysis.analyzedAt);
});

test('analyzeIncidentWithGemini classifies HTTP 429 and nested RESOURCE_EXHAUSTED into sanitized 429 without leaks or retries', async () => {
  assert.equal(GEMINI_SERVICE_QUOTA_ERROR_MESSAGE, EXPECTED_QUOTA_MESSAGE);
  const incident = makeIncident({ id: 'FL-RPT-5102' });

  const quotaErrorCases: Array<{ label: string; error: unknown }> = [
    {
      label: 'direct HTTP 429 status with raw API key',
      error: Object.assign(
        new Error('HTTP 429 header x-goog-api-key=AIzaDirectSecret111 body={"raw":"secret"}'),
        { status: 429 }
      ),
    },
    {
      label: 'nested error.status RESOURCE_EXHAUSTED object',
      error: {
        error: {
          code: 429,
          status: 'RESOURCE_EXHAUSTED',
          message: 'Quota exceeded for AIzaNestedSecret222 header Authorization: Bearer secret',
        },
      },
    },
    {
      label: 'deeply nested cause.error RESOURCE_EXHAUSTED',
      error: {
        message: 'Upstream request failed',
        cause: {
          error: {
            code: 429,
            status: 'RESOURCE_EXHAUSTED',
            message: 'Per-minute quota limit hit for AIzaDeepSecret333',
          },
        },
      },
    },
    {
      label: 'nested response.data.error RESOURCE_EXHAUSTED',
      error: {
        response: {
          status: 429,
          data: {
            error: {
              status: 'RESOURCE_EXHAUSTED',
              message: 'Raw upstream body token=AIzaRespSecret444',
            },
          },
        },
      },
    },
  ];

  for (const testCase of quotaErrorCases) {
    let calls = 0;
    const warnLogs: string[] = [];
    const originalWarn = console.warn;
    console.warn = (...args: unknown[]) => {
      warnLogs.push(args.map((a) => String(a)).join(' '));
    };

    try {
      await assert.rejects(
        () =>
          analyzeIncidentWithGemini(incident, {
            generateContent: async () => {
              calls += 1;
              throw testCase.error;
            },
          }),
        (err: unknown) => {
          assert.ok(err instanceof GeminiServiceError, `Expected GeminiServiceError for ${testCase.label}`);
          assert.equal(err.statusCode, 429);
          assert.equal(err.code, 'GEMINI_RATE_LIMITED');
          assert.equal(err.message, EXPECTED_QUOTA_MESSAGE);
          assert.equal(err.message.includes('AIza'), false);
          assert.equal(err.message.includes('x-goog-api-key'), false);
          assert.equal(err.message.includes('Authorization'), false);
          assert.equal(err.message.includes('{"raw"'), false);
          return true;
        }
      );

      assert.equal(calls, 1, `Must not auto-retry on ${testCase.label}`);
      assert.equal(warnLogs.length, 1);
      assert.ok(warnLogs[0].includes('GEMINI_QUOTA_EXCEEDED'));
      assert.equal(warnLogs[0].includes('AIza'), false);
    } finally {
      console.warn = originalWarn;
    }
  }
});

test('analyzeIncidentWithGemini distinguishes timeouts (504) from non-quota upstream errors (502) and never leaks raw SDK details', async () => {
  const incident = makeIncident({ id: 'FL-RPT-5103' });

  // 1. Bounded timeout -> 504 GEMINI_TIMEOUT
  await assert.rejects(
    () =>
      analyzeIncidentWithGemini(incident, {
        timeoutMs: 25,
        generateContent: () =>
          new Promise((resolve) => {
            setTimeout(() => resolve({ text: '{}' }), 250);
          }),
      }),
    (err: unknown) => {
      assert.ok(err instanceof GeminiServiceError);
      assert.equal(err.statusCode, 504);
      assert.equal(err.code, 'GEMINI_TIMEOUT');
      assert.ok(err.message.toLowerCase().includes('timed out'));
      return true;
    }
  );

  // 2. Non-quota upstream error with sensitive details -> sanitized 502 GEMINI_API_ERROR
  await assert.rejects(
    () =>
      analyzeIncidentWithGemini(incident, {
        generateContent: async () => {
          throw new Error(
            'SDK 500 Internal error: x-goog-api-key=AIzaSensitiveKey555 responseBody={"debug":"internal_host_10.0.1.9"}'
          );
        },
      }),
    (err: unknown) => {
      assert.ok(err instanceof GeminiServiceError);
      assert.equal(err.statusCode, 502);
      assert.equal(err.code, 'GEMINI_API_ERROR');
      assert.equal(err.message.includes('AIzaSensitiveKey555'), false);
      assert.equal(err.message.includes('x-goog-api-key'), false);
      assert.equal(err.message.includes('internal_host_10.0.1.9'), false);
      return true;
    }
  );

  // 3. Invalid JSON response -> sanitized 502 GEMINI_INVALID_JSON without raw payload leak
  await assert.rejects(
    () =>
      analyzeIncidentWithGemini(incident, {
        generateContent: async () => ({
          text: 'NOT_JSON_RAW_BODY_SECRET_TOKEN_999',
        }),
      }),
    (err: unknown) => {
      assert.ok(err instanceof GeminiServiceError);
      assert.equal(err.statusCode, 502);
      assert.equal(err.code, 'GEMINI_INVALID_JSON');
      assert.equal(err.message.includes('SECRET_TOKEN_999'), false);
      return true;
    }
  );
});

test('compareIncidentPairWithGemini and refineDuplicateAssessmentWithGemini classify HTTP 429, nested RESOURCE_EXHAUSTED, and non-quota errors safely without leaks or extra retries', async () => {
  const reportA = makeIncident({ id: 'FL-PAIR-A', reportedAt: '2026-12-12T00:10:00.000Z' });
  const reportB = makeIncident({ id: 'FL-PAIR-B', reportedAt: '2026-12-12T00:05:00.000Z' });
  const reportC = makeIncident({
    id: 'FL-PAIR-C',
    title: 'Westbound lanes submerged at North Riverbend',
    reportedAt: '2026-12-12T00:02:00.000Z',
  });

  // 1. Direct compareIncidentPairWithGemini HTTP 429 / nested RESOURCE_EXHAUSTED
  const warnLogs: string[] = [];
  const originalWarn = console.warn;
  console.warn = (...args: unknown[]) => {
    warnLogs.push(args.map((a) => String(a)).join(' '));
  };

  try {
    await assert.rejects(
      () =>
        compareIncidentPairWithGemini(reportA, reportB, {
          generateContent: async () => {
            throw {
              error: {
                code: 429,
                status: 'RESOURCE_EXHAUSTED',
                message: 'Quota exceeded x-goog-api-key=AIzaPairSecret666',
              },
            };
          },
        }),
      (err: unknown) => {
        assert.ok(err instanceof GeminiServiceError);
        assert.equal(err.statusCode, 429);
        assert.equal(err.code, 'GEMINI_RATE_LIMITED');
        assert.equal(err.message, EXPECTED_QUOTA_MESSAGE);
        assert.equal(err.message.includes('AIzaPairSecret666'), false);
        assert.equal(err.message.includes('x-goog-api-key'), false);
        return true;
      }
    );

    // 2. Non-quota upstream error in pairwise comparison -> sanitized 502 without leaking raw message
    await assert.rejects(
      () =>
        compareIncidentPairWithGemini(reportA, reportB, {
          generateContent: async () => {
            throw new Error('Upstream 503 failed with Authorization: Bearer SecretPairToken777');
          },
        }),
      (err: unknown) => {
        assert.ok(err instanceof GeminiServiceError);
        assert.equal(err.statusCode, 502);
        assert.equal(err.code, 'GEMINI_API_ERROR');
        assert.equal(err.message.includes('SecretPairToken777'), false);
        assert.equal(err.message.includes('Authorization'), false);
        return true;
      }
    );

    // 3. refineDuplicateAssessmentWithGemini stops after first 429 (no second call), preserves deterministic candidates, and records sanitized quota note
    const deterministic = detectDeterministicDuplicates(reportA, [reportB, reportC]);
    assert.equal(deterministic.candidates.length, 2);

    let pairwiseCalls = 0;
    const refined = await refineDuplicateAssessmentWithGemini(
      reportA,
      [reportB, reportC],
      deterministic,
      {
        generateContent: async () => {
          pairwiseCalls += 1;
          throw Object.assign(
            new Error('429 RESOURCE_EXHAUSTED raw_upstream_secret=AIzaRefineSecret888'),
            { status: 429 }
          );
        },
      }
    );

    assert.equal(pairwiseCalls, 1, 'Should stop immediately on quota exhaustion without calling Gemini again');
    assert.equal(refined.geminiComparisonAvailable, false);
    assert.equal(refined.comparedCount, 0);
    assert.equal(refined.assessment.status, 'possible_duplicate');
    assert.equal(refined.assessment.aiComparisonStatus, 'unavailable');
    assert.ok(refined.assessment.aiComparisonNote?.includes(EXPECTED_QUOTA_MESSAGE));
    assert.equal(refined.assessment.aiComparisonNote?.includes('AIzaRefineSecret888'), false);
    assert.deepEqual(refined.assessment.candidates, deterministic.candidates);

    assert.ok(warnLogs.every((line) => !line.includes('AIza')));
  } finally {
    console.warn = originalWarn;
  }
});

test('POST /api/incidents/:id/analyze returns sanitized HTTP 429 on quota exhaustion, 502 on upstream failure, and preserves existing incident data', async () => {
  const existingAnalysis = {
    summary: 'Existing saved analysis must remain untouched.',
    observedHazards: ['Existing hazard'],
    estimatedWaterDepth: 'Ankle-deep',
    suggestedSeverity: 'high' as const,
    confidenceLevel: 'moderate' as const,
    uncertaintyFactors: [],
    recommendedVerificationSteps: [],
    modelUsed: 'gemini-4-hydrogen',
    analyzedAt: '2026-12-11T22:00:00.000Z',
  };
  const storedIncident = makeIncident({
    id: 'FL-RPT-7001',
    aiAnalysis: existingAnalysis,
  });

  // Case A: HTTP 429 / nested RESOURCE_EXHAUSTED
  let updateCalls = 0;
  let geminiCalls = 0;
  const originalWarn = console.warn;
  console.warn = () => {};

  try {
    await withServer(
      {
        getIncidentById: async (id) => (id === storedIncident.id ? storedIncident : null),
        updateIncidentRecord: async (inc) => {
          updateCalls += 1;
          return { incident: inc, persistedTo: 'firestore' };
        },
        analyzeIncidentWithGemini: async (inc) =>
          analyzeIncidentWithGemini(inc, {
            generateContent: async () => {
              geminiCalls += 1;
              throw {
                error: {
                  code: 429,
                  status: 'RESOURCE_EXHAUSTED',
                  message: 'Quota exceeded apiKey=AIzaRouteSecret999',
                },
              };
            },
          }),
      },
      async (baseUrl) => {
        const res = await fetch(`${baseUrl}/api/incidents/FL-RPT-7001/analyze`, {
          method: 'POST',
          headers: { Authorization: TEST_REVIEWER_AUTH_HEADER },
        });
        assert.equal(res.status, 429);
        const rawText = await res.text();
        const body = JSON.parse(rawText) as { error: string; code: string };
        assert.equal(body.error, EXPECTED_QUOTA_MESSAGE);
        assert.equal(body.code, 'GEMINI_RATE_LIMITED');
        assert.equal(rawText.includes('AIzaRouteSecret999'), false);
        assert.equal(geminiCalls, 1);
        assert.equal(updateCalls, 0, 'Existing incident record must not be overwritten on error');
        assert.deepEqual(storedIncident.aiAnalysis, existingAnalysis);
      }
    );

    // Case B: Non-quota upstream error -> sanitized HTTP 502 without leaking raw details
    await withServer(
      {
        getIncidentById: async (id) => (id === storedIncident.id ? storedIncident : null),
        updateIncidentRecord: async (inc) => {
          updateCalls += 1;
          return { incident: inc, persistedTo: 'firestore' };
        },
        analyzeIncidentWithGemini: async (inc) =>
          analyzeIncidentWithGemini(inc, {
            generateContent: async () => {
              throw new Error('Upstream 500 Internal: headers={"x-goog-api-key":"AIzaLeak000"}');
            },
          }),
      },
      async (baseUrl) => {
        const res = await fetch(`${baseUrl}/api/incidents/FL-RPT-7001/analyze`, {
          method: 'POST',
          headers: { Authorization: TEST_REVIEWER_AUTH_HEADER },
        });
        assert.equal(res.status, 502);
        const rawText = await res.text();
        const body = JSON.parse(rawText) as { error: string; code: string };
        assert.equal(body.code, 'GEMINI_API_ERROR');
        assert.equal(rawText.includes('AIzaLeak000'), false);
        assert.equal(rawText.includes('x-goog-api-key'), false);
        assert.equal(updateCalls, 0);
      }
    );
  } finally {
    console.warn = originalWarn;
  }
});

test('POST /api/incidents sanitizes raw Gemini analysis errors stored in analysisError when runAiAnalysis is true', async () => {
  const originalWarn = console.warn;
  console.warn = () => {};

  try {
    await withServer(
      {
        listIncidents: async () => ({ incidents: [], source: 'firestore' }),
        saveNewIncident: async (inc) => ({ incident: inc, persistedTo: 'firestore' }),
        analyzeIncidentWithGemini: async () => {
          throw {
            error: {
              code: 429,
              status: 'RESOURCE_EXHAUSTED',
              message: 'Raw secret AIzaSubmitSecret123',
            },
          };
        },
      },
      async (baseUrl) => {
        const res = await fetch(`${baseUrl}/api/incidents`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: TEST_REVIEWER_AUTH_HEADER },
          body: JSON.stringify({
            title: 'Overflowing culvert on Cedar Street',
            description: 'Water spilling across sidewalk and bike lane.',
            category: 'Drainage Backup',
            severity: 'medium',
            locationName: 'Cedar St & 4th Ave',
            sector: 'East District',
            latitude: 45.512,
            longitude: -122.65,
            reportedBy: 'Resident',
            runAiAnalysis: true,
          }),
        });

        assert.equal(res.status, 201);
        const rawText = await res.text();
        const data = JSON.parse(rawText) as { incident: Incident };
        assert.equal(data.incident.aiAnalysis, null);
        assert.equal(data.incident.analysisError, EXPECTED_QUOTA_MESSAGE);
        assert.equal(rawText.includes('AIzaSubmitSecret123'), false);
      }
    );
  } finally {
    console.warn = originalWarn;
  }
});

test('frontend analyzeIncident maps HTTP 429 GEMINI_RATE_LIMITED to IncidentApiError with consistent quota message and zero automatic retries', async () => {
  assert.equal(GEMINI_ANALYSIS_QUOTA_ERROR_MESSAGE, EXPECTED_QUOTA_MESSAGE);

  let fetchCalls = 0;
  const originalFetch = globalThis.fetch;
  globalThis.fetch = (async () => {
    fetchCalls += 1;
    return new Response(
      JSON.stringify({
        error: EXPECTED_QUOTA_MESSAGE,
        code: 'GEMINI_RATE_LIMITED',
      }),
      { status: 429, headers: { 'Content-Type': 'application/json' } }
    );
  }) as typeof fetch;

  try {
    await assert.rejects(
      () => analyzeIncident('FL-RPT-7001'),
      (err: unknown) => {
        assert.ok(err instanceof IncidentApiError);
        assert.equal(err.status, 429);
        assert.equal(err.code, 'GEMINI_RATE_LIMITED');
        assert.equal(err.message, EXPECTED_QUOTA_MESSAGE);
        return true;
      }
    );
    assert.equal(fetchCalls, 1, 'Frontend analyzeIncident must not auto-retry on HTTP 429');
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('classifySafeGeminiError preserves existing GeminiServiceError instances without altering code or status', () => {
  const existing = new GeminiServiceError('Gemini API key missing.', 503, 'GEMINI_NOT_CONFIGURED');
  const classified = classifySafeGeminiError(existing, 'analysis');
  assert.equal(classified, existing);
  assert.equal(classified.statusCode, 503);
  assert.equal(classified.code, 'GEMINI_NOT_CONFIGURED');
});
