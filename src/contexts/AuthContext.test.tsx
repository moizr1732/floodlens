import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { renderToStaticMarkup } from 'react-dom/server';
import { ErrorBoundary } from '../components/ErrorBoundary.tsx';
import {
  AuthProvider,
  AuthSessionManager,
  mapFirebaseAuthError,
  type AuthSessionState,
  type FirebaseAuthAdapter,
  type FirebaseUserLike,
} from './AuthContext.tsx';
import {
  FirebaseConfigError,
  getFirebaseClientApp,
  isFirebaseClientConfigured,
  resetFirebaseClientCache,
  validateFirebaseClientConfig,
} from '../services/firebaseClient.ts';
import {
  analyzeIncident,
  AUTH_EXPIRED_USER_MESSAGE,
  AUTH_REQUIRED_USER_MESSAGE,
  CopilotApiError,
  createIncident,
  fetchCurrentAuthUser,
  fetchHealth,
  fetchIncidents,
  FORBIDDEN_USER_MESSAGE,
  IncidentApiError,
  resetDemoData,
  sendCopilotMessage,
  setAuthTokenProvider,
  submitDuplicateReview,
  updateIncidentReview,
} from '../services/incidentApi.ts';
import type { AuthenticatedUser, Incident } from '../types/incident.ts';

function makeMockIncident(id = 'FL-RPT-1001'): Incident {
  return {
    id,
    title: 'Test Flood Report',
    description: 'Standing water on main corridor.',
    category: 'Road Flooding',
    severity: 'high',
    reviewStatus: 'unverified',
    isDemo: false,
    locationName: 'Main St Underpass',
    sector: 'North Basin',
    latitude: 45.52,
    longitude: -122.67,
    reportedBy: 'Field Reporter',
    reportedAt: '2026-12-12T00:00:00.000Z',
    updatedAt: '2026-12-12T00:00:00.000Z',
    aiAnalysis: null,
    analysisError: null,
    auditLog: [],
  };
}

function createMockFirebaseAdapter(options?: {
  configured?: boolean;
  configError?: string;
  initialUser?: FirebaseUserLike | null;
  signInEmailUser?: FirebaseUserLike;
  signUpEmailUser?: FirebaseUserLike;
  googleUser?: FirebaseUserLike;
  signInEmailError?: unknown;
  signUpEmailError?: unknown;
  googleError?: unknown;
}): {
  adapter: FirebaseAuthAdapter;
  emitTokenChange: (user: FirebaseUserLike | null) => void;
  getSignOutCalls: () => number;
} {
  let currentUser: FirebaseUserLike | null = options?.initialUser ?? null;
  let listener: ((user: FirebaseUserLike | null) => void) | null = null;
  let signOutCalls = 0;

  const configured = options?.configured ?? true;

  const adapter: FirebaseAuthAdapter = {
    isConfigured: () => configured,
    getConfigError: () =>
      configured
        ? null
        : (options?.configError ??
          'Firebase Authentication is not configured. Missing required public environment variable(s): VITE_FIREBASE_API_KEY.'),
    getCurrentUser: () => currentUser,
    onIdTokenChanged: (cb) => {
      listener = cb;
      return () => {
        if (listener === cb) {
          listener = null;
        }
      };
    },
    signInWithEmail: async () => {
      if (options?.signInEmailError) throw options.signInEmailError;
      if (!options?.signInEmailUser) throw new Error('No mock user configured');
      currentUser = options.signInEmailUser;
      return currentUser;
    },
    signUpWithEmail: async () => {
      if (options?.signUpEmailError) throw options.signUpEmailError;
      if (!options?.signUpEmailUser) throw new Error('No mock user configured');
      currentUser = options.signUpEmailUser;
      return currentUser;
    },
    signInWithGoogle: async () => {
      if (options?.googleError) throw options.googleError;
      if (!options?.googleUser) throw new Error('No mock google user configured');
      currentUser = options.googleUser;
      return currentUser;
    },
    signOut: async () => {
      signOutCalls += 1;
      currentUser = null;
    },
  };

  return {
    adapter,
    emitTokenChange: (user) => {
      currentUser = user;
      listener?.(user);
    },
    getSignOutCalls: () => signOutCalls,
  };
}

function flushMicrotasks(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 0));
}

