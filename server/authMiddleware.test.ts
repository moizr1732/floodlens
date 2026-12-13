import assert from 'node:assert/strict';
import type { AddressInfo } from 'node:net';
import test from 'node:test';
import { createApiApp, sanitizePublicIncident, type ServerDependencies } from '../server.ts';
import { FirestoreUnavailableError } from './incidentRepository.ts';
import { FirebaseAdminConfigError } from './firebaseAdmin.ts';
import {
  AUTH_INVALID_TOKEN_ERROR,
  AUTH_REQUIRED_ERROR,
  AUTH_SERVICE_UNAVAILABLE_CODE,
  AUTH_SERVICE_UNAVAILABLE_ERROR,
  classifyTokenVerificationError,
  extractBearerToken,
  isAuthInfrastructureErrorCategory,
  parseReviewerAllowlist,
  resolveUserRole,
  REVIEWER_FORBIDDEN_ERROR,
  type VerifiedTokenPayload,
  type VerifyIdTokenFn,
} from './authMiddleware.ts';
import type { Incident } from '../src/types/incident.ts';

const TEST_PROJECT_ID = 'floodlens-ea119';

function makeIncident(overrides: Partial<Incident> = {}): Incident {
  return {
    id: 'FL-DEMO-101',
    title: 'North Basin Overpass Flooding',
    description: 'Standing floodwater across the underpass lane.',
    category: 'Road Flooding',
    severity: 'high',
    reviewStatus: 'unverified',
    isDemo: true,
    locationName: 'North Basin Overpass',
    sector: 'Sector 2',
    latitude: 45.523,
    longitude: -122.676,
    reportedBy: 'Field Reporter',
    reportedAt: '2026-12-10T10:00:00.000Z',
    updatedAt: '2026-12-10T10:00:00.000Z',
    aiAnalysis: null,
    analysisError: null,
    duplicateAssessment: {
      status: 'possible_duplicate',
      candidates: [
        {
          candidateIncidentId: 'FL-DEMO-100',
          candidateTitle: 'Nearby Underpass Standing Water',
          candidateCategory: 'Road Flooding',
          candidateSeverity: 'high',
          candidateReviewStatus: 'verified',
          candidateReportedAt: '2026-12-10T09:30:00.000Z',
          candidateLocationName: 'North Basin Overpass',
          relationship: 'likely_same_incident',
          confidence: 'high',
          matchScore: 81,
          distanceMeters: 65,
          timeDeltaMinutes: 30,
          source: 'deterministic_only',
          explanation: 'Proximity and category match.',
          matchingCues: ['Same road segment'],
          differingCues: [],
          evidenceCompared: false,
        },
      ],
      lastCheckedAt: '2026-12-10T10:01:00.000Z',
      aiComparisonStatus: 'not_needed',
    },
    auditLog: [],
    ...overrides,
  };
}

function makePrimaryIncident(): Incident {
  return makeIncident({
    id: 'FL-DEMO-100',
    title: 'Nearby Underpass Standing Water',
    reviewStatus: 'verified',
    duplicateAssessment: {
      status: 'none',
      candidates: [],
      lastCheckedAt: '2026-12-10T09:35:00.000Z',
      aiComparisonStatus: 'not_needed',
    },
  });
}

function createMockVerifier(options?: {
  onVerify?: (token: string, checkRevoked?: boolean) => void;
}): VerifyIdTokenFn {
  const tokenMap: Record<string, VerifiedTokenPayload> = {
    'citizen-token': {
      uid: 'uid-citizen-1',
      aud: TEST_PROJECT_ID,
      iss: `https://securetoken.google.com/${TEST_PROJECT_ID}`,
      email: 'citizen@example.org',
      email_verified: true,
      name: 'Alex Citizen',
      firebase: { sign_in_provider: 'password' },
    },
    'anonymous-token': {
      uid: 'uid-anon-1',
      aud: TEST_PROJECT_ID,
      iss: `https://securetoken.google.com/${TEST_PROJECT_ID}`,
      role: 'admin',
      firebase: { sign_in_provider: 'anonymous' },
    },
    'reviewer-claim-token': {
      uid: 'uid-reviewer-claim',
      aud: TEST_PROJECT_ID,
      iss: `https://securetoken.google.com/${TEST_PROJECT_ID}`,
      email: 'ops.reviewer@floodlens.org',
      email_verified: true,
      name: 'Ops Reviewer',
      role: 'reviewer',
      firebase: { sign_in_provider: 'password' },
    },
    'reviewer-allowlist-token': {
      uid: 'uid-reviewer-allowlist',
      aud: TEST_PROJECT_ID,
      iss: `https://securetoken.google.com/${TEST_PROJECT_ID}`,
      email: 'Allowlisted.Reviewer@FloodLens.org',
      email_verified: true,
      name: 'Allowlisted Reviewer',
      firebase: { sign_in_provider: 'password' },
    },
    'unverified-allowlist-token': {
      uid: 'uid-unverified-allowlist',
      aud: TEST_PROJECT_ID,
      iss: `https://securetoken.google.com/${TEST_PROJECT_ID}`,
      email: 'allowlisted.reviewer@floodlens.org',
      email_verified: false,
      name: 'Unverified Email User',
      firebase: { sign_in_provider: 'password' },
    },
    'admin-claim-token': {
      uid: 'uid-admin-1',
      aud: TEST_PROJECT_ID,
      iss: `https://securetoken.google.com/${TEST_PROJECT_ID}`,
      email: 'admin@floodlens.org',
      email_verified: true,
      name: 'Incident Admin',
      role: 'admin',
      firebase: { sign_in_provider: 'password' },
    },
    'wrong-project-token': {
      uid: 'uid-other-project',
      aud: 'different-firebase-project',
      iss: 'https://securetoken.google.com/different-firebase-project',
      email: 'ops.reviewer@floodlens.org',
      email_verified: true,
      role: 'reviewer',
    },
    'wrong-issuer-token': {
      uid: 'uid-bad-issuer',
      aud: TEST_PROJECT_ID,
      iss: 'https://evil.example.com/floodlens-ea119',
      email: 'ops.reviewer@floodlens.org',
      email_verified: true,
      role: 'reviewer',
    },
  };

  return async (idToken: string, checkRevoked?: boolean) => {
    options?.onVerify?.(idToken, checkRevoked);
    if (idToken === 'expired-token') {
      throw new Error('Firebase ID token has expired. Internal SDK detail secret-xyz-123');
    }
    if (idToken === 'revoked-token') {
      throw new Error('Firebase ID token has been revoked. auth/id-token-revoked');
    }
    if (idToken === 'auth-unavailable-token') {
      throw new Error('Firebase Auth backend unreachable: ECONNREFUSED internal-host:443');
    }
    const payload = tokenMap[idToken];
    if (!payload) {
      throw new Error('Decoding Firebase ID token failed.');
    }
    return payload;
  };
}

