import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import {
  createApiApp,
  mountProductionStaticFrontend,
  type ServerDependencies,
} from '../server.ts';
import { DEFAULT_RATE_LIMIT_CONFIGS, resolveTrustProxySetting } from './rateLimiter.ts';
import { SECURITY_HEADER_VALUES } from './securityHeaders.ts';

async function withTestApp(
  deps: Partial<ServerDependencies>,
  configureApp: ((app: ReturnType<typeof createApiApp>) => void) | null,
  fn: (baseUrl: string) => Promise<void>
): Promise<void> {
  const app = createApiApp(deps);
  if (configureApp) {
    configureApp(app);
  }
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

function assertBaselineHeaders(res: Response): void {
  assert.equal(res.headers.get('x-powered-by'), null, 'X-Powered-By must be disabled');
  assert.equal(
    res.headers.get('x-content-type-options'),
    SECURITY_HEADER_VALUES.xContentTypeOptions
  );
  assert.equal(res.headers.get('x-frame-options'), SECURITY_HEADER_VALUES.xFrameOptions);
  assert.equal(res.headers.get('referrer-policy'), SECURITY_HEADER_VALUES.referrerPolicy);
  assert.equal(res.headers.get('permissions-policy'), SECURITY_HEADER_VALUES.permissionsPolicy);
  assert.equal(
    res.headers.get('content-security-policy'),
    null,
    'Restrictive CSP must not be added before compatibility testing'
  );
}

test('API responses include baseline security headers, omit X-Powered-By, omit HSTS on local HTTP, and preserve /api/health contract', async () => {
  const prevNodeEnv = process.env.NODE_ENV;
  process.env.NODE_ENV = 'development';

  try {
    await withTestApp(
      {
        trustProxy: false,
        testFirestoreReadConnection: async () => ({
          connected: true,
          projectId: 'floodlens-test',
          docCountSample: 0,
        }),
        isGeminiConfigured: () => false,
        listIncidents: async () => ({ incidents: [], source: 'firestore' }),
      },
      null,
      async (baseUrl) => {
        const healthRes = await fetch(`${baseUrl}/api/health`);
        assert.equal(healthRes.status, 200);
        assertBaselineHeaders(healthRes);
        assert.equal(healthRes.headers.get('strict-transport-security'), null);

        const healthBody = (await healthRes.json()) as {
          status: string;
          geminiConfigured: boolean;
          integrations: { firestore: { ready: boolean } };
        };
        assert.equal(healthBody.status, 'ok');
        assert.equal(healthBody.geminiConfigured, false);
        assert.equal(healthBody.integrations.firestore.ready, true);

        // Even with X-Forwarded-Proto: https in local dev, HSTS must not be enabled
        const devForwardedRes = await fetch(`${baseUrl}/api/incidents`, {
          headers: { 'X-Forwarded-Proto': 'https' },
        });
        assert.equal(devForwardedRes.status, 200);
        assertBaselineHeaders(devForwardedRes);
        assert.equal(devForwardedRes.headers.get('strict-transport-security'), null);
      }
    );
  } finally {
    if (prevNodeEnv === undefined) {
      delete process.env.NODE_ENV;
    } else {
      process.env.NODE_ENV = prevNodeEnv;
    }
  }
});

test('production frontend responses (static assets and SPA fallback) include baseline security headers and omit X-Powered-By', async () => {
  const prevNodeEnv = process.env.NODE_ENV;
  process.env.NODE_ENV = 'production';
  const tmpDist = fs.mkdtempSync(path.join(os.tmpdir(), 'floodlens-dist-'));

  try {
    fs.writeFileSync(
      path.join(tmpDist, 'index.html'),
      '<!doctype html><html><body><div id="root">FloodLens</div></body></html>',
      'utf8'
    );
    fs.writeFileSync(path.join(tmpDist, 'app.js'), 'console.log("floodlens");', 'utf8');

    await withTestApp(
      { trustProxy: false },
      (app) => mountProductionStaticFrontend(app, tmpDist),
      async (baseUrl) => {
        // Static asset
        const assetRes = await fetch(`${baseUrl}/app.js`);
        assert.equal(assetRes.status, 200);
        assertBaselineHeaders(assetRes);
        assert.equal(assetRes.headers.get('strict-transport-security'), null);

        // SPA fallback HTML
        const spaRes = await fetch(`${baseUrl}/incident/FL-DEMO-101`);
        assert.equal(spaRes.status, 200);
        assertBaselineHeaders(spaRes);
        assert.equal(spaRes.headers.get('strict-transport-security'), null);
        const html = await spaRes.text();
        assert.ok(html.includes('FloodLens'));
      }
    );
  } finally {
    fs.rmSync(tmpDist, { recursive: true, force: true });
    if (prevNodeEnv === undefined) {
      delete process.env.NODE_ENV;
    } else {
      process.env.NODE_ENV = prevNodeEnv;
    }
  }
});

test('HSTS is set only in production when HTTPS is confirmed via trusted Cloud Run proxy configuration', async () => {
  const prevNodeEnv = process.env.NODE_ENV;
  const prevKService = process.env.K_SERVICE;
  const tmpDist = fs.mkdtempSync(path.join(os.tmpdir(), 'floodlens-hsts-dist-'));

  try {
    fs.writeFileSync(
      path.join(tmpDist, 'index.html'),
      '<!doctype html><html><body>FloodLens Production</body></html>',
      'utf8'
    );

    // 1. Production with trustProxy: false MUST ignore spoofed X-Forwarded-Proto: https
    process.env.NODE_ENV = 'production';
    await withTestApp(
      {
        trustProxy: false,
        testFirestoreReadConnection: async () => ({
          connected: true,
          projectId: 'floodlens-test',
          docCountSample: 0,
        }),
        isGeminiConfigured: () => false,
      },
      null,
      async (baseUrl) => {
        const spoofedRes = await fetch(`${baseUrl}/api/health`, {
          headers: { 'X-Forwarded-Proto': 'https' },
        });
        assert.equal(spoofedRes.status, 200);
        assertBaselineHeaders(spoofedRes);
        assert.equal(
          spoofedRes.headers.get('strict-transport-security'),
          null,
          'Must not trust spoofed X-Forwarded-Proto when trust proxy is disabled'
        );
      }
    );

    // 2. Production on Cloud Run (K_SERVICE -> resolveTrustProxySetting() === 1)
    process.env.NODE_ENV = 'production';
    process.env.K_SERVICE = 'floodlens-prod';
    assert.equal(resolveTrustProxySetting(), 1);

    await withTestApp(
      {
        testFirestoreReadConnection: async () => ({
          connected: true,
          projectId: 'floodlens-test',
          docCountSample: 0,
        }),
        isGeminiConfigured: () => false,
      },
      (app) => mountProductionStaticFrontend(app, tmpDist),
      async (baseUrl) => {
        // Plain HTTP behind proxy -> no HSTS
        const plainHttpRes = await fetch(`${baseUrl}/api/health`, {
          headers: { 'X-Forwarded-Proto': 'http' },
        });
        assert.equal(plainHttpRes.status, 200);
        assertBaselineHeaders(plainHttpRes);
        assert.equal(plainHttpRes.headers.get('strict-transport-security'), null);

        // Confirmed HTTPS behind Cloud Run proxy -> HSTS enabled on API response
        const httpsApiRes = await fetch(`${baseUrl}/api/health`, {
          headers: { 'X-Forwarded-Proto': 'https' },
        });
        assert.equal(httpsApiRes.status, 200);
        assertBaselineHeaders(httpsApiRes);
        assert.equal(
          httpsApiRes.headers.get('strict-transport-security'),
          SECURITY_HEADER_VALUES.strictTransportSecurity
        );

        // Confirmed HTTPS behind Cloud Run proxy -> HSTS enabled on production frontend response
        const httpsFrontendRes = await fetch(`${baseUrl}/`, {
          headers: { 'X-Forwarded-Proto': 'https' },
        });
        assert.equal(httpsFrontendRes.status, 200);
        assertBaselineHeaders(httpsFrontendRes);
        assert.equal(
          httpsFrontendRes.headers.get('strict-transport-security'),
          SECURITY_HEADER_VALUES.strictTransportSecurity
        );
      }
    );

    // 3. Non-production even with trustProxy: 1 + X-Forwarded-Proto: https -> NO HSTS
    process.env.NODE_ENV = 'development';
    await withTestApp(
      {
        trustProxy: 1,
        testFirestoreReadConnection: async () => ({
          connected: true,
          projectId: 'floodlens-test',
          docCountSample: 0,
        }),
        isGeminiConfigured: () => false,
      },
      null,
      async (baseUrl) => {
        const devHttpsRes = await fetch(`${baseUrl}/api/health`, {
          headers: { 'X-Forwarded-Proto': 'https' },
        });
        assert.equal(devHttpsRes.status, 200);
        assertBaselineHeaders(devHttpsRes);
        assert.equal(devHttpsRes.headers.get('strict-transport-security'), null);
      }
    );
  } finally {
    fs.rmSync(tmpDist, { recursive: true, force: true });
    if (prevNodeEnv === undefined) {
      delete process.env.NODE_ENV;
    } else {
      process.env.NODE_ENV = prevNodeEnv;
    }
    if (prevKService === undefined) {
      delete process.env.K_SERVICE;
    } else {
      process.env.K_SERVICE = prevKService;
    }
  }
});

test('security headers are preserved on rate-limited (429) and error-handled (500) responses without breaking rate limiting or error sanitization', async () => {
  const prevNodeEnv = process.env.NODE_ENV;
  process.env.NODE_ENV = 'development';
  const originalConsoleError = console.error;
  console.error = () => {};

  try {
    let fakeNow = Date.parse('2026-12-12T01:00:00.000Z');
    const resetLimit = DEFAULT_RATE_LIMIT_CONFIGS.resetDemo.maxRequests;

    await withTestApp(
      {
        trustProxy: false,
        rateLimitClock: () => fakeNow,
        expectedProjectId: 'floodlens-ea119',
        verifyIdToken: async (token) => {
          if (token !== 'test-reviewer-token') {
            throw new Error('Invalid test token');
          }
          return {
            uid: 'test-reviewer-uid',
            aud: 'floodlens-ea119',
            iss: 'https://securetoken.google.com/floodlens-ea119',
            email: 'reviewer@floodlens.test',
            email_verified: true,
            role: 'reviewer',
          };
        },
        resetDemoIncidents: async () => ({ incidents: [], persistedTo: 'firestore' }),
        listIncidents: async () => {
          throw new Error('SECRET_INTERNAL_CONNECTION_STRING=postgres://admin:pw@internal');
        },
      },
      null,
      async (baseUrl) => {
        // 1. Error handler response still sanitized 500 + includes security headers
        const errRes = await fetch(`${baseUrl}/api/incidents`);
        assert.equal(errRes.status, 500);
        assertBaselineHeaders(errRes);
        const errText = await errRes.text();
        assert.equal(errText.includes('SECRET_INTERNAL_CONNECTION_STRING'), false);
        assert.deepEqual(JSON.parse(errText), { error: 'An unexpected server error occurred.' });

        // 2. Rate-limited response still returns 429 + Retry-After + security headers
        for (let i = 0; i < resetLimit; i++) {
          const okRes = await fetch(`${baseUrl}/api/reset-demo`, {
            method: 'POST',
            headers: { Authorization: 'Bearer test-reviewer-token' },
          });
          assert.equal(okRes.status, 200);
          assertBaselineHeaders(okRes);
        }

        const limitedRes = await fetch(`${baseUrl}/api/reset-demo`, {
          method: 'POST',
          headers: { Authorization: 'Bearer test-reviewer-token' },
        });
        assert.equal(limitedRes.status, 429);
        assertBaselineHeaders(limitedRes);
        assert.ok(limitedRes.headers.get('retry-after'));
      }
    );
  } finally {
    console.error = originalConsoleError;
    if (prevNodeEnv === undefined) {
      delete process.env.NODE_ENV;
    } else {
      process.env.NODE_ENV = prevNodeEnv;
    }
  }
});
