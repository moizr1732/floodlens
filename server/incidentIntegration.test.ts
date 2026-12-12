import assert from 'node:assert/strict';
import http from 'node:http';
import test from 'node:test';
import type { NextFunction, Request, Response } from 'express';
import {
  apiErrorHandler,
  asyncHandler,
  createApiApp,
  type ServerDependencies,
} from '../server.ts';
import { GeminiServiceError, refineDuplicateAssessmentWithGemini } from './geminiService.ts';
import { MAX_FIRESTORE_SERIALIZED_BYTES, MAX_SERVER_IMAGE_BYTES } from './imageValidation.ts';
import {
  FirestoreDocumentSizeError,
  getSerializedDocBytes,
  prepareFirestoreDoc,
  saveNewIncident,
  updateIncidentRecord,
} from './incidentRepository.ts';
import {
  DEFAULT_RATE_LIMIT_CONFIGS,
  InMemoryRateLimiter,
  resolveTrustProxySetting,
  validateJsonObjectBody,
} from './rateLimiter.ts';
import type { Incident } from '../src/types/incident.ts';

function makeFakeJpegDataUrl(decodedBytes = 2048): string {
  const buf = Buffer.alloc(Math.max(12, decodedBytes), 0x2a);
  buf[0] = 0xff;
  buf[1] = 0xd8;
  buf[2] = 0xff;
  buf[3] = 0xe0;
  return `data:image/jpeg;base64,${buf.toString('base64')}`;
}

function deepClone<T>(val: T): T {
  return JSON.parse(JSON.stringify(val)) as T;
}

function makeSeedIncidents(nowMs: number): Incident[] {
  const minsAgo = (mins: number) => new Date(nowMs - mins * 60_000).toISOString();
  return [
    {
      id: 'FL-ACTIVE-101',
      title: 'Submerged lower lanes at Riverbend Underpass',
      description:
        'Standing murky water covering both westbound lanes beneath the concrete rail overpass near orange traffic cones.',
      category: 'Road Flooding',
      severity: 'critical',
      reviewStatus: 'in_review',
      isDemo: false,
      locationName: 'Riverbend Rail Underpass Zone A4',
      sector: 'North Basin',
      latitude: 45.5234,
      longitude: -122.6762,
      reportedBy: 'Field Unit 1',
      reportedAt: minsAgo(25),
      updatedAt: minsAgo(25),
      evidenceImageUrl: makeFakeJpegDataUrl(2048),
      evidenceCaption: 'Westbound underpass lanes',
      aiAnalysis: null,
      auditLog: [
        {
          id: 'aud-seed-1',
          timestamp: minsAgo(25),
          actor: 'Field Unit 1',
          action: 'Submitted field incident report',
        },
      ],
    },
    {
      id: 'FL-DISMISSED-102',
      title: 'Dismissed Riverbend Underpass false report',
      description: 'Standing murky water covering westbound lanes at Riverbend Rail Underpass.',
      category: 'Road Flooding',
      severity: 'low',
      reviewStatus: 'dismissed',
      isDemo: false,
      locationName: 'Riverbend Rail Underpass Zone A4',
      sector: 'North Basin',
      latitude: 45.5234,
      longitude: -122.6762,
      reportedBy: 'Anonymous',
      reportedAt: minsAgo(15),
      updatedAt: minsAgo(10),
      aiAnalysis: null,
      auditLog: [
        {
          id: 'aud-seed-2',
          timestamp: minsAgo(15),
          actor: 'Anonymous',
          action: 'Submitted field incident report',
        },
      ],
    },
    {
      id: 'FL-CONFIRMED-DUP-103',
      title: 'Already confirmed duplicate Riverbend Underpass report',
      description: 'Westbound lanes submerged under Riverbend rail overpass near orange cones.',
      category: 'Road Flooding',
      severity: 'high',
      reviewStatus: 'in_review',
      isDemo: false,
      locationName: 'Riverbend Rail Underpass',
      sector: 'North Basin',
      latitude: 45.5235,
      longitude: -122.6761,
      reportedBy: 'Citizen B',
      reportedAt: minsAgo(18),
      updatedAt: minsAgo(12),
      aiAnalysis: null,
      duplicateAssessment: {
        status: 'confirmed_duplicate',
        primaryIncidentId: 'FL-ACTIVE-101',
        reviewedBy: 'Lead Reviewer',
        reviewedAt: minsAgo(12),
        reviewNote: 'Same scene as FL-ACTIVE-101',
        candidates: [],
        lastCheckedAt: minsAgo(18),
      },
      auditLog: [
        {
          id: 'aud-seed-3',
          timestamp: minsAgo(18),
          actor: 'Citizen B',
          action: 'Submitted field incident report',
        },
      ],
    },
    {
      id: 'FL-HUMAN-NOTDUP-104',
      title: 'Wave overtopping along South Breakwater seawall',
      description: 'High-tide coastal surge splashing over concrete seawall along Harborfront.',
      category: 'Coastal Surge',
      severity: 'high',
      reviewStatus: 'unverified',
      isDemo: false,
      locationName: 'South Breakwater Esplanade',
      sector: 'Harborfront',
      latitude: 45.5091,
      longitude: -122.6594,
      reportedBy: 'Harbor Patrol',
      reportedAt: minsAgo(40),
      updatedAt: minsAgo(30),
      aiAnalysis: null,
      duplicateAssessment: {
        status: 'not_duplicate',
        reviewedBy: 'Lead Reviewer',
        reviewedAt: minsAgo(30),
        reviewNote: 'Confirmed independent coastal impact',
        candidates: [],
        lastCheckedAt: minsAgo(40),
      },
      auditLog: [
        {
          id: 'aud-seed-4',
          timestamp: minsAgo(40),
          actor: 'Harbor Patrol',
          action: 'Submitted field incident report',
        },
      ],
    },
  ];
}

async function withTestServer(
  seed: Incident[],
  overrides: Partial<ServerDependencies>,
  run: (baseUrl: string, store: Incident[]) => Promise<void>
) {
  const store = deepClone(seed);
  const testProjectId = 'floodlens-ea119';
  const app = createApiApp({
    expectedProjectId: testProjectId,
    verifyIdToken: async (token) => {
      if (token !== 'test-reviewer-token') {
        throw new Error('Invalid test token');
      }
      return {
        uid: 'test-reviewer-uid',
        aud: testProjectId,
        iss: `https://securetoken.google.com/${testProjectId}`,
        email: 'reviewer@floodlens.test',
        email_verified: true,
        name: 'Integration Test Reviewer',
        role: 'reviewer',
        firebase: { sign_in_provider: 'password' },
      };
    },
    listIncidents: async () => ({
      incidents: deepClone(store),
      source: 'json_fallback',
    }),
    getIncidentById: async (id) => {
      const found = store.find((inc) => inc.id === id);
      return found ? deepClone(found) : null;
    },
    saveNewIncident: async (incident) => {
      const cloned = deepClone(incident);
      store.unshift(cloned);
      return { incident: deepClone(cloned), persistedTo: 'json_fallback' };
    },
    updateIncidentRecord: async (incident) => {
      const cloned = deepClone(incident);
      const idx = store.findIndex((i) => i.id === cloned.id);
      if (idx >= 0) store[idx] = cloned;
      else store.unshift(cloned);
      return { incident: deepClone(cloned), persistedTo: 'json_fallback' };
    },
    isGeminiConfigured: () => true,
    testFirestoreReadConnection: async () => ({
      connected: false,
      projectId: 'test-project',
      docCountSample: 0,
      error: 'Mocked in integration test',
    }),
    ...overrides,
  });

  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  if (!address || typeof address === 'string') {
    throw new Error('Failed to bind ephemeral integration test server');
  }
  const baseUrl = `http://127.0.0.1:${address.port}`;

  const originalFetch = globalThis.fetch;
  globalThis.fetch = ((input: Parameters<typeof fetch>[0], init?: Parameters<typeof fetch>[1]) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    if (url.startsWith(baseUrl)) {
      const headers = new Headers(init?.headers);
      if (!headers.has('authorization')) {
        headers.set('Authorization', 'Bearer test-reviewer-token');
      }
      return originalFetch(input, { ...init, headers });
    }
    return originalFetch(input, init);
  }) as typeof fetch;

  try {
    await run(baseUrl, store);
  } finally {
    globalThis.fetch = originalFetch;
    await new Promise<void>((resolve, reject) =>
      server.close((err) => (err ? reject(err) : resolve()))
    );
  }
}

test('POST /api/incidents with no duplicate candidates persists status none without Gemini calls', async () => {
  const nowMs = Date.now();
  const seed = makeSeedIncidents(nowMs);
  let geminiRefineCalls = 0;

  await withTestServer(
    seed,
    {
      refineDuplicateAssessmentWithGemini: async (...args) => {
        geminiRefineCalls += 1;
        return refineDuplicateAssessmentWithGemini(...args);
      },
    },
    async (baseUrl, store) => {
      const res = await fetch(`${baseUrl}/api/incidents`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          title: 'Fallen utility pole blocking Cedar Mill substation gate',
          description: 'Downed power conduit beside transformer fence on Cedar Mill Hill.',
          category: 'Infrastructure Risk',
          severity: 'high',
          locationName: 'Cedar Mill Substation',
          sector: 'East Residential',
          latitude: 45.539,
          longitude: -122.643,
          reportedBy: 'Grid Ops',
          runAiAnalysis: false,
        }),
      });

      assert.equal(res.status, 201);
      const data = (await res.json()) as { incident: Incident };
      assert.equal(geminiRefineCalls, 0);
      assert.equal(data.incident.duplicateAssessment?.status, 'none');
      assert.deepEqual(data.incident.duplicateAssessment?.candidates, []);
      assert.equal(data.incident.duplicateAssessment?.aiComparisonStatus, 'not_needed');
      assert.equal(store.length, seed.length + 1);
    }
  );
});

