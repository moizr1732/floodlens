import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import type { AddressInfo } from 'node:net';
import path from 'node:path';
import test from 'node:test';
import vercelApp from '../api/index.ts';
import { createApiApp } from '../server.ts';
import {
  EXPECTED_FIREBASE_PROJECT_ID,
  FirebaseAdminConfigError,
  isVercelRuntime,
  parseFirebaseServiceAccountJson,
  resetFirebaseAdminCacheForTests,
  resolveFirebaseAdminInitConfig,
  resolveFirebaseProjectId,
} from './firebaseAdmin.ts';
import {
  FirestoreUnavailableError,
  getIncidentById,
  isStrictFirestoreEnvironment,
  listIncidents,
} from './incidentRepository.ts';
import { resolveTrustProxySetting } from './rateLimiter.ts';
import type { Incident } from '../src/types/incident.ts';

const SYNTHETIC_PRIVATE_KEY = [
  '-----BEGIN PRIVATE KEY-----',
  'MIIEvQIBADANBgkqhkiG9w0BAQEFAASCBKcwggSjAgEAAoIBAQSyntheticTestKey',
  '-----END PRIVATE KEY-----',
].join('\\n');

function makeSyntheticServiceAccountJson(overrides: Record<string, unknown> = {}): string {
  return JSON.stringify({
    type: 'service_account',
    project_id: EXPECTED_FIREBASE_PROJECT_ID,
    private_key_id: 'synthetic-key-id-000',
    private_key: SYNTHETIC_PRIVATE_KEY,
    client_email: 'firebase-adminsdk-test@floodlens-ea119.iam.gserviceaccount.com',
    client_id: '000000000000000000000',
    ...overrides,
  });
}

test('unit: parseFirebaseServiceAccountJson parses valid JSON, normalizes newlines, and validates floodlens-ea119', () => {
  const parsed = parseFirebaseServiceAccountJson(makeSyntheticServiceAccountJson());
  assert.equal(parsed.projectId, EXPECTED_FIREBASE_PROJECT_ID);
  assert.equal(
    parsed.clientEmail,
    'firebase-adminsdk-test@floodlens-ea119.iam.gserviceaccount.com'
  );
  assert.ok(parsed.privateKey.includes('\n-----END PRIVATE KEY-----'));
  assert.ok(!parsed.privateKey.includes('\\n'));
});

test('unit: parseFirebaseServiceAccountJson fails closed on malformed, incomplete, or mismatched credentials without leaking secret content', () => {
  const secretMarker = 'SUPER_SECRET_KEY_MATERIAL_999';
  const invalidPayloads = [
    '',
    '   ',
    `{"broken": "${secretMarker}"`,
    '[]',
    '"just-a-string"',
    makeSyntheticServiceAccountJson({ project_id: '' }),
    makeSyntheticServiceAccountJson({ client_email: 'not-an-email' }),
    makeSyntheticServiceAccountJson({ private_key: `not-a-pem-${secretMarker}` }),
    makeSyntheticServiceAccountJson({ project_id: 'other-firebase-project' }),
  ];

  for (const payload of invalidPayloads) {
    assert.throws(
      () => parseFirebaseServiceAccountJson(payload),
      (err: unknown) => {
        assert.ok(err instanceof FirebaseAdminConfigError);
        assert.equal(err.statusCode, 503);
        assert.ok(
          !err.message.includes(secretMarker),
          'Error message must never echo raw secret content'
        );
        return true;
      }
    );
  }
});