async function withAuthTestServer(
  customDeps: Partial<ServerDependencies>,
  run: (baseUrl: string, store: Map<string, Incident>, metrics: { writes: number; resets: number }) => Promise<void>
): Promise<void> {
  const store = new Map<string, Incident>([
    ['FL-DEMO-100', makePrimaryIncident()],
    ['FL-DEMO-101', makeIncident()],
  ]);
  const metrics = { writes: 0, resets: 0 };

  const app = createApiApp({
    expectedProjectId: TEST_PROJECT_ID,
    reviewerAllowlistEmails: ['allowlisted.reviewer@floodlens.org'],
    verifyIdToken: createMockVerifier(),
    listIncidents: async () => ({
      incidents: Array.from(store.values()),
      source: 'json_fallback',
    }),
    getIncidentById: async (id) => store.get(id) ?? null,
    saveNewIncident: async (incident) => {
      metrics.writes += 1;
      store.set(incident.id, incident);
      return { incident, persistedTo: 'json_fallback' };
    },
    updateIncidentRecord: async (incident) => {
      metrics.writes += 1;
      store.set(incident.id, incident);
      return { incident, persistedTo: 'json_fallback' };
    },
    resetDemoIncidents: async () => {
      metrics.resets += 1;
      return { incidents: Array.from(store.values()), persistedTo: 'json_fallback' };
    },
    analyzeIncidentWithGemini: async () => ({
      summary: 'Confirmed standing water.',
      observedHazards: ['Standing water'],
      estimatedWaterDepth: 'Ankle-deep (~15 cm)',
      suggestedSeverity: 'high',
      confidenceLevel: 'high',
      uncertaintyFactors: [],
      recommendedVerificationSteps: ['Deploy barricades and verify depth.'],
      analyzedAt: '2026-12-10T10:15:00.000Z',
      modelUsed: 'gemini-test',
    }),
    askCopilotWithGemini: async () => ({
      answer: 'Two incidents are tracked in the current dataset.',
      referencedIncidentIds: ['FL-DEMO-101'],
      generatedAt: '2026-12-10T10:20:00.000Z',
      modelUsed: 'gemini-test',
      incidentCountAnalyzed: 2,
    }),
    detectDeterministicDuplicates: () => ({
      status: 'none',
      candidates: [],
      lastCheckedAt: '2026-12-10T10:20:00.000Z',
      aiComparisonStatus: 'not_needed',
    }),
    testFirestoreReadConnection: async () => ({
      connected: true,
      projectId: TEST_PROJECT_ID,
      docCountSample: 2,
    }),
    isGeminiConfigured: () => true,
    ...customDeps,
  });

  const server = await new Promise<import('node:http').Server>((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });

  try {
    const { port } = server.address() as AddressInfo;
    await run(`http://127.0.0.1:${port}`, store, metrics);
  } finally {
    await new Promise<void>((resolve, reject) => {
      server.close((err) => (err ? reject(err) : resolve()));
    });
  }
}

test('unit: parseReviewerAllowlist normalizes emails and ignores empty entries', () => {
  const fromString = parseReviewerAllowlist(' Ops@FloodLens.org, , reviewer2@example.org  ');
  assert.deepEqual(Array.from(fromString), ['ops@floodlens.org', 'reviewer2@example.org']);

  const fromArray = parseReviewerAllowlist([' Admin@Example.org ', '']);
  assert.deepEqual(Array.from(fromArray), ['admin@example.org']);

  const empty = parseReviewerAllowlist(undefined);
  assert.equal(empty.size, 0);
});