test('POST /api/incidents flags eligible possible duplicates, excludes dismissed/confirmed_duplicate, keeps candidates image-free, and returns via GET without extra Gemini calls', async () => {
  const nowMs = Date.now();
  const seed = makeSeedIncidents(nowMs);
  const initialSnapshot = deepClone(seed);
  let geminiCalls = 0;
  let passedEligibleIds: string[] = [];

  await withTestServer(
    seed,
    {
      refineDuplicateAssessmentWithGemini: async (target, existing, det) => {
        passedEligibleIds = existing.map((e) => e.id);
        return refineDuplicateAssessmentWithGemini(target, existing, det, {
          generateContent: async (params) => {
            geminiCalls += 1;
            const inlineCount = params.contents.parts.filter((p) => 'inlineData' in p).length;
            assert.equal(inlineCount, 2);
            return {
              text: JSON.stringify({
                relationship: 'likely_same_incident',
                confidence: 'high',
                explanation:
                  'Both reports and photos depict submerged westbound lanes at Riverbend rail underpass.',
                matchingCues: ['Riverbend rail underpass westbound lanes', 'Visual scene match'],
                differingCues: [],
                evidenceCompared: true,
              }),
            };
          },
        });
      },
    },
    async (baseUrl, store) => {
      const postRes = await fetch(`${baseUrl}/api/incidents`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          title: 'Westbound lanes submerged at Riverbend Rail Underpass',
          description:
            'Murky standing water covering westbound lanes under the concrete rail overpass near orange cones.',
          category: 'Road Flooding',
          severity: 'critical',
          locationName: 'Riverbend Rail Underpass',
          sector: 'North Basin',
          latitude: 45.5236,
          longitude: -122.676,
          reportedBy: 'Citizen Reporter',
          evidenceImageDataUrl: makeFakeJpegDataUrl(2048),
          runAiAnalysis: false,
        }),
      });

      assert.equal(postRes.status, 201);
      const postData = (await postRes.json()) as { incident: Incident };
      const created = postData.incident;

      assert.equal(geminiCalls, 1);
      // Dismissed and confirmed_duplicate records must be excluded from active detection
      assert.equal(passedEligibleIds.includes('FL-ACTIVE-101'), true);
      assert.equal(passedEligibleIds.includes('FL-DISMISSED-102'), false);
      assert.equal(passedEligibleIds.includes('FL-CONFIRMED-DUP-103'), false);

      assert.equal(created.duplicateAssessment?.status, 'possible_duplicate');
      assert.equal(created.duplicateAssessment?.aiComparisonStatus, 'completed');
      assert.equal(created.duplicateAssessment?.candidates.length, 1);

      const cand = created.duplicateAssessment!.candidates[0];
      assert.equal(cand.candidateIncidentId, 'FL-ACTIVE-101');
      assert.equal(cand.source, 'deterministic_plus_gemini');
      assert.equal(cand.evidenceCompared, true);
      assert.equal('evidenceImageUrl' in cand, false);
      assert.equal(JSON.stringify(cand).includes('data:image/'), false);

      // GET /api/incidents and GET /api/incidents/:id return persisted assessment without extra Gemini calls
      const getAllRes = await fetch(`${baseUrl}/api/incidents`);
      assert.equal(getAllRes.status, 200);
      const getAllData = (await getAllRes.json()) as { incidents: Incident[] };
      const fetchedFromList = getAllData.incidents.find((i) => i.id === created.id);
      assert.deepEqual(fetchedFromList?.duplicateAssessment, created.duplicateAssessment);

      const getOneRes = await fetch(`${baseUrl}/api/incidents/${created.id}`);
      assert.equal(getOneRes.status, 200);
      const getOneData = (await getOneRes.json()) as { incident: Incident };
      assert.deepEqual(getOneData.incident.duplicateAssessment, created.duplicateAssessment);

      assert.equal(geminiCalls, 1);

      // Existing records (evidence, coordinates, descriptions, auditLog, human duplicate decisions) remain completely unchanged
      for (const original of initialSnapshot) {
        const currentInStore = store.find((i) => i.id === original.id);
        assert.deepEqual(currentInStore, original);
      }
      assert.equal(store.length, seed.length + 1);
    }
  );
});

test('POST /api/incidents without coordinates treats location as unknown (null) for duplicate scoring', async () => {
  const nowMs = Date.now();
  const seed = makeSeedIncidents(nowMs);

  await withTestServer(
    seed,
    {
      refineDuplicateAssessmentWithGemini: async (target, existing, det) =>
        refineDuplicateAssessmentWithGemini(target, existing, det, {
          generateContent: async () => ({
            text: JSON.stringify({
              relationship: 'likely_same_incident',
              confidence: 'moderate',
              explanation: 'Text matches Riverbend rail underpass; coordinates unavailable.',
              matchingCues: ['Riverbend rail underpass'],
              differingCues: ['Coordinates missing on incoming report'],
              evidenceCompared: false,
            }),
          }),
        }),
    },
    async (baseUrl) => {
      const res = await fetch(`${baseUrl}/api/incidents`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          title: 'Riverbend Underpass westbound lanes submerged near rail overpass',
          description:
            'Standing murky water covering westbound lanes at Riverbend Rail Underpass near orange traffic cones.',
          category: 'Road Flooding',
          severity: 'high',
          locationName: 'Riverbend Rail Underpass',
          sector: 'North Basin',
          reportedBy: 'Phone Caller',
          runAiAnalysis: false,
        }),
      });

      assert.equal(res.status, 201);
      const data = (await res.json()) as { incident: Incident };
      assert.equal(data.incident.duplicateAssessment?.status, 'possible_duplicate');
      assert.equal(data.incident.duplicateAssessment?.candidates[0].distanceMeters, null);
    }
  );
});

test('POST /api/incidents succeeds with deterministic fallback when Gemini is unavailable or times out', async () => {
  const nowMs = Date.now();
  const seed = makeSeedIncidents(nowMs);

  await withTestServer(
    seed,
    {
      refineDuplicateAssessmentWithGemini: async (target, existing, det) =>
        refineDuplicateAssessmentWithGemini(target, existing, det, {
          timeoutMs: 20,
          generateContent: async () =>
            new Promise(() => {
              // Simulate hanging Gemini request hitting timeout
            }),
        }),
    },
    async (baseUrl) => {
      const res = await fetch(`${baseUrl}/api/incidents`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          title: 'Submerged lower lanes at Riverbend Underpass',
          description:
            'Murky standing water covering westbound lanes under concrete rail overpass near orange cones.',
          category: 'Road Flooding',
          severity: 'critical',
          locationName: 'Riverbend Rail Underpass',
          sector: 'North Basin',
          latitude: 45.5235,
          longitude: -122.6761,
          reportedBy: 'Field Unit 2',
          runAiAnalysis: false,
        }),
      });

      assert.equal(res.status, 201);
      const data = (await res.json()) as { incident: Incident };
      const assessment = data.incident.duplicateAssessment;
      assert.equal(assessment?.status, 'possible_duplicate');
      assert.equal(assessment?.aiComparisonStatus, 'unavailable');
      assert.ok(assessment?.aiComparisonNote?.toLowerCase().includes('timed out'));
      assert.equal(assessment?.candidates.length, 1);
      assert.equal(assessment?.candidates[0].source, 'deterministic_only');
      assert.equal(assessment?.candidates[0].evidenceCompared, false);
    }
  );
});

test('POST /api/incidents still saves report safely when deterministic detection throws', async () => {
  const nowMs = Date.now();
  const seed = makeSeedIncidents(nowMs);

  await withTestServer(
    seed,
    {
      detectDeterministicDuplicates: () => {
        throw new Error('Simulated deterministic engine error');
      },
    },
    async (baseUrl, store) => {
      const res = await fetch(`${baseUrl}/api/incidents`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          title: 'Bridge culvert rising fast',
          description: 'Water rising toward bridge deck railings.',
          category: 'River Overflow',
          severity: 'high',
          locationName: 'North Bridge',
          sector: 'North Basin',
          latitude: 45.528,
          longitude: -122.671,
          reportedBy: 'Sensor Alert',
          runAiAnalysis: false,
        }),
      });

      assert.equal(res.status, 201);
      const data = (await res.json()) as { incident: Incident };
      assert.equal(data.incident.duplicateAssessment?.status, 'none');
      assert.deepEqual(data.incident.duplicateAssessment?.candidates, []);
      assert.equal(data.incident.duplicateAssessment?.aiComparisonStatus, 'unavailable');
      assert.ok(
        data.incident.duplicateAssessment?.aiComparisonNote?.includes(
          'Simulated deterministic engine error'
        )
      );
      assert.equal(store.length, seed.length + 1);
    }
  );
});