test('unit: resolveFirebaseProjectId and resolveFirebaseAdminInitConfig support service account on Vercel, preserve ADC locally, and fail closed when missing on Vercel', () => {
  // Project ID defaults to floodlens-ea119 and rejects unexpected project IDs
  assert.equal(resolveFirebaseProjectId({}), EXPECTED_FIREBASE_PROJECT_ID);
  assert.equal(
    resolveFirebaseProjectId({ FIREBASE_PROJECT_ID: 'floodlens-ea119' }),
    EXPECTED_FIREBASE_PROJECT_ID
  );
  assert.throws(
    () => resolveFirebaseProjectId({ FIREBASE_PROJECT_ID: 'wrong-project' }),
    FirebaseAdminConfigError
  );

  // Local / Google Cloud Run without FIREBASE_SERVICE_ACCOUNT_JSON preserves ADC
  const adcConfig = resolveFirebaseAdminInitConfig({
    FIREBASE_PROJECT_ID: 'floodlens-ea119',
    K_SERVICE: 'floodlens-cloud-run',
  });
  assert.deepEqual(adcConfig, {
    mode: 'adc',
    projectId: EXPECTED_FIREBASE_PROJECT_ID,
  });

  // Vercel with FIREBASE_SERVICE_ACCOUNT_JSON resolves to service_account mode
  const vercelConfig = resolveFirebaseAdminInitConfig({
    VERCEL: '1',
    VERCEL_ENV: 'production',
    FIREBASE_PROJECT_ID: 'floodlens-ea119',
    FIREBASE_SERVICE_ACCOUNT_JSON: makeSyntheticServiceAccountJson(),
  });
  assert.equal(vercelConfig.mode, 'service_account');
  assert.equal(vercelConfig.projectId, EXPECTED_FIREBASE_PROJECT_ID);

  // Vercel without FIREBASE_SERVICE_ACCOUNT_JSON fails closed
  assert.equal(isVercelRuntime({ VERCEL: '1' }), true);
  assert.equal(isVercelRuntime({}), false);
  assert.throws(
    () =>
      resolveFirebaseAdminInitConfig({
        VERCEL: '1',
        VERCEL_ENV: 'production',
        FIREBASE_PROJECT_ID: 'floodlens-ea119',
      }),
    FirebaseAdminConfigError
  );
});

test('unit: resolveTrustProxySetting trusts 1 bounded hop on Vercel and never returns boolean true', () => {
  assert.equal(resolveTrustProxySetting({ VERCEL: '1' }), 1);
  assert.equal(resolveTrustProxySetting({}), false);
});