test('unit: extractBearerToken accepts only valid Bearer tokens', () => {
  assert.equal(extractBearerToken('Bearer abc.def.ghi'), 'abc.def.ghi');
  assert.equal(extractBearerToken('bearer token-123'), 'token-123');
  assert.equal(extractBearerToken(undefined), null);
  assert.equal(extractBearerToken(''), null);
  assert.equal(extractBearerToken('Basic dXNlcjpwYXNz'), null);
  assert.equal(extractBearerToken('Bearer '), null);
  assert.equal(extractBearerToken('Bearer token with spaces'), null);
});

test('unit: resolveUserRole distinguishes admin vs reviewer claims, enforces verified allowlist, and restricts anonymous users', () => {
  const allowlist = parseReviewerAllowlist('ops@floodlens.org');

  assert.equal(
    resolveUserRole({ uid: 'u1', role: 'admin' }, allowlist),
    'admin',
    'admin custom claim should resolve to admin (distinct from reviewer)'
  );
  assert.equal(
    resolveUserRole({ uid: 'u2', admin: true }, allowlist),
    'admin'
  );
  assert.equal(
    resolveUserRole({ uid: 'u3', role: 'reviewer' }, allowlist),
    'reviewer'
  );
  assert.equal(
    resolveUserRole({ uid: 'u4', reviewer: true }, allowlist),
    'reviewer'
  );
  assert.equal(
    resolveUserRole(
      { uid: 'u5', email: 'OPS@FloodLens.org', email_verified: true },
      allowlist
    ),
    'reviewer',
    'verified allowlisted email should resolve to reviewer'
  );
  assert.equal(
    resolveUserRole(
      { uid: 'u6', email: 'ops@floodlens.org', email_verified: false },
      allowlist
    ),
    'citizen',
    'unverified allowlisted email must stay citizen'
  );
  assert.equal(
    resolveUserRole(
      {
        uid: 'u7',
        role: 'admin',
        email: 'ops@floodlens.org',
        email_verified: true,
        firebase: { sign_in_provider: 'anonymous' },
      },
      allowlist
    ),
    'citizen',
    'anonymous sessions must always resolve to citizen'
  );
  assert.equal(
    resolveUserRole({ uid: 'u8', email: 'citizen@example.org', email_verified: true }, allowlist),
    'citizen'
  );
});

test('integration: public read endpoints remain accessible without authentication', async () => {
  await withAuthTestServer({}, async (baseUrl) => {
    const healthRes = await fetch(`${baseUrl}/api/health`);
    assert.equal(healthRes.status, 200);

    const listRes = await fetch(`${baseUrl}/api/incidents`);
    assert.equal(listRes.status, 200);
    const listData = (await listRes.json()) as { incidents: Incident[] };
    assert.equal(listData.incidents.length, 2);

    const detailRes = await fetch(`${baseUrl}/api/incidents/FL-DEMO-101`);
    assert.equal(detailRes.status, 200);
  });
});

test('integration: missing or malformed Authorization header fails closed with HTTP 401 across all protected routes', async () => {
  await withAuthTestServer({}, async (baseUrl, _store, metrics) => {
    const protectedRequests: Array<{ method: string; path: string; body?: unknown }> = [
      { method: 'GET', path: '/api/auth/me' },
      {
        method: 'POST',
        path: '/api/incidents',
        body: { title: 'Test', description: 'Test desc', locationName: 'Test loc' },
      },
      { method: 'POST', path: '/api/copilot/chat', body: { message: 'Summarize active incidents' } },
      { method: 'PATCH', path: '/api/incidents/FL-DEMO-101/review', body: { reviewStatus: 'verified' } },
      {
        method: 'POST',
        path: '/api/incidents/FL-DEMO-101/duplicate-review',
        body: { decision: 'not_duplicate', reviewerName: 'Ops' },
      },
      { method: 'POST', path: '/api/incidents/FL-DEMO-101/analyze' },
      { method: 'POST', path: '/api/reset-demo' },
    ];

    for (const reqSpec of protectedRequests) {
      for (const authHeader of [undefined, 'Basic abc123', 'Bearer ', 'Bearer bad token']) {
        const headers: Record<string, string> = {};
        if (reqSpec.body) headers['Content-Type'] = 'application/json';
        if (authHeader !== undefined) headers.Authorization = authHeader;

        const res = await fetch(`${baseUrl}${reqSpec.path}`, {
          method: reqSpec.method,
          headers,
          body: reqSpec.body ? JSON.stringify(reqSpec.body) : undefined,
        });

        assert.equal(
          res.status,
          401,
          `${reqSpec.method} ${reqSpec.path} should return 401 for auth header "${String(authHeader)}"`
        );
        const body = (await res.json()) as { error: string };
        assert.equal(body.error, AUTH_REQUIRED_ERROR);
        assert.equal(res.headers.get('x-content-type-options'), 'nosniff');
        assert.equal(res.headers.get('x-frame-options'), 'DENY');
        assert.equal(res.headers.get('x-powered-by'), null);
      }
    }

    assert.equal(metrics.writes, 0);
    assert.equal(metrics.resets, 0);
  });
});