test('human-reviewed duplicate decisions are preserved across status reviews and new submissions', async () => {
  const nowMs = Date.now();
  const seed = makeSeedIncidents(nowMs);

  await withTestServer(
    seed,
    {
      refineDuplicateAssessmentWithGemini: async (target, existing, det) =>
        refineDuplicateAssessmentWithGemini(target, existing, det, {
          generateContent: async () => ({
            text: JSON.stringify({
              relationship: 'likely_same_incident',
              confidence: 'high',
              explanation: 'Matches Harborfront seawall event.',
              matchingCues: ['South Breakwater seawall'],
              differingCues: [],
              evidenceCompared: false,
            }),
          }),
        }),
    },
    async (baseUrl, store) => {
      // 1. Update verification review status on FL-HUMAN-NOTDUP-104
      const reviewRes = await fetch(`${baseUrl}/api/incidents/FL-HUMAN-NOTDUP-104/review`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          reviewStatus: 'verified',
          reviewerName: 'Ops Commander',
          reviewerNotes: 'Verified seawall wave overtopping',
        }),
      });
      assert.equal(reviewRes.status, 200);
      const reviewed = ((await reviewRes.json()) as { incident: Incident }).incident;
      assert.equal(reviewed.reviewStatus, 'verified');
      assert.equal(reviewed.duplicateAssessment?.status, 'not_duplicate');
      assert.equal(reviewed.duplicateAssessment?.reviewedBy, 'Lead Reviewer');

      // 2. Submit another incident matching FL-HUMAN-NOTDUP-104
      const postRes = await fetch(`${baseUrl}/api/incidents`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          title: 'Wave overtopping along South Breakwater seawall esplanade',
          description: 'High-tide coastal surge splashing over concrete seawall along Harborfront.',
          category: 'Coastal Surge',
          severity: 'high',
          locationName: 'South Breakwater Esplanade',
          sector: 'Harborfront',
          latitude: 45.5092,
          longitude: -122.6593,
          reportedBy: 'Harbor Observer',
          runAiAnalysis: false,
        }),
      });
      assert.equal(postRes.status, 201);
      const created = ((await postRes.json()) as { incident: Incident }).incident;
      assert.equal(created.duplicateAssessment?.status, 'possible_duplicate');

      // Confirm human decisions on existing incidents remain completely untouched
      const confirmedDup = store.find((i) => i.id === 'FL-CONFIRMED-DUP-103');
      const notDup = store.find((i) => i.id === 'FL-HUMAN-NOTDUP-104');
      assert.equal(confirmedDup?.duplicateAssessment?.status, 'confirmed_duplicate');
      assert.equal(confirmedDup?.duplicateAssessment?.primaryIncidentId, 'FL-ACTIVE-101');
      assert.equal(notDup?.duplicateAssessment?.status, 'not_duplicate');
      assert.equal(notDup?.reviewStatus, 'verified');
    }
  );
});

test('POST /api/incidents rejects incident passing initial validation when enrichment pushes final document over MAX_FIRESTORE_SERIALIZED_BYTES', async () => {
  const nowMs = Date.now();
  const seed = makeSeedIncidents(nowMs);
  let saveCalled = false;
  const nearLimitJpeg = makeFakeJpegDataUrl(440 * 1024); // ~601 KB base64; passes 450 KB image & 920 KB initial checks

  await withTestServer(
    seed,
    {
      analyzeIncidentWithGemini: async () => ({
        summary: 'A'.repeat(180_000),
        observedHazards: ['Submerged westbound lanes'],
        estimatedWaterDepth: 'Knee-deep (~40 cm)',
        suggestedSeverity: 'critical',
        confidenceLevel: 'high',
        uncertaintyFactors: ['Night glare on water surface'],
        recommendedVerificationSteps: ['Confirm pump telemetry'],
        modelUsed: 'gemini-mock',
        analyzedAt: new Date(nowMs).toISOString(),
      }),
      refineDuplicateAssessmentWithGemini: async (target, existing, det) =>
        refineDuplicateAssessmentWithGemini(target, existing, det, {
          generateContent: async () => ({
            text: JSON.stringify({
              relationship: 'likely_same_incident',
              confidence: 'high',
              explanation: 'B'.repeat(180_000),
              matchingCues: ['Riverbend rail underpass'],
              differingCues: [],
              evidenceCompared: true,
            }),
          }),
        }),
      saveNewIncident: async (incident) => {
        saveCalled = true;
        return { incident, persistedTo: 'json_fallback' };
      },
    },
    async (baseUrl, store) => {
      const res = await fetch(`${baseUrl}/api/incidents`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          title: 'Westbound lanes submerged at Riverbend Rail Underpass',
          description:
            'Standing murky water covering westbound lanes under the concrete rail overpass near orange cones.',
          category: 'Road Flooding',
          severity: 'critical',
          locationName: 'Riverbend Rail Underpass',
          sector: 'North Basin',
          latitude: 45.5236,
          longitude: -122.676,
          reportedBy: 'Citizen Reporter',
          evidenceImageDataUrl: nearLimitJpeg,
          runAiAnalysis: true,
        }),
      });

      assert.equal(res.status, 400);
      const body = (await res.json()) as { error: string };
      assert.ok(body.error.includes('920 KB'));
      assert.ok(body.error.toLowerCase().includes('enriched'));
      assert.equal(saveCalled, false);
      assert.equal(store.length, seed.length);
    }
  );
});

test('prepareFirestoreDoc and saveNewIncident reject oversized final documents without silently stripping evidenceImageUrl', async () => {
  const nowMs = Date.now();
  const seed = makeSeedIncidents(nowMs);
  const largeJpeg = makeFakeJpegDataUrl(440 * 1024);

  const oversizedIncident: Incident = {
    ...seed[0],
    id: 'FL-OVERSIZED-999',
    evidenceImageUrl: largeJpeg,
    aiAnalysis: {
      summary: 'X'.repeat(350_000),
      observedHazards: ['Deep standing water'],
      estimatedWaterDepth: 'Waist-deep',
      suggestedSeverity: 'critical',
      confidenceLevel: 'high',
      uncertaintyFactors: [],
      recommendedVerificationSteps: [],
      modelUsed: 'gemini-mock',
      analyzedAt: new Date(nowMs).toISOString(),
    },
  };

  assert.ok(getSerializedDocBytes(oversizedIncident) > MAX_FIRESTORE_SERIALIZED_BYTES);

  // Must throw instead of returning a copy with evidenceImageUrl omitted
  assert.throws(
    () => prepareFirestoreDoc(oversizedIncident),
    (err) => err instanceof FirestoreDocumentSizeError && err.statusCode === 400
  );

  // saveNewIncident must also reject before touching local JSON fallback or Firestore
  await assert.rejects(
    () => saveNewIncident(oversizedIncident),
    (err) => err instanceof FirestoreDocumentSizeError && err.statusCode === 400
  );

  // Verify existing 450 KB image upload limit still rejects oversized uploads with HTTP 400
  let saveCalled = false;
  await withTestServer(
    seed,
    {
      saveNewIncident: async (incident) => {
        saveCalled = true;
        return { incident, persistedTo: 'json_fallback' };
      },
    },
    async (baseUrl) => {
      const res = await fetch(`${baseUrl}/api/incidents`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          title: 'Oversized photo upload check',
          description: 'Testing Phase 3A 450 KB decoded upload ceiling.',
          category: 'Road Flooding',
          severity: 'medium',
          locationName: 'Riverbend Rail Underpass',
          sector: 'North Basin',
          latitude: 45.5234,
          longitude: -122.6762,
          reportedBy: 'Field Unit 3',
          evidenceImageDataUrl: makeFakeJpegDataUrl(MAX_SERVER_IMAGE_BYTES + 1024),
          runAiAnalysis: false,
        }),
      });

      assert.equal(res.status, 400);
      assert.equal(saveCalled, false);
    }
  );
});

test('POST /api/incidents persists normal enriched incident with evidenceImageUrl, aiAnalysis, and duplicateAssessment intact', async () => {
  const nowMs = Date.now();
  const seed = makeSeedIncidents(nowMs);
  const validJpeg = makeFakeJpegDataUrl(4096);

  await withTestServer(
    seed,
    {
      analyzeIncidentWithGemini: async () => ({
        summary: 'Standing water observed across westbound underpass lanes.',
        observedHazards: ['Roadway submergence', 'Reduced traction'],
        estimatedWaterDepth: 'Knee-deep (~35 cm)',
        suggestedSeverity: 'critical',
        confidenceLevel: 'high',
        uncertaintyFactors: ['Glare on water surface'],
        recommendedVerificationSteps: ['Deploy barricade'],
        modelUsed: 'gemini-mock',
        analyzedAt: new Date(nowMs).toISOString(),
      }),
      refineDuplicateAssessmentWithGemini: async (target, existing, det) =>
        refineDuplicateAssessmentWithGemini(target, existing, det, {
          generateContent: async () => ({
            text: JSON.stringify({
              relationship: 'likely_same_incident',
              confidence: 'high',
              explanation: 'Matches Riverbend underpass westbound flooding with dual visual cues.',
              matchingCues: ['Riverbend Rail Underpass', 'Westbound submerged lanes'],
              differingCues: [],
              evidenceCompared: true,
            }),
          }),
        }),
    },
    async (baseUrl, store) => {
      const res = await fetch(`${baseUrl}/api/incidents`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          title: 'Westbound lanes submerged at Riverbend Rail Underpass',
          description:
            'Standing murky water covering westbound lanes beneath the concrete rail overpass near orange cones.',
          category: 'Road Flooding',
          severity: 'critical',
          locationName: 'Riverbend Rail Underpass',
          sector: 'North Basin',
          latitude: 45.5236,
          longitude: -122.676,
          reportedBy: 'Field Observer 9',
          evidenceImageDataUrl: validJpeg,
          runAiAnalysis: true,
        }),
      });

      assert.equal(res.status, 201);
      const body = (await res.json()) as { incident: Incident };
      const created = body.incident;

      assert.ok(getSerializedDocBytes(created) <= MAX_FIRESTORE_SERIALIZED_BYTES);
      assert.equal(created.evidenceImageUrl, validJpeg);
      assert.equal(created.aiAnalysis?.summary, 'Standing water observed across westbound underpass lanes.');
      assert.equal(created.duplicateAssessment?.status, 'possible_duplicate');
      assert.equal(created.duplicateAssessment?.aiComparisonStatus, 'completed');
      assert.equal(created.duplicateAssessment?.candidates[0].evidenceCompared, true);

      const prepared = prepareFirestoreDoc(created);
      assert.equal(prepared.evidenceImageUrl, validJpeg);
      assert.equal(store.length, seed.length + 1);
      assert.equal(store[0].evidenceImageUrl, validJpeg);
    }
  );
});

