import assert from 'node:assert/strict';
import fs from 'node:fs';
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
  resolveFirebaseAdminInitConfig,
  resolveFirebaseProjectId,
} from './firebaseAdmin.ts';
import { resolveTrustProxySetting } from './rateLimiter.ts';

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