test('integration: expired, revoked, wrong-project, wrong-issuer, and malformed tokens fail closed with sanitized 401 and checkRevoked=true', async () => {
  const verifyCalls: Array<{ token: string; checkRevoked?: boolean }> = [];
  const loggedWarnings: string[] = [];
  const originalWarn = console.warn;
  console.warn = (...args: unknown[]) => {
    loggedWarnings.push(args.map((a) => String(a)).join(' '));
  };

  try {
    await withAuthTestServer(
      {
        verifyIdToken: createMockVerifier({
          onVerify: (token, checkRevoked) => verifyCalls.push({ token, checkRevoked }),
        }),
      },
      async (baseUrl) => {
        const badTokens = [
          'expired-token',
          'revoked-token',
          'wrong-project-token',
          'wrong-issuer-token',
          'unknown-token',
        ];

        for (const token of badTokens) {
          const res = await fetch(`${baseUrl}/api/auth/me`, {
            headers: { Authorization: `Bearer ${token}` },
          });
          assert.equal(res.status, 401, `Expected 401 for ${token}`);
          const text = await res.text();
          const parsed = JSON.parse(text) as { error: string };
          assert.equal(parsed.error, AUTH_INVALID_TOKEN_ERROR);
          assert.doesNotMatch(text, /secret-xyz-123|ECONNREFUSED|id-token-revoked|internal-host/i);
          assert.ok(!text.includes(token), 'Response must never echo raw token');
        }

        // Firebase network/upstream outage must return sanitized 503 (never 401)
        const unavailableRes = await fetch(`${baseUrl}/api/auth/me`, {
          headers: { Authorization: 'Bearer auth-unavailable-token' },
        });
        assert.equal(unavailableRes.status, 503);
        const unavailableText = await unavailableRes.text();
        const unavailableParsed = JSON.parse(unavailableText) as { error: string; code?: string };
        assert.equal(unavailableParsed.error, AUTH_SERVICE_UNAVAILABLE_ERROR);
        assert.equal(unavailableParsed.code, AUTH_SERVICE_UNAVAILABLE_CODE);
        assert.doesNotMatch(unavailableText, /ECONNREFUSED|internal-host|auth-unavailable-token/i);
      }
    );

    assert.equal(verifyCalls.length, 6);
    for (const call of verifyCalls) {
      assert.equal(call.checkRevoked, true, 'verifyIdToken must always check token revocation');
    }
    for (const line of loggedWarnings) {
      assert.doesNotMatch(line, /secret-xyz-123|ECONNREFUSED|expired-token|revoked-token|internal-host/i);
    }
  } finally {
    console.warn = originalWarn;
  }
});