function makePendingPossibleDuplicate(nowMs: number, overrides: Partial<Incident> = {}): Incident {
  const minsAgo = (mins: number) => new Date(nowMs - mins * 60_000).toISOString();
  return {
    id: 'FL-PENDING-201',
    title: 'Westbound lanes flooded at Riverbend Rail Underpass',
    description:
      'Standing water across westbound lanes near orange cones beneath Riverbend overpass.',
    category: 'Road Flooding',
    severity: 'high',
    reviewStatus: 'in_review',
    isDemo: false,
    locationName: 'Riverbend Rail Underpass',
    sector: 'North Basin',
    latitude: 45.5236,
    longitude: -122.676,
    reportedBy: 'Citizen Observer',
    reportedAt: minsAgo(10),
    updatedAt: minsAgo(10),
    evidenceImageUrl: makeFakeJpegDataUrl(2048),
    evidenceCaption: 'Underpass flooding photo',
    aiAnalysis: null,
    reviewerNotes: 'Initial triage note to preserve',
    duplicateAssessment: {
      status: 'possible_duplicate',
      lastCheckedAt: minsAgo(10),
      aiComparisonStatus: 'completed',
      aiComparisonNote: 'Compared top 1 candidate with dual imagery.',
      candidates: [
        {
          candidateIncidentId: 'FL-ACTIVE-101',
          candidateTitle: 'Submerged lower lanes at Riverbend Underpass',
          candidateCategory: 'Road Flooding',
          candidateSeverity: 'critical',
          candidateReviewStatus: 'in_review',
          candidateReportedAt: minsAgo(25),
          candidateLocationName: 'Riverbend Rail Underpass Zone A4',
          relationship: 'likely_same_incident',
          confidence: 'high',
          matchScore: 92,
          distanceMeters: 28,
          timeDeltaMinutes: 15,
          source: 'deterministic_plus_gemini',
          explanation: 'Both reports describe submerged westbound lanes at Riverbend underpass.',
          matchingCues: ['Riverbend Rail Underpass', 'Westbound submerged lanes'],
          differingCues: [],
          evidenceCompared: true,
        },
      ],
    },
    auditLog: [
      {
        id: 'aud-pending-1',
        timestamp: minsAgo(10),
        actor: 'Citizen Observer',
        action: 'Submitted field incident report',
      },
      {
        id: 'aud-pending-2',
        timestamp: minsAgo(8),
        actor: 'Triage Duty',
        action: 'Verification status changed to in_review',
      },
    ],
    ...overrides,
  };
}

test('POST /api/incidents/:id/duplicate-review confirms duplicate, appends audit trail, preserves primary and metadata, and blocks overwrites', async () => {
  const nowMs = Date.now();
  const pending = makePendingPossibleDuplicate(nowMs);
  const seed = [...makeSeedIncidents(nowMs), pending];
  const primarySnapshot = deepClone(seed.find((i) => i.id === 'FL-ACTIVE-101'));
  let geminiAnalyzeCalls = 0;
  let geminiPairwiseCalls = 0;

  await withTestServer(
    seed,
    {
      analyzeIncidentWithGemini: async () => {
        geminiAnalyzeCalls += 1;
        throw new Error('Gemini must not be invoked during duplicate review');
      },
      refineDuplicateAssessmentWithGemini: async () => {
        geminiPairwiseCalls += 1;
        throw new Error('Gemini must not be invoked during duplicate review');
      },
    },
    async (baseUrl, store) => {
      const res = await fetch(`${baseUrl}/api/incidents/FL-PENDING-201/duplicate-review`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          decision: 'confirmed_duplicate',
          primaryIncidentId: 'FL-ACTIVE-101',
          reviewerName: 'Lead Ops Reviewer',
          reviewNote: 'Confirmed same underpass flooding event from matching photos.',
        }),
      });

      assert.equal(res.status, 200);
      const data = (await res.json()) as { incident: Incident };
      const updated = data.incident;

      assert.equal(geminiAnalyzeCalls, 0);
      assert.equal(geminiPairwiseCalls, 0);

      // Decision persisted cleanly
      assert.equal(updated.duplicateAssessment?.status, 'confirmed_duplicate');
      assert.equal(updated.duplicateAssessment?.primaryIncidentId, 'FL-ACTIVE-101');
      assert.equal(updated.duplicateAssessment?.reviewedBy, 'Lead Ops Reviewer');
      assert.ok(updated.duplicateAssessment?.reviewedAt);
      assert.equal(
        updated.duplicateAssessment?.reviewNote,
        'Confirmed same underpass flooding event from matching photos.'
      );

      // Candidate evidence and AI comparison metadata preserved
      assert.equal(updated.duplicateAssessment?.aiComparisonStatus, 'completed');
      assert.equal(
        updated.duplicateAssessment?.aiComparisonNote,
        'Compared top 1 candidate with dual imagery.'
      );
      assert.equal(updated.duplicateAssessment?.candidates.length, 1);
      assert.equal(updated.duplicateAssessment?.candidates[0].candidateIncidentId, 'FL-ACTIVE-101');

      // Existing incident fields & evidence preserved
      assert.equal(updated.reviewStatus, 'in_review');
      assert.equal(updated.reviewerNotes, 'Initial triage note to preserve');
      assert.equal(updated.description, pending.description);
      assert.equal(updated.latitude, pending.latitude);
      assert.equal(updated.longitude, pending.longitude);
      assert.equal(updated.evidenceImageUrl, pending.evidenceImageUrl);

      // Existing auditLog preserved + new entry appended
      assert.equal(updated.auditLog.length, 3);
      assert.deepEqual(updated.auditLog.slice(0, 2), pending.auditLog);
      const latestAudit = updated.auditLog[2];
      assert.equal(latestAudit.actor, 'Lead Ops Reviewer');
      assert.ok(latestAudit.action.includes('confirmed_duplicate'));
      assert.ok(latestAudit.action.includes('FL-ACTIVE-101'));
      assert.equal(
        latestAudit.note,
        'Confirmed same underpass flooding event from matching photos.'
      );

      // GET endpoints return persisted human decision
      const getOne = await fetch(`${baseUrl}/api/incidents/FL-PENDING-201`);
      assert.equal(getOne.status, 200);
      const getOneBody = (await getOne.json()) as { incident: Incident };
      assert.equal(getOneBody.incident.duplicateAssessment?.status, 'confirmed_duplicate');
      assert.equal(getOneBody.incident.duplicateAssessment?.primaryIncidentId, 'FL-ACTIVE-101');

      const getAll = await fetch(`${baseUrl}/api/incidents`);
      assert.equal(getAll.status, 200);
      const getAllBody = (await getAll.json()) as { incidents: Incident[] };
      const inList = getAllBody.incidents.find((i) => i.id === 'FL-PENDING-201');
      assert.equal(inList?.duplicateAssessment?.status, 'confirmed_duplicate');

      // Primary incident remains completely unchanged
      const currentPrimary = store.find((i) => i.id === 'FL-ACTIVE-101');
      assert.deepEqual(currentPrimary, primarySnapshot);

      // Human decision cannot be overwritten
      const overwriteRes = await fetch(`${baseUrl}/api/incidents/FL-PENDING-201/duplicate-review`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          decision: 'not_duplicate',
          reviewerName: 'Another Reviewer',
          reviewNote: 'Attempted overwrite',
        }),
      });
      assert.equal(overwriteRes.status, 409);
      const storedAfterOverwrite = store.find((i) => i.id === 'FL-PENDING-201');
      assert.equal(storedAfterOverwrite?.duplicateAssessment?.status, 'confirmed_duplicate');
      assert.equal(storedAfterOverwrite?.duplicateAssessment?.reviewedBy, 'Lead Ops Reviewer');
    }
  );
});