test('integration: Vercel entry point api/index.ts exports Express app cleanly, preserves auth/security, and blocks reset-demo under VERCEL_ENV=production', async () => {
  assert.equal(typeof vercelApp, 'function');

  const server = await new Promise<import('node:http').Server>((resolve) => {
    const s = vercelApp.listen(0, '127.0.0.1', () => resolve(s));
  });

  try {
    const { port } = server.address() as AddressInfo;
    const baseUrl = `http://127.0.0.1:${port}`;

    // Protected routes via Vercel Express entry point fail closed with 401 and security headers
    for (const reqSpec of [
      { method: 'GET', path: '/api/auth/me' },
      { method: 'POST', path: '/api/incidents' },
      { method: 'POST', path: '/api/copilot/chat' },
      { method: 'PATCH', path: '/api/incidents/FL-DEMO-101/review' },
      { method: 'POST', path: '/api/incidents/FL-DEMO-101/analyze' },
    ]) {
      const authRes = await fetch(`${baseUrl}${reqSpec.path}`, {
        method: reqSpec.method,
        headers: reqSpec.method !== 'GET' ? { 'Content-Type': 'application/json' } : undefined,
        body: reqSpec.method !== 'GET' ? JSON.stringify({}) : undefined,
      });
      assert.equal(authRes.status, 401, `${reqSpec.method} ${reqSpec.path} should return 401`);
      assert.equal(authRes.headers.get('x-content-type-options'), 'nosniff');
      assert.equal(authRes.headers.get('x-frame-options'), 'DENY');
      assert.equal(authRes.headers.get('x-powered-by'), null);
    }

    // Non-API route is not served via express.static() from the serverless function
    const rootRes = await fetch(`${baseUrl}/`);
    assert.equal(rootRes.status, 404);
  } finally {
    await new Promise<void>((resolve, reject) => {
      server.close((err) => (err ? reject(err) : resolve()));
    });
  }

  // VERCEL_ENV=production blocks POST /api/reset-demo even when NODE_ENV is not production
  const prevNodeEnv = process.env.NODE_ENV;
  const prevVercelEnv = process.env.VERCEL_ENV;
  const prevVercel = process.env.VERCEL;
  process.env.NODE_ENV = 'development';
  process.env.VERCEL_ENV = 'production';
  process.env.VERCEL = '1';

  const app = createApiApp({
    testFirestoreReadConnection: async () => ({
      connected: true,
      projectId: EXPECTED_FIREBASE_PROJECT_ID,
      docCountSample: 1,
    }),
    isGeminiConfigured: () => true,
  });
  const prodServer = await new Promise<import('node:http').Server>((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });

  try {
    const { port } = prodServer.address() as AddressInfo;
    const baseUrl = `http://127.0.0.1:${port}`;

    const resetRes = await fetch(`${baseUrl}/api/reset-demo`, { method: 'POST' });
    assert.equal(resetRes.status, 403);

    const httpsHealthRes = await fetch(`${baseUrl}/api/health`, {
      headers: { 'X-Forwarded-Proto': 'https' },
    });
    assert.equal(httpsHealthRes.status, 200);
    assert.equal(
      httpsHealthRes.headers.get('strict-transport-security'),
      'max-age=31536000; includeSubDomains'
    );
  } finally {
    await new Promise<void>((resolve, reject) => {
      prodServer.close((err) => (err ? reject(err) : resolve()));
    });
    if (prevNodeEnv === undefined) delete process.env.NODE_ENV;
    else process.env.NODE_ENV = prevNodeEnv;
    if (prevVercelEnv === undefined) delete process.env.VERCEL_ENV;
    else process.env.VERCEL_ENV = prevVercelEnv;
    if (prevVercel === undefined) delete process.env.VERCEL;
    else process.env.VERCEL = prevVercel;
  }
});