test('missing Firebase configuration produces a clear FirebaseConfigError and degrades safely without crashing AuthProvider', async () => {
  resetFirebaseClientCache();

  const missingAll = validateFirebaseClientConfig({});
  assert.equal(missingAll.valid, false);
  assert.deepEqual(missingAll.missingKeys, [
    'VITE_FIREBASE_API_KEY',
    'VITE_FIREBASE_AUTH_DOMAIN',
    'VITE_FIREBASE_PROJECT_ID',
    'VITE_FIREBASE_APP_ID',
  ]);
  assert.match(missingAll.message, /VITE_FIREBASE_API_KEY/);
  assert.equal(isFirebaseClientConfigured({ VITE_FIREBASE_API_KEY: 'only-one' }), false);

  assert.throws(
    () =>
      getFirebaseClientApp({
        VITE_FIREBASE_API_KEY: 'public-key',
        VITE_FIREBASE_PROJECT_ID: 'floodlens-ea119',
      }),
    (err: unknown) => {
      assert.ok(err instanceof FirebaseConfigError);
      assert.deepEqual(err.missingKeys, ['VITE_FIREBASE_AUTH_DOMAIN', 'VITE_FIREBASE_APP_ID']);
      assert.match(err.message, /VITE_FIREBASE_AUTH_DOMAIN/);
      assert.match(err.message, /VITE_FIREBASE_APP_ID/);
      return true;
    }
  );

  // AuthSessionManager handles missing config cleanly without crashing
  const mock = createMockFirebaseAdapter({ configured: false });
  const manager = new AuthSessionManager({ adapter: mock.adapter });
  const stop = manager.start();
  const state = manager.getState();

  assert.equal(state.isAuthConfigured, false);
  assert.equal(state.authLoading, false);
  assert.equal(state.isAuthenticated, false);
  assert.equal(state.user, null);
  assert.equal(state.role, null);
  assert.match(state.authError ?? '', /not configured/i);

  await assert.rejects(
    () => manager.signInWithEmail('user@example.org', 'secret123'),
    /not configured/i
  );
  stop();

  // AuthProvider renders cleanly inside ErrorBoundary even when unconfigured
  const html = renderToStaticMarkup(
    <ErrorBoundary>
      <AuthProvider adapter={mock.adapter}>
        <div>FloodLens Public Workspace</div>
      </AuthProvider>
    </ErrorBoundary>
  );
  assert.ok(html.includes('FloodLens Public Workspace'));
  assert.equal(html.includes('Something went wrong'), false);
});

test('src/main.tsx preserves ErrorBoundary outermost around AuthProvider and App', () => {
  const mainSource = fs.readFileSync(path.resolve(process.cwd(), 'src', 'main.tsx'), 'utf8');
  const ebOpen = mainSource.indexOf('<ErrorBoundary>');
  const authOpen = mainSource.indexOf('<AuthProvider>');
  const appEl = mainSource.indexOf('<App />');
  const authClose = mainSource.indexOf('</AuthProvider>');
  const ebClose = mainSource.indexOf('</ErrorBoundary>');

  assert.ok(ebOpen >= 0 && authOpen > ebOpen && appEl > authOpen);
  assert.ok(authClose > appEl && ebClose > authClose);
});

test('auth state initialization via onIdTokenChanged retrieves server-verified role and clears state on sign-out without stale role residue', async () => {
  const snapshots: AuthSessionState[] = [];
  const mock = createMockFirebaseAdapter();
  const receivedTokens: string[] = [];

  const mockUser: FirebaseUserLike = {
    uid: 'uid-reviewer-1',
    email: 'ops@floodlens.org',
    getIdToken: async (forceRefresh) => (forceRefresh ? 'fresh-reviewer-jwt' : 'initial-reviewer-jwt'),
  };

  const slowMeRef: { resolve?: (user: AuthenticatedUser) => void } = {};
  let callCount = 0;

  const manager = new AuthSessionManager({
    adapter: mock.adapter,
    verifyCurrentUser: async (token) => {
      receivedTokens.push(token);
      callCount += 1;
      if (callCount === 1) {
        return {
          uid: 'uid-reviewer-1',
          email: 'ops@floodlens.org',
          emailVerified: true,
          displayName: 'Ops Reviewer',
          role: 'reviewer',
          isAnonymous: false,
        };
      }
      // Second call simulates slow in-flight verification that completes after signOut
      return new Promise<AuthenticatedUser>((resolve) => {
        slowMeRef.resolve = resolve;
      });
    },
    onStateChange: (s) => snapshots.push(s),
  });

  // Initial state starts loading before onIdTokenChanged fires
  assert.equal(manager.getState().authLoading, true);
  assert.equal(manager.getState().isAuthenticated, false);
  assert.equal(manager.getState().role, null);

  const stop = manager.start();

  // 1. Signed-out initial emission -> authLoading becomes false
  mock.emitTokenChange(null);
  await flushMicrotasks();
  assert.equal(manager.getState().authLoading, false);
  assert.equal(manager.getState().isAuthenticated, false);
  assert.equal(manager.getState().role, null);

  // 2. User authenticates -> token obtained and /api/auth/me sets server-verified role
  mock.emitTokenChange(mockUser);
  await flushMicrotasks();
  assert.deepEqual(receivedTokens, ['initial-reviewer-jwt']);
  assert.equal(manager.getState().isAuthenticated, true);
  assert.equal(manager.getState().user?.uid, 'uid-reviewer-1');
  assert.equal(manager.getState().role, 'reviewer');
  assert.equal(manager.getState().authLoading, false);

  // 3. Trigger another token change (slow in-flight /api/auth/me), then immediately sign out
  mock.emitTokenChange(mockUser);
  await flushMicrotasks();
  await manager.signOut();
  assert.equal(mock.getSignOutCalls(), 1);
  assert.equal(manager.getState().isAuthenticated, false);
  assert.equal(manager.getState().user, null);
  assert.equal(manager.getState().role, null);

  // Late response from pre-sign-out /api/auth/me must NOT restore stale role
  slowMeRef.resolve?.({
    uid: 'uid-reviewer-1',
    email: 'ops@floodlens.org',
    emailVerified: true,
    displayName: 'Ops Reviewer',
    role: 'admin',
    isAnonymous: false,
  });
  await flushMicrotasks();

  assert.equal(manager.getState().isAuthenticated, false);
  assert.equal(manager.getState().user, null);
  assert.equal(manager.getState().role, null);
  assert.ok(snapshots.length > 0);
  stop();
});