test('POST /api/incidents/:id/duplicate-review marks not_duplicate, preserves candidates/auditLog, and blocks overwrites', async () => {
  const nowMs = Date.now();
  const pending = makePendingPossibleDuplicate(nowMs);
  const seed = [...makeSeedIncidents(nowMs), pending];

  await withTestServer(seed, {}, async (baseUrl, store) => {
    const res = await fetch(`${baseUrl}/api/incidents/FL-PENDING-201/duplicate-review`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        decision: 'not_duplicate',
        reviewerName: 'Hydrology Reviewer',
        reviewNote: 'Distinct westbound ramp impact confirmed on field call.',
      }),
    });

    assert.equal(res.status, 200);
    const data = (await res.json()) as { incident: Incident };
    const updated = data.incident;

    assert.equal(updated.duplicateAssessment?.status, 'not_duplicate');
    assert.equal(updated.duplicateAssessment?.primaryIncidentId, undefined);
    assert.equal(updated.duplicateAssessment?.reviewedBy, 'Hydrology Reviewer');
    assert.ok(updated.duplicateAssessment?.reviewedAt);
    assert.equal(
      updated.duplicateAssessment?.reviewNote,
      'Distinct westbound ramp impact confirmed on field call.'
    );
    assert.equal(updated.duplicateAssessment?.candidates.length, 1);
    assert.equal(updated.duplicateAssessment?.aiComparisonStatus, 'completed');
    assert.equal(updated.auditLog.length, 3);
    assert.deepEqual(updated.auditLog.slice(0, 2), pending.auditLog);
    assert.equal(updated.auditLog[2].actor, 'Hydrology Reviewer');
    assert.ok(updated.auditLog[2].action.includes('not_duplicate'));

    const overwriteRes = await fetch(`${baseUrl}/api/incidents/FL-PENDING-201/duplicate-review`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        decision: 'confirmed_duplicate',
        primaryIncidentId: 'FL-ACTIVE-101',
        reviewerName: 'Second Reviewer',
      }),
    });
    assert.equal(overwriteRes.status, 409);
    const stored = store.find((i) => i.id === 'FL-PENDING-201');
    assert.equal(stored?.duplicateAssessment?.status, 'not_duplicate');
  });
});

test('POST /api/incidents/:id/duplicate-review validates missing target/primary, non-pending state, self-ref, ineligible primary, and malformed payloads', async () => {
  const nowMs = Date.now();
  const pending = makePendingPossibleDuplicate(nowMs);
  const notPending = makePendingPossibleDuplicate(nowMs, {
    id: 'FL-NONE-202',
    duplicateAssessment: {
      status: 'none',
      candidates: [],
      lastCheckedAt: new Date(nowMs).toISOString(),
      aiComparisonStatus: 'not_needed',
    },
  });
  const seed = [...makeSeedIncidents(nowMs), pending, notPending];

  await withTestServer(seed, {}, async (baseUrl) => {
    // 1. Missing target incident -> 404
    const missingTarget = await fetch(`${baseUrl}/api/incidents/FL-DOES-NOT-EXIST/duplicate-review`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        decision: 'not_duplicate',
        reviewerName: 'Reviewer A',
      }),
    });
    assert.equal(missingTarget.status, 404);

    // 2. Missing primary incident -> 404
    const missingPrimary = await fetch(`${baseUrl}/api/incidents/FL-PENDING-201/duplicate-review`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        decision: 'confirmed_duplicate',
        primaryIncidentId: 'FL-PRIMARY-MISSING',
        reviewerName: 'Reviewer A',
      }),
    });
    assert.equal(missingPrimary.status, 404);

    // 3. Target not awaiting duplicate review -> 409
    const notAwaiting = await fetch(`${baseUrl}/api/incidents/FL-NONE-202/duplicate-review`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        decision: 'not_duplicate',
        reviewerName: 'Reviewer A',
      }),
    });
    assert.equal(notAwaiting.status, 409);

    // 4. Self-reference as primary incident -> 400
    const selfRef = await fetch(`${baseUrl}/api/incidents/FL-PENDING-201/duplicate-review`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        decision: 'confirmed_duplicate',
        primaryIncidentId: 'FL-PENDING-201',
        reviewerName: 'Reviewer A',
      }),
    });
    assert.equal(selfRef.status, 400);

    // 5a. Dismissed primary incident -> 400
    const dismissedPrimary = await fetch(`${baseUrl}/api/incidents/FL-PENDING-201/duplicate-review`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        decision: 'confirmed_duplicate',
        primaryIncidentId: 'FL-DISMISSED-102',
        reviewerName: 'Reviewer A',
      }),
    });
    assert.equal(dismissedPrimary.status, 400);

    // 5b. Already confirmed_duplicate primary incident -> 400
    const confirmedPrimary = await fetch(`${baseUrl}/api/incidents/FL-PENDING-201/duplicate-review`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        decision: 'confirmed_duplicate',
        primaryIncidentId: 'FL-CONFIRMED-DUP-103',
        reviewerName: 'Reviewer A',
      }),
    });
    assert.equal(confirmedPrimary.status, 400);

    // 6a. Invalid decision -> 400
    const badDecision = await fetch(`${baseUrl}/api/incidents/FL-PENDING-201/duplicate-review`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        decision: 'possible_duplicate',
        reviewerName: 'Reviewer A',
      }),
    });
    assert.equal(badDecision.status, 400);

    // 6b. Empty / missing / >100 char reviewerName -> 400
    const emptyReviewer = await fetch(`${baseUrl}/api/incidents/FL-PENDING-201/duplicate-review`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        decision: 'not_duplicate',
        reviewerName: '   ',
      }),
    });
    assert.equal(emptyReviewer.status, 400);

    const longReviewer = await fetch(`${baseUrl}/api/incidents/FL-PENDING-201/duplicate-review`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        decision: 'not_duplicate',
        reviewerName: 'R'.repeat(101),
      }),
    });
    assert.equal(longReviewer.status, 400);

    // 6c. Missing primaryIncidentId for confirmed_duplicate -> 400
    const missingPrimaryId = await fetch(`${baseUrl}/api/incidents/FL-PENDING-201/duplicate-review`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        decision: 'confirmed_duplicate',
        reviewerName: 'Reviewer A',
      }),
    });
    assert.equal(missingPrimaryId.status, 400);

    // 6d. Review note exceeding 1000 characters -> 400
    const longNote = await fetch(`${baseUrl}/api/incidents/FL-PENDING-201/duplicate-review`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        decision: 'not_duplicate',
        reviewerName: 'Reviewer A',
        reviewNote: 'N'.repeat(1001),
      }),
    });
    assert.equal(longNote.status, 400);
  });
});

test('POST /api/incidents/:id/duplicate-review rejects oversized reviewed incident without losing evidence', async () => {
  const nowMs = Date.now();
  const nearLimitPending = makePendingPossibleDuplicate(nowMs, {
    id: 'FL-NEAR-LIMIT-203',
    evidenceImageUrl: makeFakeJpegDataUrl(440 * 1024), // ~601 KB base64
    description: 'D'.repeat(317_000), // Just under 920,000 bytes before review metadata + note are appended
  });
  assert.ok(getSerializedDocBytes(nearLimitPending) <= MAX_FIRESTORE_SERIALIZED_BYTES);

  const seed = [...makeSeedIncidents(nowMs), nearLimitPending];
  let updateCalled = false;

  await withTestServer(
    seed,
    {
      updateIncidentRecord: async (incident) => {
        updateCalled = true;
        return { incident, persistedTo: 'json_fallback' };
      },
    },
    async (baseUrl, store) => {
      const res = await fetch(`${baseUrl}/api/incidents/FL-NEAR-LIMIT-203/duplicate-review`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          decision: 'confirmed_duplicate',
          primaryIncidentId: 'FL-ACTIVE-101',
          reviewerName: 'Senior Duty Reviewer',
          reviewNote: 'N'.repeat(950),
        }),
      });

      assert.equal(res.status, 400);
      const body = (await res.json()) as { error: string };
      assert.ok(body.error.includes('920 KB'));
      assert.equal(updateCalled, false);

      // Stored incident retains original evidenceImageUrl and pending duplicateAssessment intact
      const stored = store.find((i) => i.id === 'FL-NEAR-LIMIT-203');
      assert.equal(stored?.evidenceImageUrl, nearLimitPending.evidenceImageUrl);
      assert.equal(stored?.duplicateAssessment?.status, 'possible_duplicate');
      assert.equal(stored?.auditLog.length, nearLimitPending.auditLog.length);
    }
  );

  // Also verify repository updateIncidentRecord rejects oversized reviewed incident directly without stripping evidenceImageUrl
  const oversizedReviewed: Incident = {
    ...nearLimitPending,
    duplicateAssessment: {
      ...nearLimitPending.duplicateAssessment!,
      status: 'confirmed_duplicate',
      primaryIncidentId: 'FL-ACTIVE-101',
      reviewedBy: 'Senior Duty Reviewer',
      reviewedAt: new Date(nowMs).toISOString(),
      reviewNote: 'N'.repeat(950),
    },
  };
  assert.ok(getSerializedDocBytes(oversizedReviewed) > MAX_FIRESTORE_SERIALIZED_BYTES);
  await assert.rejects(
    () => updateIncidentRecord(oversizedReviewed),
    (err) => err instanceof FirestoreDocumentSizeError && err.statusCode === 400
  );
});

test('POST /api/reset-demo returns HTTP 403 when NODE_ENV is production', async () => {
  const prevEnv = process.env.NODE_ENV;
  process.env.NODE_ENV = 'production';
  let resetCalled = false;
  const app = createApiApp({
    resetDemoIncidents: async () => {
      resetCalled = true;
      return { incidents: [], persistedTo: 'firestore' };
    },
  });

  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, resolve));
  const address = server.address() as { port: number };

  try {
    const res = await fetch(`http://127.0.0.1:${address.port}/api/reset-demo`, {
      method: 'POST',
    });
    assert.equal(res.status, 403);
    const body = (await res.json()) as { error: string };
    assert.ok(body.error.includes('disabled in production mode'));
    assert.equal(resetCalled, false);
  } finally {
    process.env.NODE_ENV = prevEnv;
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});

