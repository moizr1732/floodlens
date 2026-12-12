import assert from 'node:assert/strict';
import type { AddressInfo } from 'node:net';
import test from 'node:test';
import { createApiApp, type ServerDependencies } from '../server.ts';
import {
  AUTH_INVALID_TOKEN_ERROR,
  AUTH_REQUIRED_ERROR,
  extractBearerToken,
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

test('integration: expired, revoked, wrong-project, wrong-issuer, and unavailable verifier tokens fail closed with sanitized 401 and checkRevoked=true', async () => {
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
          'auth-unavailable-token',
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
      }
    );

    assert.equal(verifyCalls.length, 6);
    for (const call of verifyCalls) {
      assert.equal(call.checkRevoked, true, 'verifyIdToken must always check token revocation');
    }
    for (const line of loggedWarnings) {
      assert.doesNotMatch(line, /secret-xyz-123|ECONNREFUSED|expired-token|revoked-token/i);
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