test('signInWithEmail, signUpWithEmail, signInWithGoogle, and readable Firebase Auth error mapping work cleanly', async () => {
  const emailUser: FirebaseUserLike = {
    uid: 'uid-citizen-email',
    email: 'citizen@example.org',
    getIdToken: async () => 'email-jwt-token',
  };
  const googleUser: FirebaseUserLike = {
    uid: 'uid-admin-google',
    email: 'admin@floodlens.org',
    getIdToken: async () => 'google-jwt-token',
  };

  const mock = createMockFirebaseAdapter({
    signInEmailUser: emailUser,
    signUpEmailUser: emailUser,
    googleUser,
  });

  const manager = new AuthSessionManager({
    adapter: mock.adapter,
    verifyCurrentUser: async (token) => {
      if (token === 'google-jwt-token') {
        return {
          uid: 'uid-admin-google',
          email: 'admin@floodlens.org',
          emailVerified: true,
          displayName: 'FloodLens Admin',
          role: 'admin',
          isAnonymous: false,
        };
      }
      return {
        uid: 'uid-citizen-email',
        email: 'citizen@example.org',
        emailVerified: true,
        displayName: 'Citizen User',
        role: 'citizen',
        isAnonymous: false,
      };
    },
  });

  const signedIn = await manager.signInWithEmail('citizen@example.org', 'ValidPass123!');
  assert.equal(signedIn.role, 'citizen');
  assert.equal(manager.getState().role, 'citizen');
  assert.equal(await manager.getIdToken(), 'email-jwt-token');

  const signedUp = await manager.signUpWithEmail('citizen@example.org', 'ValidPass123!', 'Citizen');
  assert.equal(signedUp.uid, 'uid-citizen-email');

  const googleSignedIn = await manager.signInWithGoogle();
  assert.equal(googleSignedIn.role, 'admin');
  assert.equal(manager.getState().role, 'admin');

  // Readable error mapping for popup cancellation, invalid credentials, duplicate email, network error, and secret suppression
  assert.match(
    mapFirebaseAuthError({ code: 'auth/popup-closed-by-user' }),
    /popup was closed/i
  );
  assert.match(
    mapFirebaseAuthError({ code: 'auth/invalid-credential' }),
    /invalid email or password/i
  );
  assert.match(
    mapFirebaseAuthError({ code: 'auth/email-already-in-use' }),
    /already exists/i
  );
  assert.match(
    mapFirebaseAuthError({ code: 'auth/network-request-failed' }),
    /network error/i
  );

  // Unknown error containing sensitive token/API key must NEVER leak into user-facing message
  const sanitized = mapFirebaseAuthError(
    new Error('FirebaseError: apiKey=AIzaSecretLeak999 Authorization: Bearer raw_secret_jwt_123')
  );
  assert.equal(sanitized, 'Authentication failed. Please try again.');
  assert.equal(sanitized.includes('AIzaSecretLeak999'), false);
  assert.equal(sanitized.includes('raw_secret_jwt_123'), false);
});

test('refreshUserRole forces token refresh and updates server-verified role; expired sessions trigger at most one refresh before signing out', async () => {
  const tokenCalls: boolean[] = [];
  let tokenVersion = 1;

  const userWithRefresh: FirebaseUserLike = {
    uid: 'uid-promoted',
    email: 'ops@floodlens.org',
    getIdToken: async (forceRefresh = false) => {
      tokenCalls.push(forceRefresh);
      if (forceRefresh) {
        tokenVersion += 1;
      }
      return `token-v${tokenVersion}`;
    },
  };

  const mock = createMockFirebaseAdapter({ initialUser: userWithRefresh });
  const manager = new AuthSessionManager({
    adapter: mock.adapter,
    verifyCurrentUser: async (token) => {
      if (token === 'token-v1') {
        return {
          uid: 'uid-promoted',
          email: 'ops@floodlens.org',
          emailVerified: true,
          displayName: 'Ops',
          role: 'citizen',
          isAnonymous: false,
        };
      }
      return {
        uid: 'uid-promoted',
        email: 'ops@floodlens.org',
        emailVerified: true,
        displayName: 'Ops',
        role: 'reviewer',
        isAnonymous: false,
      };
    },
  });

  const stop = manager.start();
  mock.emitTokenChange(userWithRefresh);
  await flushMicrotasks();
  assert.equal(manager.getState().role, 'citizen');

  // Force-refresh role -> calls getIdToken(true) and picks up server-verified reviewer role
  const updatedRole = await manager.refreshUserRole();
  assert.equal(updatedRole, 'reviewer');
  assert.equal(manager.getState().role, 'reviewer');
  assert.deepEqual(tokenCalls, [false, true]);
  stop();

  // Expired/revoked session returning 401 on both cached & refreshed token stops after 1 refresh and clears session
  let verifyAttempts = 0;
  let refreshCount = 0;
  const expiredUser: FirebaseUserLike = {
    uid: 'uid-revoked',
    getIdToken: async (forceRefresh = false) => {
      if (forceRefresh) {
        refreshCount += 1;
        return `refreshed-revoked-token-${refreshCount}`;
      }
      return 'stale-revoked-token';
    },
  };
  const expiredMock = createMockFirebaseAdapter({ initialUser: expiredUser });
  const expiredManager = new AuthSessionManager({
    adapter: expiredMock.adapter,
    verifyCurrentUser: async () => {
      verifyAttempts += 1;
      throw new IncidentApiError('Invalid or expired authentication token.', 401, 'AUTH_EXPIRED');
    },
  });

  const stopExpired = expiredManager.start();
  expiredMock.emitTokenChange(expiredUser);
  await flushMicrotasks();

  assert.equal(verifyAttempts, 2, 'Must attempt at most 1 refresh retry on 401');
  assert.equal(refreshCount, 1);
  assert.equal(expiredMock.getSignOutCalls(), 1, 'Revoked session must sign out client cleanly');
  assert.equal(expiredManager.getState().isAuthenticated, false);
  assert.equal(expiredManager.getState().role, null);
  stopExpired();
});