test('centralized error middleware catches unexpected async rejection and returns sanitized 500 response', async () => {
  const app = createApiApp({
    listIncidents: async () => {
      throw new Error('Database connection failed with internal path /secret/db/path and stack trace ...');
    },
  });

  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, resolve));
  const address = server.address() as { port: number };

  try {
    const res = await fetch(`http://127.0.0.1:${address.port}/api/incidents`);
    assert.equal(res.status, 500);
    const body = (await res.json()) as { error: string };
    assert.equal(body.error, 'An unexpected server error occurred.');
    assert.equal(body.error.includes('/secret/db/path'), false);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});

test('existing validation and FirestoreDocumentSizeError behavior remain unchanged under asyncHandler', async () => {
  const nowMs = Date.now();
  const seed = makeSeedIncidents(nowMs);

  await withTestServer(
    seed,
    {
      saveNewIncident: async () => {
        throw new FirestoreDocumentSizeError(960_000);
      },
      updateIncidentRecord: async () => {
        throw new FirestoreDocumentSizeError(970_000);
      },
    },
    async (baseUrl) => {
      const invalidRes = await fetch(`${baseUrl}/api/incidents`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({}),
      });
      assert.equal(invalidRes.status, 400);
      const invalidBody = (await invalidRes.json()) as { error: string };
      assert.equal(invalidBody.error, 'Title, description, and location name are required.');

      const postOversizedRes = await fetch(`${baseUrl}/api/incidents`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          title: 'Oversized persistence trigger',
          description: 'Verifies FirestoreDocumentSizeError preserves HTTP 400 contract.',
          category: 'Road Flooding',
          severity: 'high',
          locationName: 'Test Bridge',
          sector: 'North Basin',
          latitude: 45.52,
          longitude: -122.67,
          reportedBy: 'Test Unit',
          runAiAnalysis: false,
        }),
      });
      assert.equal(postOversizedRes.status, 400);
      const postOversizedBody = (await postOversizedRes.json()) as { error: string };
      assert.ok(postOversizedBody.error.includes('920 KB'));

      const patchOversizedRes = await fetch(`${baseUrl}/api/incidents/FL-ACTIVE-101/review`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          reviewStatus: 'verified',
          reviewerName: 'Ops Lead',
          reviewerNotes: 'Verified flood depth.',
        }),
      });
      assert.equal(patchOversizedRes.status, 400);
      const patchOversizedBody = (await patchOversizedRes.json()) as { error: string };
      assert.ok(patchOversizedBody.error.includes('920 KB'));
    }
  );
});

test('asyncHandler forwards synchronous throws, asynchronous rejections, and ignores unexpected return values safely', async () => {
  const fakeReq = {} as Request;
  const fakeRes = {} as Response;

  // Synchronous throw
  const syncErr = new Error('Sync failure inside handler');
  const syncForwarded = await new Promise<unknown>((resolve) => {
    const handler = asyncHandler(() => {
      throw syncErr;
    });
    handler(fakeReq, fakeRes, ((err?: unknown) => resolve(err)) as NextFunction);
  });
  assert.equal(syncForwarded, syncErr);

  // Asynchronous rejection
  const asyncErr = new Error('Async rejection inside handler');
  const asyncForwarded = await new Promise<unknown>((resolve) => {
    const handler = asyncHandler(async () => {
      throw asyncErr;
    });
    handler(fakeReq, fakeRes, ((err?: unknown) => resolve(err)) as NextFunction);
  });
  assert.equal(asyncForwarded, asyncErr);

  // Unexpected synchronous non-Promise return value does not throw or call next(err)
  let nextCalled = false;
  const weirdReturnHandler = asyncHandler(() => 42);
  weirdReturnHandler(fakeReq, fakeRes, (() => {
    nextCalled = true;
  }) as NextFunction);
  await new Promise((resolve) => setTimeout(resolve, 10));
  assert.equal(nextCalled, false);
});

test('unexpected rejections from PATCH review, POST duplicate-review, and POST analyze return sanitized 500 without leaking internals', async () => {
  const nowMs = Date.now();
  const pending = makePendingPossibleDuplicate(nowMs);
  const seed = [...makeSeedIncidents(nowMs), pending];
  const secretLeak = 'INTERNAL_SECRET_DB_URI=postgres://admin:pw@internal/floodlens';

  await withTestServer(
    seed,
    {
      updateIncidentRecord: async () => {
        const err = Object.assign(new Error(`Write failed: ${secretLeak}`), {
          code: 'RAW_DB_INTERNAL_CODE',
        });
        throw err;
      },
      analyzeIncidentWithGemini: async () => ({
        summary: 'Flooding observed in westbound lanes.',
        observedHazards: ['Submerged roadway'],
        estimatedWaterDepth: 'Knee-deep',
        suggestedSeverity: 'high',
        confidenceLevel: 'high',
        uncertaintyFactors: [],
        recommendedVerificationSteps: ['Confirm barricade'],
        modelUsed: 'gemini-mock',
        analyzedAt: new Date(nowMs).toISOString(),
      }),
    },
    async (baseUrl) => {
      // PATCH /api/incidents/:id/review
      const reviewRes = await fetch(`${baseUrl}/api/incidents/FL-ACTIVE-101/review`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          reviewStatus: 'verified',
          reviewerName: 'Ops Reviewer',
        }),
      });
      assert.equal(reviewRes.status, 500);
      const reviewText = await reviewRes.text();
      const reviewBody = JSON.parse(reviewText) as { error: string; code?: string };
      assert.equal(reviewBody.error, 'An unexpected server error occurred.');
      assert.equal(reviewBody.code, undefined);
      assert.equal(reviewText.includes(secretLeak), false);
      assert.equal(reviewText.includes('RAW_DB_INTERNAL_CODE'), false);
      assert.equal(reviewText.includes('Error:'), false);

      // POST /api/incidents/:id/duplicate-review
      const dupRes = await fetch(`${baseUrl}/api/incidents/FL-PENDING-201/duplicate-review`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          decision: 'not_duplicate',
          reviewerName: 'Lead Reviewer',
          reviewNote: 'Confirmed distinct incident.',
        }),
      });
      assert.equal(dupRes.status, 500);
      const dupText = await dupRes.text();
      const dupBody = JSON.parse(dupText) as { error: string; code?: string };
      assert.equal(dupBody.error, 'An unexpected server error occurred.');
      assert.equal(dupBody.code, undefined);
      assert.equal(dupText.includes(secretLeak), false);
      assert.equal(dupText.includes('RAW_DB_INTERNAL_CODE'), false);

      // POST /api/incidents/:id/analyze retains allowlisted code: INTERNAL_ERROR
      const analyzeRes = await fetch(`${baseUrl}/api/incidents/FL-ACTIVE-101/analyze`, {
        method: 'POST',
      });
      assert.equal(analyzeRes.status, 500);
      const analyzeText = await analyzeRes.text();
      const analyzeBody = JSON.parse(analyzeText) as { error: string; code?: string };
      assert.equal(analyzeBody.error, 'An unexpected server error occurred.');
      assert.equal(analyzeBody.code, 'INTERNAL_ERROR');
      assert.equal(analyzeText.includes(secretLeak), false);
      assert.equal(analyzeText.includes('RAW_DB_INTERNAL_CODE'), false);
    }
  );
});

test('POST /api/incidents/:id/analyze preserves GeminiServiceError and FirestoreDocumentSizeError contracts', async () => {
  const nowMs = Date.now();
  const seed = makeSeedIncidents(nowMs);

  await withTestServer(
    seed,
    {
      analyzeIncidentWithGemini: async () => {
        throw new GeminiServiceError('Gemini API key missing.', 503, 'GEMINI_NOT_CONFIGURED');
      },
    },
    async (baseUrl) => {
      const res = await fetch(`${baseUrl}/api/incidents/FL-ACTIVE-101/analyze`, {
        method: 'POST',
      });
      assert.equal(res.status, 503);
      const body = (await res.json()) as { error: string; code: string };
      assert.equal(body.error, 'Gemini API key missing.');
      assert.equal(body.code, 'GEMINI_NOT_CONFIGURED');
    }
  );

  await withTestServer(
    seed,
    {
      analyzeIncidentWithGemini: async () => ({
        summary: 'Flooding confirmed.',
        observedHazards: ['Deep water'],
        estimatedWaterDepth: 'Waist-deep',
        suggestedSeverity: 'critical',
        confidenceLevel: 'high',
        uncertaintyFactors: [],
        recommendedVerificationSteps: [],
        modelUsed: 'gemini-mock',
        analyzedAt: new Date(nowMs).toISOString(),
      }),
      updateIncidentRecord: async () => {
        throw new FirestoreDocumentSizeError(950_000);
      },
    },
    async (baseUrl) => {
      const res = await fetch(`${baseUrl}/api/incidents/FL-ACTIVE-101/analyze`, {
        method: 'POST',
      });
      assert.equal(res.status, 400);
      const body = (await res.json()) as { error: string; code: string };
      assert.ok(body.error.includes('920 KB'));
      assert.equal(body.code, 'DOCUMENT_TOO_LARGE');
    }
  );
});