test('config: vercel.json, package.json, .env.example, and frontend client satisfy single-domain Vercel deployment contract', () => {
  const vercelJsonPath = path.resolve(process.cwd(), 'vercel.json');
  const raw = fs.readFileSync(vercelJsonPath, 'utf8');
  const config = JSON.parse(raw) as {
    buildCommand?: string;
    outputDirectory?: string;
    functions?: Record<string, { maxDuration?: number; includeFiles?: string }>;
    rewrites?: Array<{ source: string; destination: string }>;
    headers?: Array<{ source: string; headers: Array<{ key: string; value: string }> }>;
  };

  assert.equal(config.buildCommand, 'npm run build');
  assert.equal(config.outputDirectory, 'dist');
  assert.equal(config.functions?.['api/index.ts']?.includeFiles, 'src/assets/images/**');
  assert.ok((config.functions?.['api/index.ts']?.maxDuration ?? 0) >= 30);

  assert.ok(Array.isArray(config.rewrites) && config.rewrites.length >= 2);
  assert.equal(config.rewrites[0].source, '/api/(.*)');
  assert.equal(config.rewrites[0].destination, '/api');
  assert.equal(config.rewrites[1].destination, '/index.html');
  assert.ok(
    config.rewrites[1].source.includes('(?!api'),
    'SPA catch-all rewrite must exclude /api routes'
  );

  // Confirm package.json pins Node 22.x and tsconfig.json allows safe TS emit rewriting .ts -> .js
  const pkg = JSON.parse(
    fs.readFileSync(path.resolve(process.cwd(), 'package.json'), 'utf8')
  ) as { engines?: { node?: string } };
  assert.equal(pkg.engines?.node, '22.x');

  const tsconfig = JSON.parse(
    fs.readFileSync(path.resolve(process.cwd(), 'tsconfig.json'), 'utf8')
  ) as { compilerOptions?: { rewriteRelativeImportExtensions?: boolean } };
  assert.equal(tsconfig.compilerOptions?.rewriteRelativeImportExtensions, true);

  // Confirm .env.example lists all 8 required placeholders with no secret values
  const envExample = fs.readFileSync(path.resolve(process.cwd(), '.env.example'), 'utf8');
  for (const key of [
    'GEMINI_KEY_API=',
    'FIREBASE_PROJECT_ID=floodlens-ea119',
    'FIREBASE_SERVICE_ACCOUNT_JSON=',
    'REVIEWER_ALLOWLIST_EMAILS=',
    'VITE_FIREBASE_API_KEY=',
    'VITE_FIREBASE_AUTH_DOMAIN=',
    'VITE_FIREBASE_PROJECT_ID=floodlens-ea119',
    'VITE_FIREBASE_APP_ID=',
  ]) {
    assert.ok(envExample.includes(key), `.env.example must contain ${key}`);
  }
  assert.doesNotMatch(envExample, /AIza|BEGIN PRIVATE KEY/i);

  // Confirm frontend API client uses relative same-origin /api routes and never references server secrets
  const incidentApiSource = fs.readFileSync(
    path.resolve(process.cwd(), 'src/services/incidentApi.ts'),
    'utf8'
  );
  assert.ok(incidentApiSource.includes("'/api/incidents'"));
  assert.ok(incidentApiSource.includes("'/api/auth/me'"));
  assert.ok(incidentApiSource.includes("'/api/copilot/chat'"));
  assert.ok(!/https?:\/\/[^\s'"]+\/api\//.test(incidentApiSource));
  assert.ok(!incidentApiSource.includes('GEMINI_KEY_API'));
  assert.ok(!incidentApiSource.includes('FIREBASE_SERVICE_ACCOUNT_JSON'));
});

function createFailingFirestoreDb(errorMessage = '7 PERMISSION_DENIED: Firestore unavailable'): ReturnType<typeof import('./firebaseAdmin.ts').getFirestoreDb> {
  return {
    collection: () => ({
      orderBy: () => ({
        limit: () => ({
          get: async () => {
            throw new Error(errorMessage);
          },
        }),
      }),
      doc: () => ({
        get: async () => {
          throw new Error(errorMessage);
        },
      }),
    }),
  } as unknown as ReturnType<typeof import('./firebaseAdmin.ts').getFirestoreDb>;
}

async function withEnvOverrides(
  overrides: Record<string, string | undefined>,
  fn: () => Promise<void>
): Promise<void> {
  const previous: Record<string, string | undefined> = {};
  for (const key of Object.keys(overrides)) {
    previous[key] = process.env[key];
    const nextVal = overrides[key];
    if (nextVal === undefined) {
      delete process.env[key];
    } else {
      process.env[key] = nextVal;
    }
  }
  try {
    await fn();
  } finally {
    for (const [key, prevVal] of Object.entries(previous)) {
      if (prevVal === undefined) {
        delete process.env[key];
      } else {
        process.env[key] = prevVal;
      }
    }
    resetFirebaseAdminCacheForTests();
  }
}

test('regression: Vercel Preview with missing Firebase credentials fails closed with sanitized 503 and hides raw errors in /api/health', async () => {
  await withEnvOverrides(
    {
      VERCEL: '1',
      VERCEL_ENV: 'preview',
      NODE_ENV: 'development',
      FIREBASE_PROJECT_ID: EXPECTED_FIREBASE_PROJECT_ID,
      FIREBASE_SERVICE_ACCOUNT_JSON: undefined,
      GOOGLE_APPLICATION_CREDENTIALS: undefined,
    },
    async () => {
      assert.equal(isStrictFirestoreEnvironment(), true);
      resetFirebaseAdminCacheForTests();

      await assert.rejects(() => listIncidents(), FirestoreUnavailableError);
      await assert.rejects(() => getIncidentById('FL-DEMO-101'), FirestoreUnavailableError);

      const app = createApiApp({
        listIncidents: () => listIncidents(),
        getIncidentById: (id) => getIncidentById(id),
        testFirestoreReadConnection: async () => ({
          connected: false,
          projectId: EXPECTED_FIREBASE_PROJECT_ID,
          docCountSample: 0,
          error: 'Missing required FIREBASE_SERVICE_ACCOUNT_JSON secret for Vercel runtime.',
        }),
        isGeminiConfigured: () => true,
      });

      const server = await new Promise<import('node:http').Server>((resolve) => {
        const s = app.listen(0, '127.0.0.1', () => resolve(s));
      });
      try {
        const { port } = server.address() as AddressInfo;
        const baseUrl = `http://127.0.0.1:${port}`;

        const listRes = await fetch(`${baseUrl}/api/incidents`);
        assert.equal(listRes.status, 503);
        const listBody = (await listRes.json()) as { error: string; code: string };
        assert.equal(listBody.code, 'FIRESTORE_UNAVAILABLE');
        assert.match(listBody.error, /temporarily unavailable/i);

        const healthRes = await fetch(`${baseUrl}/api/health`);
        assert.equal(healthRes.status, 200);
        const healthText = await healthRes.text();
        assert.doesNotMatch(healthText, /FIREBASE_SERVICE_ACCOUNT_JSON|JSON fallback/i);
        const healthBody = JSON.parse(healthText) as {
          persistenceMode: string;
          integrations: { firestore: { ready: boolean; mode: string } };
        };
        assert.equal(healthBody.persistenceMode, 'Cloud Firestore unavailable');
        assert.equal(healthBody.integrations.firestore.ready, false);
        assert.equal(healthBody.integrations.firestore.mode, 'Cloud Firestore unavailable');
      } finally {
        await new Promise<void>((resolve, reject) => {
          server.close((err) => (err ? reject(err) : resolve()));
        });
      }
    }
  );
});

test('regression: Vercel Preview with Firestore unavailable disables /tmp fallback and returns sanitized 503', async () => {
  const previewEnv = {
    VERCEL: '1',
    VERCEL_ENV: 'preview',
    NODE_ENV: 'development',
  };
  const failingDb = createFailingFirestoreDb('14 UNAVAILABLE: internal-firestore-endpoint:443');

  assert.equal(isStrictFirestoreEnvironment(previewEnv), true);
  await assert.rejects(
    () => listIncidents({ getDb: () => failingDb, env: previewEnv }),
    FirestoreUnavailableError
  );
  await assert.rejects(
    () => getIncidentById('FL-DEMO-101', { getDb: () => failingDb, env: previewEnv }),
    FirestoreUnavailableError
  );

  const app = createApiApp({
    listIncidents: () => listIncidents({ getDb: () => failingDb, env: previewEnv }),
    getIncidentById: (id) => getIncidentById(id, { getDb: () => failingDb, env: previewEnv }),
  });
  const server = await new Promise<import('node:http').Server>((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });
  try {
    const { port } = server.address() as AddressInfo;
    const baseUrl = `http://127.0.0.1:${port}`;

    for (const urlPath of ['/api/incidents', '/api/incidents/FL-DEMO-101']) {
      const res = await fetch(`${baseUrl}${urlPath}`);
      assert.equal(res.status, 503, `Expected 503 for ${urlPath} in Vercel Preview`);
      const text = await res.text();
      assert.doesNotMatch(text, /internal-firestore-endpoint|UNAVAILABLE: /i);
      const parsed = JSON.parse(text) as { code: string; error: string };
      assert.equal(parsed.code, 'FIRESTORE_UNAVAILABLE');
    }
  } finally {
    await new Promise<void>((resolve, reject) => {
      server.close((err) => (err ? reject(err) : resolve()));
    });
  }
});

test('regression: Vercel Preview blocks POST /api/reset-demo with HTTP 403 even when NODE_ENV is development', async () => {
  let resetCalls = 0;
  await withEnvOverrides(
    {
      VERCEL: '1',
      VERCEL_ENV: 'preview',
      NODE_ENV: 'development',
    },
    async () => {
      const app = createApiApp({
        resetDemoIncidents: async () => {
          resetCalls += 1;
          return { incidents: [], persistedTo: 'firestore' };
        },
      });
      const server = await new Promise<import('node:http').Server>((resolve) => {
        const s = app.listen(0, '127.0.0.1', () => resolve(s));
      });
      try {
        const { port } = server.address() as AddressInfo;
        const res = await fetch(`http://127.0.0.1:${port}/api/reset-demo`, { method: 'POST' });
        assert.equal(res.status, 403);
        const body = (await res.json()) as { error: string };
        assert.match(body.error, /disabled in production/i);
        assert.equal(resetCalls, 0);
      } finally {
        await new Promise<void>((resolve, reject) => {
          server.close((err) => (err ? reject(err) : resolve()));
        });
      }
    }
  );
});

test('regression: Vercel Production blocks POST /api/reset-demo with HTTP 403 without resetting Firestore', async () => {
  let resetCalls = 0;
  await withEnvOverrides(
    {
      VERCEL: '1',
      VERCEL_ENV: 'production',
      NODE_ENV: 'production',
    },
    async () => {
      const app = createApiApp({
        resetDemoIncidents: async () => {
          resetCalls += 1;
          return { incidents: [], persistedTo: 'firestore' };
        },
      });
      const server = await new Promise<import('node:http').Server>((resolve) => {
        const s = app.listen(0, '127.0.0.1', () => resolve(s));
      });
      try {
        const { port } = server.address() as AddressInfo;
        const res = await fetch(`http://127.0.0.1:${port}/api/reset-demo`, { method: 'POST' });
        assert.equal(res.status, 403);
        const body = (await res.json()) as { error: string };
        assert.match(body.error, /disabled in production/i);
        assert.equal(resetCalls, 0);
      } finally {
        await new Promise<void>((resolve, reject) => {
          server.close((err) => (err ? reject(err) : resolve()));
        });
      }
    }
  );
});

test('regression: local development fallback outside Vercel remains available when Firestore is unreachable', async () => {
  const localDevEnv = {
    NODE_ENV: 'development',
  };
  const failingDb = createFailingFirestoreDb('Local offline Firestore check');

  assert.equal(isStrictFirestoreEnvironment(localDevEnv), false);
  const result = await listIncidents({ getDb: () => failingDb, env: localDevEnv });
  assert.equal(result.source, 'json_fallback');
  assert.ok(Array.isArray(result.incidents) && result.incidents.length > 0);
});

test('regression: jose dependency override resolves CommonJS entry point for jwks-rsa compatibility on Vercel Node 22', () => {
  const rootDir = process.cwd();
  const pkg = JSON.parse(fs.readFileSync(path.join(rootDir, 'package.json'), 'utf8')) as {
    overrides?: Record<string, string>;
  };

  assert.equal(pkg.overrides?.jose, '4.15.9');

  const cjsRequire = createRequire(import.meta.url);
  const resolvedJosePath = cjsRequire.resolve('jose');
  assert.match(resolvedJosePath, /jose[\\/]dist[\\/]node[\\/]cjs[\\/]index\.js$/);
  assert.doesNotMatch(resolvedJosePath, /webapi[\\/]index\.js$/);

  const joseCjs = cjsRequire('jose') as Record<string, unknown>;
  assert.equal(typeof joseCjs.importJWK, 'function');
  assert.equal(typeof joseCjs.exportSPKI, 'function');
  assert.equal(typeof joseCjs.decodeJwt, 'function');
  assert.equal(typeof joseCjs.decodeProtectedHeader, 'function');

  const jwksUtils = cjsRequire('jwks-rsa/src/utils') as Record<string, unknown>;
  assert.equal(typeof jwksUtils.retrieveSigningKeys, 'function');
});

test('regression: open public registration assigns citizen role with reporting access while reviewer routes remain strictly protected by REVIEWER_ALLOWLIST_EMAILS', async () => {
  const sampleIncident: Incident = {
    id: 'FL-DEMO-101',
    title: 'Synthetic Basin Overtopping',
    description: 'Demo record for RBAC verification.',
    category: 'River Overflow',
    severity: 'high',
    reviewStatus: 'unverified',
    locationName: 'North Basin Gauge',
    sector: 'North Basin',
    latitude: 45.524,
    longitude: -122.674,
    reportedBy: 'Demo Sensor',
    reportedAt: '2026-06-01T12:00:00.000Z',
    updatedAt: '2026-06-01T12:00:00.000Z',
    isDemo: true,
    aiAnalysis: null,
    reviewerNotes: 'Internal reviewer triage note',
    auditLog: [],
  };

  let persistedRecord: Incident = { ...sampleIncident };
  const createdRecords: Incident[] = [];

  const app = createApiApp({
    expectedProjectId: EXPECTED_FIREBASE_PROJECT_ID,
    reviewerAllowlistEmails: ['authorized-reviewer@example.test'],
    listIncidents: async () => ({
      incidents: [persistedRecord, ...createdRecords],
      source: 'firestore',
    }),
    getIncidentById: async (id) => (id === persistedRecord.id ? persistedRecord : null),
    saveNewIncident: async (incident) => {
      createdRecords.push(incident);
      return { incident, persistedTo: 'firestore' };
    },
    updateIncidentRecord: async (updated) => {
      persistedRecord = updated;
      return { incident: updated, persistedTo: 'firestore' };
    },
    verifyIdToken: async (token) => {
      if (token === 'reviewer-verified-token') {
        return {
          uid: 'reviewer-uid-1',
          aud: EXPECTED_FIREBASE_PROJECT_ID,
          iss: `https://securetoken.google.com/${EXPECTED_FIREBASE_PROJECT_ID}`,
          email: 'authorized-reviewer@example.test',
          email_verified: true,
          name: 'Operations Reviewer',
        };
      }
      if (token === 'reviewer-unverified-token') {
        return {
          uid: 'reviewer-uid-unverified',
          aud: EXPECTED_FIREBASE_PROJECT_ID,
          iss: `https://securetoken.google.com/${EXPECTED_FIREBASE_PROJECT_ID}`,
          email: 'authorized-reviewer@example.test',
          email_verified: false,
        };
      }
      if (token === 'new-public-signup-token') {
        return {
          uid: 'public-user-uid-1',
          aud: EXPECTED_FIREBASE_PROJECT_ID,
          iss: `https://securetoken.google.com/${EXPECTED_FIREBASE_PROJECT_ID}`,
          email: 'new-visitor@example.test',
          email_verified: false,
          name: 'Public Visitor',
        };
      }
      throw new Error('Invalid token');
    },
  });

  const server = await new Promise<import('node:http').Server>((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });

  try {
    const { port } = server.address() as AddressInfo;
    const base = `http://127.0.0.1:${port}`;

    // 1. Public visitor gets redacted incident list and 401 on reviewer route
    const publicIncRes = await fetch(`${base}/api/incidents`);
    assert.equal(publicIncRes.status, 200);
    const publicIncBody = (await publicIncRes.json()) as {
      incidents: Array<{ reviewerNotes?: string }>;
    };
    assert.equal(publicIncBody.incidents.length, 1);
    assert.equal(publicIncBody.incidents[0].reviewerNotes, undefined);

    const unauthReviewRes = await fetch(`${base}/api/incidents/FL-DEMO-101/review`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ reviewStatus: 'verified', severity: 'high', reviewerName: 'Anon' }),
    });
    assert.equal(unauthReviewRes.status, 401);

    // 2. Newly registered public email/password user gets citizen role immediately,
    //    can submit incident reports without manual approval, and gets 403 on reviewer routes
    const citizenMeRes = await fetch(`${base}/api/auth/me`, {
      headers: { Authorization: 'Bearer new-public-signup-token' },
    });
    assert.equal(citizenMeRes.status, 200);
    const citizenMeBody = (await citizenMeRes.json()) as { user: { role: string; email: string } };
    assert.equal(citizenMeBody.user.role, 'citizen');
    assert.equal(citizenMeBody.user.email, 'new-visitor@example.test');

    const citizenCreateRes = await fetch(`${base}/api/incidents`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer new-public-signup-token',
      },
      body: JSON.stringify({
        title: 'Flooded crosswalk on Pine Street',
        description: 'Standing water blocking curb ramp after heavy rain.',
        category: 'Road Flooding',
        severity: 'medium',
        locationName: 'Pine St & 3rd Ave',
        sector: 'North Basin',
        latitude: 45.5245,
        longitude: -122.6742,
        reportedBy: 'Public Visitor',
        runAiAnalysis: false,
      }),
    });
    assert.equal(citizenCreateRes.status, 201);
    assert.equal(createdRecords.length, 1);
    assert.equal(createdRecords[0].submittedByUid, 'public-user-uid-1');

    const citizenReviewRes = await fetch(`${base}/api/incidents/FL-DEMO-101/review`, {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer new-public-signup-token',
      },
      body: JSON.stringify({ reviewStatus: 'verified', severity: 'high', reviewerName: 'Citizen' }),
    });
    assert.equal(citizenReviewRes.status, 403);

    // 3. Unverified allowlisted email stays citizen (fail-closed against unverified signup hijacking)
    const unverifiedMeRes = await fetch(`${base}/api/auth/me`, {
      headers: { Authorization: 'Bearer reviewer-unverified-token' },
    });
    assert.equal(unverifiedMeRes.status, 200);
    const unverifiedMeBody = (await unverifiedMeRes.json()) as { user: { role: string } };
    assert.equal(unverifiedMeBody.user.role, 'citizen');

    // 4. Verified allowlisted reviewer gets reviewer role and 200 on review update
    const reviewerMeRes = await fetch(`${base}/api/auth/me`, {
      headers: { Authorization: 'Bearer reviewer-verified-token' },
    });
    assert.equal(reviewerMeRes.status, 200);
    const reviewerMeBody = (await reviewerMeRes.json()) as {
      user: { role: string; email: string };
    };
    assert.equal(reviewerMeBody.user.role, 'reviewer');
    assert.equal(reviewerMeBody.user.email, 'authorized-reviewer@example.test');

    const reviewerUpdateRes = await fetch(`${base}/api/incidents/FL-DEMO-101/review`, {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer reviewer-verified-token',
      },
      body: JSON.stringify({
        reviewStatus: 'verified',
        severity: 'high',
        reviewerName: 'Operations Reviewer',
        reviewerNotes: 'Verified during operations review.',
      }),
    });
    assert.equal(reviewerUpdateRes.status, 200);
    const reviewerUpdateBody = (await reviewerUpdateRes.json()) as {
      incident: { reviewStatus: string; reviewedByUid?: string };
    };
    assert.equal(reviewerUpdateBody.incident.reviewStatus, 'verified');
    assert.equal(reviewerUpdateBody.incident.reviewedByUid, 'reviewer-uid-1');
  } finally {
    await new Promise<void>((resolve, reject) => {
      server.close((err) => (err ? reject(err) : resolve()));
    });
  }
});