test('no role elevation from browser-supplied values or malformed /api/auth/me responses', async () => {
  const originalFetch = globalThis.fetch;

  // Simulate tampered browser global localStorage attempting to claim admin privileges
  const fakeStorage = new Map<string, string>([
    ['role', 'admin'],
    ['floodlens_role', 'admin'],
    ['userRole', 'reviewer'],
  ]);
  const originalLocalStorage = (globalThis as Record<string, unknown>).localStorage;
  (globalThis as Record<string, unknown>).localStorage = {
    getItem: (key: string) => fakeStorage.get(key) ?? null,
    setItem: (key: string, val: string) => fakeStorage.set(key, val),
    removeItem: (key: string) => fakeStorage.delete(key),
  };

  try {
    // 1. Server says 'citizen' -> browser localStorage 'admin' is completely ignored
    globalThis.fetch = (async () =>
      new Response(
        JSON.stringify({
          user: {
            uid: 'uid-citizen-real',
            email: 'citizen@example.org',
            emailVerified: true,
            displayName: 'Citizen',
            role: 'citizen',
            isAnonymous: false,
          },
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      )) as typeof fetch;

    const verified = await fetchCurrentAuthUser('server-checked-jwt');
    assert.equal(verified.role, 'citizen');

    // 2. Malformed/invalid role returned by compromised/corrupted payload -> rejected
    globalThis.fetch = (async () =>
      new Response(
        JSON.stringify({
          user: {
            uid: 'uid-bad',
            role: 'superadmin',
          },
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      )) as typeof fetch;

    await assert.rejects(
      () => fetchCurrentAuthUser('server-checked-jwt'),
      (err: unknown) => {
        assert.ok(err instanceof IncidentApiError);
        assert.equal(err.code, 'INVALID_AUTH_RESPONSE');
        return true;
      }
    );
  } finally {
    globalThis.fetch = originalFetch;
    if (originalLocalStorage === undefined) {
      delete (globalThis as Record<string, unknown>).localStorage;
    } else {
      (globalThis as Record<string, unknown>).localStorage = originalLocalStorage;
    }
  }
});

test('API token transport attaches Bearer token to protected endpoints, omits it on public endpoints, never touches localStorage, and never logs tokens', async () => {
  const originalFetch = globalThis.fetch;
  const originalLog = console.log;
  const originalWarn = console.warn;
  const originalError = console.error;
  const logs: string[] = [];
  const captureLog = (...args: unknown[]) => logs.push(args.map(String).join(' '));
  console.log = captureLog;
  console.warn = captureLog;
  console.error = captureLog;

  let localStorageWrites = 0;
  const originalLocalStorage = (globalThis as Record<string, unknown>).localStorage;
  (globalThis as Record<string, unknown>).localStorage = {
    getItem: () => null,
    setItem: () => {
      localStorageWrites += 1;
    },
    removeItem: () => {},
  };

  const SECRET_TOKEN = 'eyJhbGciOiJSUzI1NiJ9.SECRET_TEST_FIREBASE_ID_TOKEN.sig';
  const calls: Array<{ url: string; method: string; authHeader: string | null }> = [];

  setAuthTokenProvider(async () => SECRET_TOKEN);

  globalThis.fetch = (async (input: Parameters<typeof fetch>[0], init?: Parameters<typeof fetch>[1]) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    const headers = new Headers(init?.headers);
    calls.push({
      url,
      method: init?.method ?? 'GET',
      authHeader: headers.get('authorization'),
    });

    if (url === '/api/health') {
      return new Response(
        JSON.stringify({ status: 'ok', geminiConfigured: true, persistenceMode: 'test', integrations: {} }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }
    if (url === '/api/incidents' && (init?.method ?? 'GET') === 'GET') {
      return new Response(JSON.stringify({ incidents: [makeMockIncident()] }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }
    if (url === '/api/auth/me') {
      return new Response(
        JSON.stringify({
          user: {
            uid: 'u-1',
            email: 'ops@floodlens.org',
            emailVerified: true,
            displayName: 'Ops',
            role: 'reviewer',
            isAnonymous: false,
          },
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }
    if (url === '/api/copilot/chat') {
      return new Response(
        JSON.stringify({
          answer: '1 incident is active.',
          referencedIncidentIds: ['FL-RPT-1001'],
          incidentCountAnalyzed: 1,
          modelUsed: 'gemini-4-hydrogen',
          generatedAt: '2026-12-12T00:00:00.000Z',
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }
    if (url === '/api/reset-demo') {
      return new Response(JSON.stringify({ incidents: [makeMockIncident()] }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }
    return new Response(JSON.stringify({ incident: makeMockIncident() }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    });
  }) as typeof fetch;

  try {
    // Public endpoints -> NO Authorization header
    await fetchHealth();
    await fetchIncidents();

    // Protected endpoints -> Authorization: Bearer <token>
    await fetchCurrentAuthUser();
    await createIncident({
      title: 'Test',
      description: 'Desc',
      category: 'Road Flooding',
      severity: 'high',
      locationName: 'Main St',
      sector: 'North',
      latitude: 45.5,
      longitude: -122.6,
      reportedBy: 'Reporter',
    });
    await updateIncidentReview('FL-RPT-1001', {
      reviewStatus: 'verified',
      reviewerName: 'Ops',
      reviewerNotes: 'Verified',
    });
    await submitDuplicateReview('FL-RPT-1001', {
      decision: 'not_duplicate',
      reviewerName: 'Ops',
    });
    await analyzeIncident('FL-RPT-1001');
    await sendCopilotMessage({ message: 'Summarize active incidents.' });
    await resetDemoData();

    // Verify public calls had NO Authorization header
    const publicCalls = calls.filter(
      (c) => c.url === '/api/health' || (c.url === '/api/incidents' && c.method === 'GET')
    );
    assert.equal(publicCalls.length, 2);
    for (const c of publicCalls) {
      assert.equal(c.authHeader, null, `Public endpoint ${c.url} must not send Authorization header`);
    }

    // Verify all 7 protected calls carried Authorization: Bearer <token>
    const protectedCalls = calls.filter(
      (c) => !(c.url === '/api/health' || (c.url === '/api/incidents' && c.method === 'GET'))
    );
    assert.equal(protectedCalls.length, 7);
    for (const c of protectedCalls) {
      assert.equal(
        c.authHeader,
        `Bearer ${SECRET_TOKEN}`,
        `Protected endpoint ${c.method} ${c.url} must attach Bearer token`
      );
    }

    // Zero manual localStorage writes and zero token/header logs
    assert.equal(localStorageWrites, 0);
    for (const line of logs) {
      assert.equal(line.includes(SECRET_TOKEN), false);
      assert.equal(line.includes('Authorization'), false);
    }
  } finally {
    setAuthTokenProvider(null);
    globalThis.fetch = originalFetch;
    console.log = originalLog;
    console.warn = originalWarn;
    console.error = originalError;
    if (originalLocalStorage === undefined) {
      delete (globalThis as Record<string, unknown>).localStorage;
    } else {
      (globalThis as Record<string, unknown>).localStorage = originalLocalStorage;
    }
  }
});

test('API transport handles 401 single-refresh recovery, stops without infinite loops on persistent 401, and returns clear 401/403 messages', async () => {
  const originalFetch = globalThis.fetch;

  try {
    // Case 1: Cached token gets 401 -> single forced refresh succeeds on 2nd request
    let tokenSeq = 0;
    const seenHeaders: Array<string | null> = [];
    setAuthTokenProvider(async (forceRefresh = false) => {
      if (forceRefresh) {
        tokenSeq += 1;
        return `refreshed-token-${tokenSeq}`;
      }
      return 'stale-token-0';
    });

    globalThis.fetch = (async (_input: Parameters<typeof fetch>[0], init?: Parameters<typeof fetch>[1]) => {
      const auth = new Headers(init?.headers).get('authorization');
      seenHeaders.push(auth);
      if (auth === 'Bearer stale-token-0') {
        return new Response(JSON.stringify({ error: 'Invalid or expired authentication token.' }), {
          status: 401,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      return new Response(JSON.stringify({ incident: makeMockIncident('FL-RPT-OK') }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }) as typeof fetch;

    const recovered = await analyzeIncident('FL-RPT-OK');
    assert.equal(recovered.id, 'FL-RPT-OK');
    assert.deepEqual(seenHeaders, ['Bearer stale-token-0', 'Bearer refreshed-token-1']);

    // Case 2: Persistent 401 stops after 1 retry (2 total fetches, never infinite loop) with clear user message
    let persistent401Calls = 0;
    let refreshAttempt = 0;
    setAuthTokenProvider(async (forceRefresh = false) => {
      if (forceRefresh) {
        refreshAttempt += 1;
        return `still-bad-token-${refreshAttempt}`;
      }
      return 'initial-bad-token';
    });

    globalThis.fetch = (async () => {
      persistent401Calls += 1;
      return new Response(
        JSON.stringify({ error: 'Invalid or expired authentication token.' }),
        { status: 401, headers: { 'Content-Type': 'application/json' } }
      );
    }) as typeof fetch;

    await assert.rejects(
      () => sendCopilotMessage({ message: 'List active incidents' }),
      (err: unknown) => {
        assert.ok(err instanceof CopilotApiError);
        assert.equal(err.status, 401);
        assert.equal(err.message, AUTH_EXPIRED_USER_MESSAGE);
        assert.equal(err.message.includes('still-bad-token'), false);
        return true;
      }
    );
    assert.equal(persistent401Calls, 2, 'Must stop after a single refresh retry');
    assert.equal(refreshAttempt, 1);

    // Case 3: Unauthenticated 401 makes 1 call (0 retries) and returns clear sign-in message
    let unauthCalls = 0;
    setAuthTokenProvider(async () => null);
    globalThis.fetch = (async () => {
      unauthCalls += 1;
      return new Response(JSON.stringify({ error: 'Authentication required.' }), {
        status: 401,
        headers: { 'Content-Type': 'application/json' },
      });
    }) as typeof fetch;

    await assert.rejects(
      () =>
        updateIncidentReview('FL-RPT-1001', {
          reviewStatus: 'verified',
          reviewerName: 'Ops',
          reviewerNotes: 'Note',
        }),
      (err: unknown) => {
        assert.ok(err instanceof IncidentApiError);
        assert.equal(err.status, 401);
        assert.equal(err.message, AUTH_REQUIRED_USER_MESSAGE);
        return true;
      }
    );
    assert.equal(unauthCalls, 1);

    // Case 4: 403 Forbidden makes 1 call (0 retries) and returns clear reviewer permission message
    let forbiddenCalls = 0;
    setAuthTokenProvider(async () => 'citizen-valid-token');
    globalThis.fetch = (async () => {
      forbiddenCalls += 1;
      return new Response(
        JSON.stringify({ error: 'Reviewer permissions are required for this action.' }),
        { status: 403, headers: { 'Content-Type': 'application/json' } }
      );
    }) as typeof fetch;

    await assert.rejects(
      () => analyzeIncident('FL-RPT-1001'),
      (err: unknown) => {
        assert.ok(err instanceof IncidentApiError);
        assert.equal(err.status, 403);
        assert.equal(err.message, FORBIDDEN_USER_MESSAGE);
        assert.equal(err.message.includes('citizen-valid-token'), false);
        return true;
      }
    );
    assert.equal(forbiddenCalls, 1, '403 must never retry');
  } finally {
    setAuthTokenProvider(null);
    globalThis.fetch = originalFetch;
  }
});

test('explicit signIn/signUp/Google preserve 401 session error without double wrapping, sign out stale client session, and avoid duplicate concurrent /api/auth/me calls', async () => {
  const emailUser: FirebaseUserLike = {
    uid: 'uid-race-test',
    email: 'public.user@example.org',
    getIdToken: async (forceRefresh = false) =>
      forceRefresh ? 'refreshed-jwt-token' : 'initial-jwt-token',
  };

  let tokenListener: ((user: FirebaseUserLike | null) => void) | null = null;
  let verifyCalls = 0;
  let signOutCalls = 0;

  const racingAdapter: FirebaseAuthAdapter = {
    isConfigured: () => true,
    getConfigError: () => null,
    getCurrentUser: () => emailUser,
    onIdTokenChanged: (cb) => {
      tokenListener = cb;
      return () => {
        if (tokenListener === cb) tokenListener = null;
      };
    },
    signInWithEmail: async () => {
      // Simulate real Firebase Auth firing onIdTokenChanged during sign-in
      tokenListener?.(emailUser);
      return emailUser;
    },
    signUpWithEmail: async () => {
      tokenListener?.(emailUser);
      return emailUser;
    },
    signInWithGoogle: async () => {
      tokenListener?.(emailUser);
      return emailUser;
    },
    signOut: async () => {
      signOutCalls += 1;
    },
  };

  // 1. Successful signUpWithEmail triggers only ONE /api/auth/me call even when onIdTokenChanged fires
  const okManager = new AuthSessionManager({
    adapter: racingAdapter,
    verifyCurrentUser: async () => {
      verifyCalls += 1;
      return {
        uid: 'uid-race-test',
        email: 'public.user@example.org',
        emailVerified: false,
        displayName: 'Public User',
        role: 'citizen',
        isAnonymous: false,
      };
    },
  });
  const stopOk = okManager.start();
  const created = await okManager.signUpWithEmail('public.user@example.org', 'SecurePass123!', 'Public User');
  await flushMicrotasks();
  assert.equal(created.role, 'citizen');
  assert.equal(verifyCalls, 1, 'Explicit sign-up must not trigger duplicate concurrent /api/auth/me requests');
  stopOk();

  // 2. Backend 401 during signInWithEmail / signUpWithEmail / signInWithGoogle preserves the 401 message (not generic fallback) and signs out stale session
  const failingManager = new AuthSessionManager({
    adapter: racingAdapter,
    verifyCurrentUser: async () => {
      throw new IncidentApiError('Invalid or expired authentication token.', 401, 'AUTH_EXPIRED');
    },
  });
  const stopFail = failingManager.start();

  await assert.rejects(
    () => failingManager.signInWithEmail('public.user@example.org', 'SecurePass123!'),
    /session could not be verified or has expired/i
  );
  await assert.rejects(
    () => failingManager.signUpWithEmail('public.user@example.org', 'SecurePass123!'),
    /session could not be verified or has expired/i
  );
  await assert.rejects(
    () => failingManager.signInWithGoogle(),
    /session could not be verified or has expired/i
  );

  assert.equal(signOutCalls, 3, 'Each failed 401 explicit sign-in must clear the stale client Firebase session');
  assert.equal(failingManager.getState().isAuthenticated, false);
  assert.equal(failingManager.getState().role, null);
  stopFail();

  // 3. Google Auth and provider error mappings remain actionable and sanitized
  assert.match(
    mapFirebaseAuthError({ code: 'auth/unauthorized-domain' }),
    /not authorized for sign-in/i
  );
  assert.match(
    mapFirebaseAuthError({ code: 'auth/popup-blocked' }),
    /popup was blocked/i
  );
  assert.match(
    mapFirebaseAuthError({ code: 'auth/cancelled-popup-request' }),
    /popup was closed/i
  );
  assert.match(
    mapFirebaseAuthError({ code: 'auth/operation-not-allowed' }),
    /not enabled/i
  );
  assert.match(
    mapFirebaseAuthError({ code: 'auth/configuration-not-found' }),
    /not configured/i
  );
  assert.match(
    mapFirebaseAuthError({ code: 'auth/account-exists-with-different-credential' }),
    /different sign-in method/i
  );
});

test('regression: forced getIdToken(true) re-firing onIdTokenChanged cannot create an infinite /api/auth/me 401 retry loop, and 503 preserves browser session', async () => {
  // Part A: Replicate real Firebase Auth behavior where getIdToken(true) invokes onIdTokenChanged
  const tokenListenerRef: { current: ((user: FirebaseUserLike | null) => void) | null } = {
    current: null,
  };
  let verifyCalls = 0;
  let refreshCalls = 0;
  let signOutCalls = 0;
  let currentToken = 'cached-expired-jwt';

  const realisticUser: FirebaseUserLike = {
    uid: 'uid-loop-guard',
    email: 'user@example.org',
    getIdToken: async (forceRefresh = false) => {
      if (forceRefresh) {
        refreshCalls += 1;
        currentToken = `forced-refresh-jwt-${refreshCalls}`;
        // Real Firebase Auth notifies onIdTokenChanged both synchronously and via microtask
        tokenListenerRef.current?.(realisticUser);
        queueMicrotask(() => tokenListenerRef.current?.(realisticUser));
      }
      return currentToken;
    },
  };

  const loopAdapter: FirebaseAuthAdapter = {
    isConfigured: () => true,
    getConfigError: () => null,
    getCurrentUser: () => realisticUser,
    onIdTokenChanged: (cb) => {
      tokenListenerRef.current = cb;
      return () => {
        if (tokenListenerRef.current === cb) tokenListenerRef.current = null;
      };
    },
    signInWithEmail: async () => realisticUser,
    signUpWithEmail: async () => realisticUser,
    signInWithGoogle: async () => realisticUser,
    signOut: async () => {
      signOutCalls += 1;
      tokenListenerRef.current?.(null);
    },
  };

  const loopManager = new AuthSessionManager({
    adapter: loopAdapter,
    verifyCurrentUser: async () => {
      verifyCalls += 1;
      throw new IncidentApiError('Invalid or expired authentication token.', 401, 'AUTH_EXPIRED');
    },
  });

  const stopLoop = loopManager.start();
  tokenListenerRef.current?.(realisticUser);
  await flushMicrotasks();
  await flushMicrotasks();

  assert.equal(verifyCalls, 2, 'Must cap /api/auth/me calls at 2 (initial + 1 forced refresh)');
  assert.equal(refreshCalls, 1, 'Must call getIdToken(true) at most once after 401');
  assert.equal(signOutCalls, 1, 'Must execute signOut exactly once on persistent 401');
  assert.equal(loopManager.getState().isAuthenticated, false);
  assert.match(
    loopManager.getState().authError ?? '',
    /session could not be verified or has expired/i,
    'Preserves readable 401 error even after internal signOut emits null'
  );
  stopLoop();

  // Part B: Backend 503 (Firebase IAM / network outage) must NOT force-refresh, NOT loop, and NOT sign out persisted session
  let verify503Calls = 0;
  let refresh503Calls = 0;
  let signOut503Calls = 0;
  const listener503Ref: { current: ((user: FirebaseUserLike | null) => void) | null } = {
    current: null,
  };

  const persistedUser: FirebaseUserLike = {
    uid: 'uid-persisted-session',
    email: 'persisted@example.org',
    getIdToken: async (forceRefresh = false) => {
      if (forceRefresh) {
        refresh503Calls += 1;
        return `unexpected-refresh-${refresh503Calls}`;
      }
      return 'valid-persisted-jwt';
    },
  };

  const persistedAdapter: FirebaseAuthAdapter = {
    isConfigured: () => true,
    getConfigError: () => null,
    getCurrentUser: () => persistedUser,
    onIdTokenChanged: (cb) => {
      listener503Ref.current = cb;
      return () => {
        if (listener503Ref.current === cb) listener503Ref.current = null;
      };
    },
    signInWithEmail: async () => persistedUser,
    signUpWithEmail: async () => persistedUser,
    signInWithGoogle: async () => persistedUser,
    signOut: async () => {
      signOut503Calls += 1;
    },
  };

  const manager503 = new AuthSessionManager({
    adapter: persistedAdapter,
    verifyCurrentUser: async () => {
      verify503Calls += 1;
      throw new IncidentApiError(
        'Authentication service is temporarily unavailable. Please try again shortly.',
        503,
        'AUTH_SERVICE_UNAVAILABLE'
      );
    },
  });

  const stop503 = manager503.start();
  listener503Ref.current?.(persistedUser);
  await flushMicrotasks();

  assert.equal(verify503Calls, 1, '503 must not retry /api/auth/me');
  assert.equal(refresh503Calls, 0, '503 must never trigger forced getIdToken(true)');
  assert.equal(signOut503Calls, 0, '503 must preserve Firebase persistent browser session');
  assert.equal(manager503.getState().isAuthenticated, false);
  assert.match(manager503.getState().authError ?? '', /temporarily unavailable/i);
  assert.equal(await manager503.getIdToken(false), 'valid-persisted-jwt');
  stop503();
});

test('regression: safe Google account linking requires existing-provider authentication, blocks email mismatch, handles link failures, and clears stale errors', async () => {
  const pendingCredToken = { providerId: 'google.com', secretRef: 'in-memory-only' };
  let linkedCredentials: Array<{ uid: string; cred: unknown }> = [];
  let linkErrorToThrow: unknown = null;
  let signInEmailResult: FirebaseUserLike;

  const existingUser: FirebaseUserLike = {
    uid: 'uid-existing-email',
    email: 'moizr1732@gmail.com',
    getIdToken: async (forceRefresh = false) =>
      forceRefresh ? 'linked-fresh-jwt' : 'linked-initial-jwt',
  };
  const otherUser: FirebaseUserLike = {
    uid: 'uid-different-email',
    email: 'someone.else@example.org',
    getIdToken: async () => 'other-user-jwt',
  };
  signInEmailResult = existingUser;

  const linkingAdapter: FirebaseAuthAdapter = {
    isConfigured: () => true,
    getConfigError: () => null,
    getCurrentUser: () => signInEmailResult,
    onIdTokenChanged: () => () => {},
    signInWithEmail: async () => signInEmailResult,
    signUpWithEmail: async () => existingUser,
    signInWithGoogle: async () => {
      throw Object.assign(new Error('Account exists with different credential'), {
        code: 'auth/account-exists-with-different-credential',
        customData: { email: 'moizr1732@gmail.com' },
      });
    },
    signOut: async () => {},
    extractPendingGoogleLink: (err) => {
      if (
        err &&
        typeof err === 'object' &&
        'code' in err &&
        err.code === 'auth/account-exists-with-different-credential'
      ) {
        return { email: 'moizr1732@gmail.com', credential: pendingCredToken };
      }
      return null;
    },
    linkCredential: async (user, credential) => {
      if (linkErrorToThrow) {
        throw linkErrorToThrow;
      }
      linkedCredentials.push({ uid: user.uid, cred: credential });
      return user;
    },
  };

  const manager = new AuthSessionManager({
    adapter: linkingAdapter,
    verifyCurrentUser: async (token) => ({
      uid: token === 'other-user-jwt' ? 'uid-different-email' : 'uid-existing-email',
      email: token === 'other-user-jwt' ? 'someone.else@example.org' : 'moizr1732@gmail.com',
      emailVerified: true,
      displayName: 'Moiz',
      role: 'reviewer',
      isAnonymous: false,
    }),
  });

  // 1. Google sign-in hits provider collision -> stores pending link in memory, does NOT merge automatically
  await assert.rejects(
    () => manager.signInWithGoogle(),
    /already exists for moizr1732@gmail\.com.*link your Google account/i
  );
  assert.deepEqual(manager.getState().pendingGoogleLink, {
    email: 'moizr1732@gmail.com',
    providerName: 'Google',
  });
  assert.equal(linkedCredentials.length, 0, 'Must never link before user proves ownership');

  // 2. clearAuthError clears stale error without wiping pendingGoogleLink
  manager.clearAuthError();
  assert.equal(manager.getState().authError, null);
  assert.equal(manager.getState().pendingGoogleLink?.email, 'moizr1732@gmail.com');

  // 3. Signing in with matching email/password proves ownership and safely links Google credential
  const verified = await manager.signInWithEmail('moizr1732@gmail.com', 'CorrectPass123!');
  assert.equal(verified.uid, 'uid-existing-email');
  assert.equal(verified.role, 'reviewer');
  assert.equal(linkedCredentials.length, 1);
  assert.equal(linkedCredentials[0].uid, 'uid-existing-email');
  assert.equal(linkedCredentials[0].cred, pendingCredToken);
  assert.equal(manager.getState().pendingGoogleLink, null, 'Pending credential cleared after link');
  assert.equal(manager.getState().authError, null);

  // 4. Signing in with a DIFFERENT email must NOT link the pending Google credential
  linkedCredentials = [];
  signInEmailResult = otherUser;
  await assert.rejects(() => manager.signInWithGoogle(), /link your Google account/i);
  await assert.rejects(
    () => manager.signInWithEmail('someone.else@example.org', 'OtherPass123!'),
    /linking was cancelled.*does not match/i
  );
  assert.equal(linkedCredentials.length, 0, 'Must never link mismatched email accounts');
  assert.equal(manager.getState().pendingGoogleLink, null);

  // 5. Linking failure (e.g. credential already in use) reports clear error and clears pending credential
  signInEmailResult = existingUser;
  linkErrorToThrow = Object.assign(new Error('raw internal credential error'), {
    code: 'auth/credential-already-in-use',
  });
  await assert.rejects(() => manager.signInWithGoogle(), /link your Google account/i);
  await assert.rejects(
    () => manager.signInWithEmail('moizr1732@gmail.com', 'CorrectPass123!'),
    /already linked to another FloodLens account/i
  );
  assert.equal(manager.getState().pendingGoogleLink, null);

  // 6. Expanded error mapping covers storage, network TypeError, weak password, duplicate email, and 503
  assert.match(
    mapFirebaseAuthError({ code: 'auth/web-storage-unsupported' }),
    /browser storage/i
  );
  assert.match(
    mapFirebaseAuthError({ code: 'auth/weak-password' }),
    /at least 6 characters/i
  );
  assert.match(
    mapFirebaseAuthError({ code: 'auth/email-already-in-use' }),
    /already exists.*sign in instead/i
  );
  assert.match(
    mapFirebaseAuthError(new TypeError('Failed to fetch')),
    /network error/i
  );
  assert.match(
    mapFirebaseAuthError(
      new IncidentApiError('Unavailable', 503, 'AUTH_SERVICE_UNAVAILABLE')
    ),
    /temporarily unavailable/i
  );
  assert.match(
    mapFirebaseAuthError({ code: 'auth/internal-error' }),
    /temporary error/i
  );
});