test('unexpected error carrying statusCode 503 is sanitized without leaking internal message or arbitrary error code', async () => {
  const nowMs = Date.now();
  const seed = makeSeedIncidents(nowMs);
  const sensitiveMsg = 'Upstream gRPC backend 10.0.0.42 unavailable with token xyz';

  await withTestServer(
    seed,
    {
      listIncidents: async () => {
        const err = Object.assign(new Error(sensitiveMsg), {
          statusCode: 503,
          code: 'UPSTREAM_GRPC_FAILURE',
        });
        throw err;
      },
    },
    async (baseUrl) => {
      const res = await fetch(`${baseUrl}/api/incidents`);
      assert.equal(res.status, 503);
      const rawText = await res.text();
      const body = JSON.parse(rawText) as { error: string; code?: string };
      assert.equal(body.error, 'An unexpected server error occurred.');
      assert.equal(body.code, undefined);
      assert.equal(rawText.includes(sensitiveMsg), false);
      assert.equal(rawText.includes('UPSTREAM_GRPC_FAILURE'), false);
    }
  );
});

test('malformed JSON returns safe HTTP 400 and oversized JSON returns safe HTTP 413', async () => {
  const nowMs = Date.now();
  const seed = makeSeedIncidents(nowMs);

  await withTestServer(seed, {}, async (baseUrl) => {
    const malformedRes = await fetch(`${baseUrl}/api/incidents`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: '{"title": "unterminated json',
    });
    assert.equal(malformedRes.status, 400);
    const malformedBody = (await malformedRes.json()) as { error: string };
    assert.equal(malformedBody.error, 'Invalid JSON request payload.');

    const oversizedPayload = JSON.stringify({
      title: 'Oversized JSON body',
      description: 'X'.repeat(10 * 1024 * 1024 + 4096),
    });
    const oversizedRes = await fetch(`${baseUrl}/api/incidents`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: oversizedPayload,
    });
    assert.equal(oversizedRes.status, 413);
    const oversizedBody = (await oversizedRes.json()) as { error: string };
    assert.equal(oversizedBody.error, 'Request payload exceeds the 10 MB limit.');
  });
});

test('apiErrorHandler delegates to next(err) when headersSent is true and handles null, primitive, and invalid status errors safely', () => {
  const fakeReq = {} as Request;

  // headersSent === true must delegate to next(err) without attempting to send another response
  let statusCalled = false;
  let jsonCalled = false;
  let delegatedErr: unknown = null;
  const sentRes = {
    headersSent: true,
    locals: {},
    status: () => {
      statusCalled = true;
      return sentRes;
    },
    json: () => {
      jsonCalled = true;
      return sentRes;
    },
  } as unknown as Response;

  const boom = new Error('Late stream error');
  apiErrorHandler(boom, fakeReq, sentRes, ((err?: unknown) => {
    delegatedErr = err;
  }) as NextFunction);

  assert.equal(delegatedErr, boom);
  assert.equal(statusCalled, false);
  assert.equal(jsonCalled, false);

  // Null, primitive, and out-of-range statusCode errors safely default to sanitized 500
  const cases: unknown[] = [
    null,
    'raw primitive error /etc/passwd',
    { statusCode: 7, message: 'gRPC status code 7 PERMISSION_DENIED' },
    { statusCode: 999, message: 'Out-of-range status' },
    { statusCode: 400.5, message: 'Non-integer status' },
  ];

  for (const errCase of cases) {
    let capturedStatus = 0;
    let capturedBody: unknown = null;
    const mockRes = {
      headersSent: false,
      locals: { errorCode: 'NOT_ALLOWLISTED_CODE' },
      status(code: number) {
        capturedStatus = code;
        return mockRes;
      },
      json(payload: unknown) {
        capturedBody = payload;
        return mockRes;
      },
    } as unknown as Response;

    apiErrorHandler(errCase, fakeReq, mockRes, (() => {
      throw new Error('next should not be called when headersSent is false');
    }) as NextFunction);

    assert.equal(capturedStatus, 500);
    assert.deepEqual(capturedBody, { error: 'An unexpected server error occurred.' });
  }
});

test('Phase 5.3: InMemoryRateLimiter hashes client identifiers, enforces limits, resets on fake-clock expiration, and never evicts active counters', () => {
  let fakeNow = 1_700_000_000_000;
  const limiter = new InMemoryRateLimiter({
    name: 'unit-test-bucket',
    maxRequests: 2,
    windowMs: 60_000,
    maxKeys: 2,
    now: () => fakeNow,
  });

  const rawIpA = '198.51.100.10';
  const rawIpB = '198.51.100.11';
  const rawIpC = '198.51.100.12';
  const keyA = limiter.hashClientIdentifier(rawIpA);
  const keyB = limiter.hashClientIdentifier(rawIpB);
  const keyC = limiter.hashClientIdentifier(rawIpC);

  // Hashed key must be deterministic per instance and never expose raw IP
  assert.equal(keyA, limiter.hashClientIdentifier(rawIpA));
  assert.notEqual(keyA, keyB);
  assert.equal(keyA.includes(rawIpA), false);
  assert.equal(keyA.length, 64);

  // Fill keyA to limit (2 requests allowed, 3rd blocked)
  const a1 = limiter.check(keyA);
  assert.equal(a1.allowed, true);
  assert.equal(a1.remaining, 1);
  const a2 = limiter.check(keyA);
  assert.equal(a2.allowed, true);
  assert.equal(a2.remaining, 0);
  const a3 = limiter.check(keyA);
  assert.equal(a3.allowed, false);
  assert.equal(a3.remaining, 0);
  assert.equal(a3.retryAfterSeconds, 60);

  // Fill second slot with keyB, then flood unseen keyC while keyA and keyB are still active
  assert.equal(limiter.check(keyB).allowed, true);
  assert.equal(limiter.getTrackedKeyCount(), 2);

  // Unseen keys route to bounded overflow without evicting active keyA
  assert.equal(limiter.check(keyC).allowed, true);
  assert.equal(limiter.check(limiter.hashClientIdentifier('198.51.100.13')).allowed, true);
  assert.equal(limiter.check(limiter.hashClientIdentifier('198.51.100.14')).allowed, false);
  assert.equal(limiter.getTrackedKeyCount(), 2);

  // Active keyA must still be blocked (was NOT silently reset by overflow flood)
  fakeNow += 15_000;
  const aStillBlocked = limiter.check(keyA);
  assert.equal(aStillBlocked.allowed, false);
  assert.equal(aStillBlocked.retryAfterSeconds, 45);

  // Advance clock past window expiration: keyA and overflow expire and allow requests again
  fakeNow += 45_000;
  const aAfterExpiry = limiter.check(keyA);
  assert.equal(aAfterExpiry.allowed, true);
  assert.equal(aAfterExpiry.remaining, 1);
  assert.equal(limiter.pruneExpired(), 1); // expired keyB pruned cleanly
});

test('Phase 5.3: POST /api/incidents/:id/analyze enforces 6/5m limit with 429, Retry-After, fake-clock reset, and independent route buckets', async () => {
  let fakeNow = 1_700_000_000_000;
  const seed = makeSeedIncidents(fakeNow);
  let analyzeCalls = 0;

  await withTestServer(
    seed,
    {
      rateLimitClock: () => fakeNow,
      trustProxy: false,
      analyzeIncidentWithGemini: async () => {
        analyzeCalls += 1;
        return {
          summary: 'Standing water observed across westbound lanes.',
          observedHazards: ['Submerged lanes'],
          estimatedWaterDepth: 'Knee-deep',
          suggestedSeverity: 'high',
          confidenceLevel: 'high',
          uncertaintyFactors: [],
          recommendedVerificationSteps: ['Confirm pump status'],
          modelUsed: 'gemini-mock',
          analyzedAt: new Date(fakeNow).toISOString(),
        };
      },
    },
    async (baseUrl) => {
      const limit = DEFAULT_RATE_LIMIT_CONFIGS.analyze.maxRequests;

      // Requests up to the limit succeed and report decreasing RateLimit-Remaining
      for (let i = 0; i < limit; i += 1) {
        const res = await fetch(`${baseUrl}/api/incidents/FL-ACTIVE-101/analyze`, {
          method: 'POST',
        });
        assert.equal(res.status, 200);
        assert.equal(res.headers.get('ratelimit-limit'), String(limit));
        assert.equal(res.headers.get('ratelimit-remaining'), String(limit - 1 - i));
      }
      assert.equal(analyzeCalls, limit);

      // (limit + 1)th request returns HTTP 429 with Retry-After and safe JSON contract
      fakeNow += 30_000; // 30s elapsed in 300s window -> 270s remaining
      const blockedRes = await fetch(`${baseUrl}/api/incidents/FL-ACTIVE-101/analyze`, {
        method: 'POST',
      });
      assert.equal(blockedRes.status, 429);
      assert.equal(blockedRes.headers.get('retry-after'), '270');
      assert.equal(blockedRes.headers.get('ratelimit-limit'), String(limit));
      assert.equal(blockedRes.headers.get('ratelimit-remaining'), '0');
      const blockedBody = (await blockedRes.json()) as {
        error: string;
        retryAfterSeconds: number;
      };
      assert.ok(blockedBody.error.toLowerCase().includes('too many'));
      assert.equal(blockedBody.retryAfterSeconds, 270);
      assert.equal(analyzeCalls, limit);

      // Spoofed X-Forwarded-For headers must NOT bypass the limit when trust proxy is disabled
      const spoofedRes = await fetch(`${baseUrl}/api/incidents/FL-ACTIVE-101/analyze`, {
        method: 'POST',
        headers: { 'X-Forwarded-For': '203.0.113.99, 198.51.100.77' },
      });
      assert.equal(spoofedRes.status, 429);

      // Independent route buckets remain completely unaffected while analyze is throttled
      const getRes = await fetch(`${baseUrl}/api/incidents`);
      assert.equal(getRes.status, 200);

      const patchRes = await fetch(`${baseUrl}/api/incidents/FL-ACTIVE-101/review`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          reviewStatus: 'verified',
          reviewerName: 'Ops Lead',
        }),
      });
      assert.equal(patchRes.status, 200);

      // Advance fake clock past 5-minute window expiration -> analyze works again
      fakeNow += 270_000;
      const recoveredRes = await fetch(`${baseUrl}/api/incidents/FL-ACTIVE-101/analyze`, {
        method: 'POST',
      });
      assert.equal(recoveredRes.status, 200);
      assert.equal(recoveredRes.headers.get('ratelimit-remaining'), String(limit - 1));
      assert.equal(analyzeCalls, limit + 1);
    }
  );
});