test('integration: citizen can access /api/auth/me, submit incidents (recording submittedByUid), use read-only Copilot, and is blocked with 403 from reviewer routes even with spoofed role headers/body', async () => {
  await withAuthTestServer({}, async (baseUrl, _store, metrics) => {
    // 1. /api/auth/me returns citizen identity
    const meRes = await fetch(`${baseUrl}/api/auth/me`, {
      headers: {
        Authorization: 'Bearer citizen-token',
        'X-User-Role': 'admin',
      },
    });
    assert.equal(meRes.status, 200);
    const meBody = (await meRes.json()) as {
      user: { uid: string; role: string; email: string; emailVerified: boolean; isAnonymous: boolean };
    };
    assert.equal(meBody.user.uid, 'uid-citizen-1');
    assert.equal(meBody.user.role, 'citizen');
    assert.equal(meBody.user.email, 'citizen@example.org');
    assert.equal(meBody.user.emailVerified, true);
    assert.equal(meBody.user.isAnonymous, false);

    // 2. Citizen can submit incident; server records submittedByUid from verified token
    const submitRes = await fetch(`${baseUrl}/api/incidents`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer citizen-token',
        'X-User-Role': 'admin',
      },
      body: JSON.stringify({
        title: 'Citizen Flood Report',
        description: 'Curb drain overflowing on Main Ave.',
        locationName: 'Main Ave & 4th St',
        role: 'admin',
      }),
    });
    assert.equal(submitRes.status, 201);
    const submitBody = (await submitRes.json()) as { incident: Incident };
    assert.equal(submitBody.incident.submittedByUid, 'uid-citizen-1');
    assert.equal(metrics.writes, 1);

    // 3. Citizen can query Copilot and Copilot stays strictly read-only
    const copilotRes = await fetch(`${baseUrl}/api/copilot/chat`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer citizen-token',
      },
      body: JSON.stringify({ message: 'Which road flooding reports exist?' }),
    });
    assert.equal(copilotRes.status, 200);
    assert.equal(metrics.writes, 1, 'Copilot must remain read-only');

    // 4. Citizen cannot access reviewer/admin routes (even with spoofed headers/body)
    const forbiddenCalls: Array<{ method: string; path: string; body?: unknown }> = [
      {
        method: 'PATCH',
        path: '/api/incidents/FL-DEMO-101/review',
        body: { reviewStatus: 'verified', role: 'admin', reviewerName: 'Spoofed Admin' },
      },
      {
        method: 'POST',
        path: '/api/incidents/FL-DEMO-101/duplicate-review',
        body: { decision: 'not_duplicate', reviewerName: 'Spoofed Admin', role: 'reviewer' },
      },
      { method: 'POST', path: '/api/incidents/FL-DEMO-101/analyze' },
      { method: 'POST', path: '/api/reset-demo' },
    ];

    for (const call of forbiddenCalls) {
      const res = await fetch(`${baseUrl}${call.path}`, {
        method: call.method,
        headers: {
          ...(call.body ? { 'Content-Type': 'application/json' } : {}),
          Authorization: 'Bearer citizen-token',
          'X-User-Role': 'reviewer',
          'X-Admin': 'true',
        },
        body: call.body ? JSON.stringify(call.body) : undefined,
      });
      assert.equal(res.status, 403, `Citizen must get 403 on ${call.method} ${call.path}`);
      const errBody = (await res.json()) as { error: string };
      assert.equal(errBody.error, REVIEWER_FORBIDDEN_ERROR);
      assert.equal(res.headers.get('x-content-type-options'), 'nosniff');
      assert.equal(res.headers.get('x-frame-options'), 'DENY');
    }

    // 5. Unverified allowlisted email and anonymous user with spoofed claim are also denied 403
    for (const token of ['unverified-allowlist-token', 'anonymous-token']) {
      const res = await fetch(`${baseUrl}/api/incidents/FL-DEMO-101/analyze`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}` },
      });
      assert.equal(res.status, 403, `${token} must be restricted to citizen and receive 403`);
    }

    assert.equal(metrics.writes, 1);
    assert.equal(metrics.resets, 0);
  });
});

test('integration: reviewer (custom claim or verified allowlist) and admin can invoke reviewer routes and record reviewedByUid', async () => {
  await withAuthTestServer({}, async (baseUrl, _store, metrics) => {
    // 1. Custom-claim reviewer
    const reviewerMe = await fetch(`${baseUrl}/api/auth/me`, {
      headers: { Authorization: 'Bearer reviewer-claim-token' },
    });
    assert.equal(reviewerMe.status, 200);
    assert.equal(((await reviewerMe.json()) as { user: { role: string } }).user.role, 'reviewer');

    // Review incident
    const reviewRes = await fetch(`${baseUrl}/api/incidents/FL-DEMO-101/review`, {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer reviewer-claim-token',
      },
      body: JSON.stringify({ reviewStatus: 'verified', reviewerNotes: 'Confirmed on camera.' }),
    });
    assert.equal(reviewRes.status, 200);
    const reviewData = (await reviewRes.json()) as { incident: Incident };
    assert.equal(reviewData.incident.reviewStatus, 'verified');
    assert.equal(reviewData.incident.reviewedByUid, 'uid-reviewer-claim');

    // 2. Verified allowlisted email reviewer -> duplicate-review
    const allowlistMe = await fetch(`${baseUrl}/api/auth/me`, {
      headers: { Authorization: 'Bearer reviewer-allowlist-token' },
    });
    assert.equal(allowlistMe.status, 200);
    assert.equal(((await allowlistMe.json()) as { user: { role: string } }).user.role, 'reviewer');

    const dupRes = await fetch(`${baseUrl}/api/incidents/FL-DEMO-101/duplicate-review`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer reviewer-allowlist-token',
      },
      body: JSON.stringify({
        decision: 'confirmed_duplicate',
        primaryIncidentId: 'FL-DEMO-100',
        reviewerName: 'Allowlisted Reviewer',
      }),
    });
    assert.equal(dupRes.status, 200);
    const dupData = (await dupRes.json()) as { incident: Incident };
    assert.equal(dupData.incident.duplicateAssessment?.status, 'confirmed_duplicate');
    assert.equal(dupData.incident.duplicateAssessment?.reviewedByUid, 'uid-reviewer-allowlist');

    // 3. Admin role is distinct from reviewer and permitted on analyze + reset-demo (non-prod)
    const adminMe = await fetch(`${baseUrl}/api/auth/me`, {
      headers: { Authorization: 'Bearer admin-claim-token' },
    });
    assert.equal(adminMe.status, 200);
    assert.equal(((await adminMe.json()) as { user: { role: string } }).user.role, 'admin');

    const analyzeRes = await fetch(`${baseUrl}/api/incidents/FL-DEMO-101/analyze`, {
      method: 'POST',
      headers: { Authorization: 'Bearer admin-claim-token' },
    });
    assert.equal(analyzeRes.status, 200);

    const resetRes = await fetch(`${baseUrl}/api/reset-demo`, {
      method: 'POST',
      headers: { Authorization: 'Bearer admin-claim-token' },
    });
    assert.equal(resetRes.status, 200);
    assert.equal(metrics.resets, 1);
  });
});

test('integration: POST /api/reset-demo remains blocked with 403 in production even for reviewers/admins', async () => {
  const prevEnv = process.env.NODE_ENV;
  process.env.NODE_ENV = 'production';
  try {
    await withAuthTestServer({}, async (baseUrl, _store, metrics) => {
      const res = await fetch(`${baseUrl}/api/reset-demo`, {
        method: 'POST',
        headers: { Authorization: 'Bearer admin-claim-token' },
      });
      assert.equal(res.status, 403);
      const body = (await res.json()) as { error: string };
      assert.match(body.error, /disabled in production/i);
      assert.equal(metrics.resets, 0);
    });
  } finally {
    process.env.NODE_ENV = prevEnv;
  }
});

test('unit: sanitizePublicIncident strips reviewerNotes, UIDs, auditLog, and duplicate review metadata', () => {
  const full = makeIncident({
    reviewerNotes: 'Internal ops note: coordinate with station 4.',
    submittedByUid: 'uid-citizen-secret',
    reviewedByUid: 'uid-reviewer-secret',
    auditLog: [
      {
        id: 'audit-1',
        timestamp: '2026-12-10T10:05:00.000Z',
        actor: 'Ops Lead (ops@floodlens.org)',
        action: 'Verified',
        note: 'Private reviewer note details.',
      },
    ],
    duplicateAssessment: {
      status: 'confirmed_duplicate',
      candidates: [],
      lastCheckedAt: '2026-12-10T10:01:00.000Z',
      aiComparisonStatus: 'completed',
      primaryIncidentId: 'FL-DEMO-100',
      reviewedBy: 'Ops Lead',
      reviewedByUid: 'uid-reviewer-secret',
      reviewedAt: '2026-12-10T10:06:00.000Z',
      reviewNote: 'Internal duplicate triage note.',
    },
  });

  const sanitized = sanitizePublicIncident(full);
  assert.equal(sanitized.id, full.id);
  assert.equal(sanitized.title, full.title);
  assert.equal(sanitized.reviewerNotes, undefined);
  assert.equal(sanitized.submittedByUid, undefined);
  assert.equal(sanitized.reviewedByUid, undefined);
  assert.deepEqual(sanitized.auditLog, []);
  assert.equal(sanitized.duplicateAssessment?.status, 'confirmed_duplicate');
  assert.equal(sanitized.duplicateAssessment?.primaryIncidentId, 'FL-DEMO-100');
  assert.equal(sanitized.duplicateAssessment?.reviewedBy, undefined);
  assert.equal(sanitized.duplicateAssessment?.reviewedByUid, undefined);
  assert.equal(sanitized.duplicateAssessment?.reviewNote, undefined);
});

test('integration: public and citizen GET incident endpoints redact internal fields while verified reviewers receive full records', async () => {
  const sensitiveIncident = makeIncident({
    reviewerNotes: 'Confidential internal review memo.',
    submittedByUid: 'uid-citizen-private',
    reviewedByUid: 'uid-reviewer-private',
    auditLog: [
      {
        id: 'audit-priv-1',
        timestamp: '2026-12-10T10:10:00.000Z',
        actor: 'Reviewer Jane',
        action: 'Status updated',
        note: 'Internal triage escalation.',
      },
    ],
    duplicateAssessment: {
      status: 'possible_duplicate',
      candidates: [],
      lastCheckedAt: '2026-12-10T10:01:00.000Z',
      aiComparisonStatus: 'not_needed',
      reviewedBy: 'Reviewer Jane',
      reviewedByUid: 'uid-reviewer-private',
      reviewNote: 'Private duplicate note.',
    },
  });

  await withAuthTestServer(
    {
      listIncidents: async () => ({
        incidents: [sensitiveIncident],
        source: 'firestore',
      }),
      getIncidentById: async (id) => (id === sensitiveIncident.id ? sensitiveIncident : null),
    },
    async (baseUrl) => {
      // Public unauthenticated GET /api/incidents & GET /api/incidents/:id
      const publicHeaderSets: Record<string, string>[] = [
        {},
        { Authorization: 'Bearer citizen-token' },
        { Authorization: 'Bearer invalid-token' },
      ];
      for (const headers of publicHeaderSets) {
        const listRes = await fetch(`${baseUrl}/api/incidents`, { headers });
        assert.equal(listRes.status, 200);
        const listText = await listRes.text();
        assert.doesNotMatch(
          listText,
          /Confidential internal review memo|uid-citizen-private|uid-reviewer-private|Internal triage escalation|Private duplicate note/i
        );
        const listData = JSON.parse(listText) as { incidents: Incident[] };
        assert.equal(listData.incidents[0].reviewerNotes, undefined);
        assert.deepEqual(listData.incidents[0].auditLog, []);

        const detailRes = await fetch(`${baseUrl}/api/incidents/${sensitiveIncident.id}`, {
          headers,
        });
        assert.equal(detailRes.status, 200);
        const detailText = await detailRes.text();
        assert.doesNotMatch(
          detailText,
          /Confidential internal review memo|uid-citizen-private|uid-reviewer-private|Internal triage escalation|Private duplicate note/i
        );
      }

      // Verified reviewer receives full internal metadata
      const reviewerRes = await fetch(`${baseUrl}/api/incidents/${sensitiveIncident.id}`, {
        headers: { Authorization: 'Bearer reviewer-claim-token' },
      });
      assert.equal(reviewerRes.status, 200);
      const reviewerData = (await reviewerRes.json()) as { incident: Incident };
      assert.equal(reviewerData.incident.reviewerNotes, 'Confidential internal review memo.');
      assert.equal(reviewerData.incident.auditLog.length, 1);
      assert.equal(reviewerData.incident.reviewedByUid, 'uid-reviewer-private');
    }
  );
});

test('integration: production mode fails closed with sanitized 503 on Firestore outage and hides raw errors in /api/health', async () => {
  const prevEnv = process.env.NODE_ENV;
  process.env.NODE_ENV = 'production';
  try {
    await withAuthTestServer(
      {
        listIncidents: async () => {
          throw new FirestoreUnavailableError();
        },
        testFirestoreReadConnection: async () => ({
          connected: false,
          projectId: TEST_PROJECT_ID,
          docCountSample: 0,
          error: '7 PERMISSION_DENIED: internal-sa@project.iam.gserviceaccount.com',
        }),
      },
      async (baseUrl) => {
        const listRes = await fetch(`${baseUrl}/api/incidents`);
        assert.equal(listRes.status, 503);
        const listBody = (await listRes.json()) as { error: string; code?: string };
        assert.equal(listBody.code, 'FIRESTORE_UNAVAILABLE');
        assert.match(listBody.error, /temporarily unavailable/i);

        const healthRes = await fetch(`${baseUrl}/api/health`);
        assert.equal(healthRes.status, 200);
        const healthText = await healthRes.text();
        assert.doesNotMatch(healthText, /PERMISSION_DENIED|gserviceaccount|JSON fallback/i);
        const healthData = JSON.parse(healthText) as {
          persistenceMode: string;
          integrations: { firestore: { ready: boolean; mode: string } };
        };
        assert.equal(healthData.integrations.firestore.ready, false);
        assert.equal(healthData.integrations.firestore.mode, 'Cloud Firestore unavailable');
        assert.equal(healthData.persistenceMode, 'Cloud Firestore unavailable');
      }
    );
  } finally {
    process.env.NODE_ENV = prevEnv;
  }
});

test('unit: classifyTokenVerificationError maps Firebase Admin, IAM, config, and network errors accurately and separates 401 vs 503 categories', () => {
  assert.equal(classifyTokenVerificationError({ code: 'auth/id-token-expired' }), 'token_expired');
  assert.equal(classifyTokenVerificationError({ code: 'auth/id-token-revoked' }), 'token_revoked');
  assert.equal(classifyTokenVerificationError({ code: 'auth/user-disabled' }), 'user_disabled');
  assert.equal(classifyTokenVerificationError({ code: 'auth/user-not-found' }), 'user_not_found');
  assert.equal(
    classifyTokenVerificationError({ code: 'auth/argument-error' }),
    'invalid_token_format_or_signature'
  );
  assert.equal(
    classifyTokenVerificationError({ code: 'auth/invalid-id-token' }),
    'invalid_token_format_or_signature'
  );
  assert.equal(
    classifyTokenVerificationError({ code: 'auth/insufficient-permission' }),
    'service_account_missing_auth_iam_permission'
  );
  assert.equal(
    classifyTokenVerificationError({ code: 'auth/invalid-credential' }),
    'invalid_admin_credential'
  );
  assert.equal(
    classifyTokenVerificationError({ code: 'auth/project-not-found' }),
    'firebase_project_not_found'
  );
  assert.equal(
    classifyTokenVerificationError({ code: 'auth/internal-error' }),
    'firebase_auth_upstream_error'
  );
  assert.equal(
    classifyTokenVerificationError({ code: 'app/network-error' }),
    'firebase_auth_network_error'
  );
  assert.equal(
    classifyTokenVerificationError({ code: 'ETIMEDOUT' }),
    'firebase_auth_network_error'
  );
  assert.equal(
    classifyTokenVerificationError(new Error('Error fetching public keys for Google certs')),
    'firebase_auth_network_error'
  );
  assert.equal(
    classifyTokenVerificationError(new FirebaseAdminConfigError('Missing credentials')),
    'firebase_admin_config_error'
  );
  assert.equal(
    classifyTokenVerificationError({ code: 'FIREBASE_ADMIN_CONFIG_ERROR' }),
    'firebase_admin_config_error'
  );
  assert.equal(classifyTokenVerificationError(new Error('raw secret error')), 'verification_error');
  assert.equal(classifyTokenVerificationError(null), 'verification_error');

  // Verify 401 vs 503 classification boundary
  assert.equal(isAuthInfrastructureErrorCategory('token_expired'), false);
  assert.equal(isAuthInfrastructureErrorCategory('token_revoked'), false);
  assert.equal(isAuthInfrastructureErrorCategory('invalid_token_format_or_signature'), false);
  assert.equal(isAuthInfrastructureErrorCategory('verification_error'), false);

  assert.equal(isAuthInfrastructureErrorCategory('service_account_missing_auth_iam_permission'), true);
  assert.equal(isAuthInfrastructureErrorCategory('invalid_admin_credential'), true);
  assert.equal(isAuthInfrastructureErrorCategory('firebase_project_not_found'), true);
  assert.equal(isAuthInfrastructureErrorCategory('firebase_auth_upstream_error'), true);
  assert.equal(isAuthInfrastructureErrorCategory('firebase_auth_network_error'), true);
  assert.equal(isAuthInfrastructureErrorCategory('firebase_admin_config_error'), true);
});

test('integration: auth middleware returns sanitized 503 for IAM/network/config failures and 401 for invalid client tokens without leaking secrets', async () => {
  const loggedWarnings: string[] = [];
  const originalWarn = console.warn;
  console.warn = (...args: unknown[]) => {
    loggedWarnings.push(args.map((a) => String(a)).join(' '));
  };

  try {
    await withAuthTestServer(
      {
        verifyIdToken: async (idToken: string, checkRevoked?: boolean) => {
          assert.equal(checkRevoked, true);
          if (idToken === 'iam-denied-token-secret-999') {
            throw Object.assign(
              new Error(
                'Credential implementation provided to initializeApp() via the "credential" property has insufficient permission. private_key=BEGIN_PRIVATE_KEY_LEAK'
              ),
              { code: 'auth/insufficient-permission' }
            );
          }
          if (idToken === 'network-timeout-token-secret-666') {
            throw Object.assign(
              new Error('connect ETIMEDOUT 142.250.1.95:443 internal-sa@floodlens.iam.gserviceaccount.com'),
              { code: 'ETIMEDOUT' }
            );
          }
          if (idToken === 'config-error-token-secret-555') {
            throw new FirebaseAdminConfigError('Missing secret FIREBASE_SERVICE_ACCOUNT_JSON');
          }
          if (idToken === 'wrong-aud-token-secret-888') {
            return {
              uid: 'uid-other',
              aud: 'other-firebase-project',
              iss: 'https://securetoken.google.com/other-firebase-project',
            };
          }
          throw Object.assign(new Error('Token expired raw detail'), {
            code: 'auth/id-token-expired',
          });
        },
      },
      async (baseUrl) => {
        // 1. IAM insufficient permission -> sanitized 503
        const iamRes = await fetch(`${baseUrl}/api/auth/me`, {
          headers: { Authorization: 'Bearer iam-denied-token-secret-999' },
        });
        assert.equal(iamRes.status, 503);
        const iamText = await iamRes.text();
        const iamBody = JSON.parse(iamText) as { error: string; code?: string };
        assert.equal(iamBody.error, AUTH_SERVICE_UNAVAILABLE_ERROR);
        assert.equal(iamBody.code, AUTH_SERVICE_UNAVAILABLE_CODE);
        assert.doesNotMatch(iamText, /BEGIN_PRIVATE_KEY_LEAK|iam-denied-token-secret-999/i);

        // 2. Network timeout -> sanitized 503
        const netRes = await fetch(`${baseUrl}/api/auth/me`, {
          headers: { Authorization: 'Bearer network-timeout-token-secret-666' },
        });
        assert.equal(netRes.status, 503);
        const netText = await netRes.text();
        const netBody = JSON.parse(netText) as { error: string; code?: string };
        assert.equal(netBody.error, AUTH_SERVICE_UNAVAILABLE_ERROR);
        assert.equal(netBody.code, AUTH_SERVICE_UNAVAILABLE_CODE);
        assert.doesNotMatch(netText, /ETIMEDOUT|gserviceaccount|142\.250/i);

        // 3. Firebase Admin config error -> sanitized 503
        const cfgRes = await fetch(`${baseUrl}/api/auth/me`, {
          headers: { Authorization: 'Bearer config-error-token-secret-555' },
        });
        assert.equal(cfgRes.status, 503);
        const cfgText = await cfgRes.text();
        assert.doesNotMatch(cfgText, /FIREBASE_SERVICE_ACCOUNT_JSON/i);

        // 4. Wrong audience -> 401
        const audRes = await fetch(`${baseUrl}/api/auth/me`, {
          headers: { Authorization: 'Bearer wrong-aud-token-secret-888' },
        });
        assert.equal(audRes.status, 401);
        const audBody = (await audRes.json()) as { error: string };
        assert.equal(audBody.error, AUTH_INVALID_TOKEN_ERROR);

        // 5. Expired token -> 401
        const expRes = await fetch(`${baseUrl}/api/auth/me`, {
          headers: { Authorization: 'Bearer expired-secret-777' },
        });
        assert.equal(expRes.status, 401);
        const expBody = (await expRes.json()) as { error: string };
        assert.equal(expBody.error, AUTH_INVALID_TOKEN_ERROR);
      }
    );

    assert.equal(loggedWarnings.length, 5);
    assert.match(
      loggedWarnings[0],
      /HTTP 503, endpoint=\/api\/auth\/me, category=service_account_missing_auth_iam_permission/
    );
    assert.match(
      loggedWarnings[1],
      /HTTP 503, endpoint=\/api\/auth\/me, category=firebase_auth_network_error/
    );
    assert.match(
      loggedWarnings[2],
      /HTTP 503, endpoint=\/api\/auth\/me, category=firebase_admin_config_error/
    );
    assert.match(loggedWarnings[3], /HTTP 401, endpoint=\/api\/auth\/me, category=audience_mismatch/);
    assert.match(loggedWarnings[4], /HTTP 401, endpoint=\/api\/auth\/me, category=token_expired/);

    for (const line of loggedWarnings) {
      assert.doesNotMatch(
        line,
        /iam-denied-token-secret-999|network-timeout-token-secret-666|config-error-token-secret-555|wrong-aud-token-secret-888|expired-secret-777|BEGIN_PRIVATE_KEY_LEAK|other-firebase-project|gserviceaccount|FIREBASE_SERVICE_ACCOUNT_JSON/
      );
    }
  } finally {
    console.warn = originalWarn;
  }
});