test('Phase 5.3: invalid requests (bad IDs, malformed/null/array bodies, missing fields, excessive query params) return 400 without consuming route quota or calling Firestore', async () => {
  let fakeNow = 1_700_000_000_000;
  const seed = makeSeedIncidents(fakeNow);
  let getByIdCalls = 0;

  await withTestServer(
    seed,
    {
      rateLimitClock: () => fakeNow,
      trustProxy: false,
      getIncidentById: async (id) => {
        getByIdCalls += 1;
        return seed.find((item) => item.id === id) ?? null;
      },
      analyzeIncidentWithGemini: async () => ({
        summary: 'Verified flooding.',
        observedHazards: ['Standing water'],
        estimatedWaterDepth: 'Ankle-deep',
        suggestedSeverity: 'medium',
        confidenceLevel: 'high',
        uncertaintyFactors: [],
        recommendedVerificationSteps: [],
        modelUsed: 'gemini-mock',
        analyzedAt: new Date(fakeNow).toISOString(),
      }),
    },
    async (baseUrl) => {
      // 1. Invalid incident IDs on GET / PATCH / POST duplicate-review / POST analyze -> 400 before DB & quota
      const invalidIds = ['..%2Fetc%2Fpasswd', 'bad%20id!', 'A'.repeat(65)];
      for (const badId of invalidIds) {
        const g = await fetch(`${baseUrl}/api/incidents/${badId}`);
        assert.equal(g.status, 400);
        const a = await fetch(`${baseUrl}/api/incidents/${badId}/analyze`, { method: 'POST' });
        assert.equal(a.status, 400);
      }
      assert.equal(getByIdCalls, 0);

      // Analyze quota must still have full capacity (6) after invalid ID calls
      const validAnalyze = await fetch(`${baseUrl}/api/incidents/FL-ACTIVE-101/analyze`, {
        method: 'POST',
      });
      assert.equal(validAnalyze.status, 200);
      assert.equal(
        validAnalyze.headers.get('ratelimit-remaining'),
        String(DEFAULT_RATE_LIMIT_CONFIGS.analyze.maxRequests - 1)
      );

      // 2. Malformed, null, array, and missing-field bodies on POST /api/incidents do NOT consume submit quota
      for (let i = 0; i < 12; i += 1) {
        const badBody =
          i % 4 === 0
            ? '{"broken'
            : i % 4 === 1
              ? 'null'
              : i % 4 === 2
                ? '[]'
                : JSON.stringify({ title: 'Missing description & location' });
        const res = await fetch(`${baseUrl}/api/incidents`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: badBody,
        });
        assert.equal(res.status, 400);
      }

      // First valid submission must still see full submit quota minus 1 (9 remaining out of 10)
      const validSubmit = await fetch(`${baseUrl}/api/incidents`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          title: 'Culvert backup at Oak Street',
          description: 'Water pooling across southbound lane.',
          category: 'Drainage Backup',
          severity: 'medium',
          locationName: 'Oak Street Culvert',
          sector: 'South Basin',
          latitude: 45.512,
          longitude: -122.662,
          reportedBy: 'Field Scout',
          runAiAnalysis: false,
        }),
      });
      assert.equal(validSubmit.status, 201);
      assert.equal(
        validSubmit.headers.get('ratelimit-remaining'),
        String(DEFAULT_RATE_LIMIT_CONFIGS.submit.maxRequests - 1)
      );

      // 3. Array body and invalid status on PATCH /review do NOT consume review quota
      const arrayPatch = await fetch(`${baseUrl}/api/incidents/FL-ACTIVE-101/review`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: '[]',
      });
      assert.equal(arrayPatch.status, 400);

      const invalidStatusPatch = await fetch(`${baseUrl}/api/incidents/FL-ACTIVE-101/review`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ reviewStatus: 'not_a_real_status' }),
      });
      assert.equal(invalidStatusPatch.status, 400);

      const validPatch = await fetch(`${baseUrl}/api/incidents/FL-ACTIVE-101/review`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ reviewStatus: 'verified', reviewerName: 'Ops Lead' }),
      });
      assert.equal(validPatch.status, 200);
      assert.equal(
        validPatch.headers.get('ratelimit-remaining'),
        String(DEFAULT_RATE_LIMIT_CONFIGS.review.maxRequests - 1)
      );

      // 4. Excessive query parameters (>16 params or >1024 chars) return 400 before handlers
      const manyParams = Array.from({ length: 17 }, (_, i) => `k${i}=v${i}`).join('&');
      const tooManyParamsRes = await fetch(`${baseUrl}/api/incidents?${manyParams}`);
      assert.equal(tooManyParamsRes.status, 400);

      const hugeQueryRes = await fetch(`${baseUrl}/api/incidents?q=${'a'.repeat(1100)}`);
      assert.equal(hugeQueryRes.status, 400);
    }
  );
});

test('Phase 5.3: POST /api/reset-demo enforces 3/10m limit in dev, preserves 403 in production, and fresh server instance starts with clean counters', async () => {
  let fakeNow = 1_700_000_000_000;
  const seed = makeSeedIncidents(fakeNow);
  const prevEnv = process.env.NODE_ENV;

  try {
    process.env.NODE_ENV = 'development';
    let resetCalls = 0;

    // Server instance 1: exhaust reset-demo limit (3 allowed, 4th -> 429)
    await withTestServer(
      seed,
      {
        rateLimitClock: () => fakeNow,
        trustProxy: false,
        resetDemoIncidents: async () => {
          resetCalls += 1;
          return { incidents: seed, persistedTo: 'json_fallback' };
        },
      },
      async (baseUrl) => {
        for (let i = 0; i < 3; i += 1) {
          const res = await fetch(`${baseUrl}/api/reset-demo`, { method: 'POST' });
          assert.equal(res.status, 200);
        }
        assert.equal(resetCalls, 3);

        const fourth = await fetch(`${baseUrl}/api/reset-demo`, { method: 'POST' });
        assert.equal(fourth.status, 429);
        assert.equal(fourth.headers.get('retry-after'), '600');
        assert.equal(resetCalls, 3);

        // Production guard still blocks with 403 ahead of rate limiter
        process.env.NODE_ENV = 'production';
        const prodBlocked = await fetch(`${baseUrl}/api/reset-demo`, { method: 'POST' });
        assert.equal(prodBlocked.status, 403);
        process.env.NODE_ENV = 'development';
      }
    );

    // Server instance 2 (simulating process restart): in-memory buckets start fresh
    await withTestServer(
      seed,
      {
        rateLimitClock: () => fakeNow,
        trustProxy: false,
        resetDemoIncidents: async () => {
          resetCalls += 1;
          return { incidents: seed, persistedTo: 'json_fallback' };
        },
      },
      async (baseUrl) => {
        const afterRestart = await fetch(`${baseUrl}/api/reset-demo`, { method: 'POST' });
        assert.equal(afterRestart.status, 200);
        assert.equal(afterRestart.headers.get('ratelimit-remaining'), '2');
        assert.equal(resetCalls, 4);
      }
    );
  } finally {
    process.env.NODE_ENV = prevEnv;
  }
});

test('Phase 5.3: resolveTrustProxySetting never blindly trusts all proxies and validateJsonObjectBody rejects null, arrays, and primitives', () => {
  assert.equal(resolveTrustProxySetting({}), false);
  assert.equal(resolveTrustProxySetting({ TRUST_PROXY_HOPS: '0' }), false);
  assert.equal(resolveTrustProxySetting({ TRUST_PROXY_HOPS: '1' }), 1);
  assert.equal(resolveTrustProxySetting({ TRUST_PROXY_HOPS: '2' }), 2);
  assert.equal(resolveTrustProxySetting({ TRUST_PROXY_HOPS: 'true' }), false);
  assert.equal(resolveTrustProxySetting({ TRUST_PROXY_HOPS: '99' }), false);
  assert.equal(resolveTrustProxySetting({ K_SERVICE: 'floodlens-service' }), 1);

  const middleware = validateJsonObjectBody('Body must be an object.');
  for (const invalidBody of [null, undefined, [], 'text', 123]) {
    let statusCode = 0;
    let jsonPayload: unknown = null;
    let nextCalled = false;
    const req = { body: invalidBody } as unknown as Request;
    const res = {
      status(code: number) {
        statusCode = code;
        return res;
      },
      json(payload: unknown) {
        jsonPayload = payload;
        return res;
      },
    } as unknown as Response;

    middleware(req, res, (() => {
      nextCalled = true;
    }) as NextFunction);

    assert.equal(nextCalled, false);
    assert.equal(statusCode, 400);
    assert.deepEqual(jsonPayload, { error: 'Body must be an object.' });
  }
});
