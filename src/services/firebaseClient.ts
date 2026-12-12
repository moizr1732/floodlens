import { getApp, getApps, initializeApp, type FirebaseApp } from 'firebase/app';
import {
  browserLocalPersistence,
  getAuth,
  setPersistence,
  type Auth,
} from 'firebase/auth';

export interface FirebaseClientConfig {
  apiKey: string;
  authDomain: string;
  projectId: string;
  appId: string;
}

export type FirebaseEnvSource = Partial<{
  VITE_FIREBASE_API_KEY: string;
  VITE_FIREBASE_AUTH_DOMAIN: string;
  VITE_FIREBASE_PROJECT_ID: string;
  VITE_FIREBASE_APP_ID: string;
}>;

export const REQUIRED_FIREBASE_ENV_KEYS = [
  'VITE_FIREBASE_API_KEY',
  'VITE_FIREBASE_AUTH_DOMAIN',
  'VITE_FIREBASE_PROJECT_ID',
  'VITE_FIREBASE_APP_ID',
] as const;

export type RequiredFirebaseEnvKey = (typeof REQUIRED_FIREBASE_ENV_KEYS)[number];

export class FirebaseConfigError extends Error {
  readonly missingKeys: RequiredFirebaseEnvKey[];

  constructor(missingKeys: RequiredFirebaseEnvKey[]) {
    super(
      `Firebase Authentication is not configured. Missing required public environment variable(s): ${missingKeys.join(', ')}.`
    );
    this.name = 'FirebaseConfigError';
    this.missingKeys = missingKeys;
  }
}

export type FirebaseConfigValidationResult =
  | { valid: true; config: FirebaseClientConfig; missingKeys: [] }
  | {
      valid: false;
      config: null;
      missingKeys: RequiredFirebaseEnvKey[];
      message: string;
    };

function readDefaultEnvSource(): FirebaseEnvSource {
  // Direct `import.meta.env.VITE_*` references are required for Vite static replacement
  // in both dev middleware and production builds, while guarding Node test runtimes.
  if (typeof import.meta.env === 'undefined') {
    return {};
  }
  return {
    VITE_FIREBASE_API_KEY: import.meta.env.VITE_FIREBASE_API_KEY,
    VITE_FIREBASE_AUTH_DOMAIN: import.meta.env.VITE_FIREBASE_AUTH_DOMAIN,
    VITE_FIREBASE_PROJECT_ID: import.meta.env.VITE_FIREBASE_PROJECT_ID,
    VITE_FIREBASE_APP_ID: import.meta.env.VITE_FIREBASE_APP_ID,
  };
}

function normalizeEnvValue(value: unknown): string {
  return typeof value === 'string' ? value.trim() : '';
}

/**
 * Validates that all required public VITE_FIREBASE_* values are present.
 * Never reads or exposes private backend secrets, service accounts, or Gemini keys.
 */
export function validateFirebaseClientConfig(
  envSource: FirebaseEnvSource = readDefaultEnvSource()
): FirebaseConfigValidationResult {
  const apiKey = normalizeEnvValue(envSource.VITE_FIREBASE_API_KEY);
  const authDomain = normalizeEnvValue(envSource.VITE_FIREBASE_AUTH_DOMAIN);
  const projectId = normalizeEnvValue(envSource.VITE_FIREBASE_PROJECT_ID);
  const appId = normalizeEnvValue(envSource.VITE_FIREBASE_APP_ID);

  const missingKeys: RequiredFirebaseEnvKey[] = [];
  if (!apiKey) missingKeys.push('VITE_FIREBASE_API_KEY');
  if (!authDomain) missingKeys.push('VITE_FIREBASE_AUTH_DOMAIN');
  if (!projectId) missingKeys.push('VITE_FIREBASE_PROJECT_ID');
  if (!appId) missingKeys.push('VITE_FIREBASE_APP_ID');

  if (missingKeys.length > 0) {
    const error = new FirebaseConfigError(missingKeys);
    return {
      valid: false,
      config: null,
      missingKeys,
      message: error.message,
    };
  }

  return {
    valid: true,
    config: { apiKey, authDomain, projectId, appId },
    missingKeys: [],
  };
}

export function isFirebaseClientConfigured(
  envSource: FirebaseEnvSource = readDefaultEnvSource()
): boolean {
  return validateFirebaseClientConfig(envSource).valid;
}

let cachedApp: FirebaseApp | null = null;
let cachedAuth: Auth | null = null;
let persistenceApplied = false;

/**
 * Initializes or reuses the Firebase client application using public VITE_FIREBASE_* config.
 * Throws FirebaseConfigError with a clear message if required configuration is missing.
 */
export function getFirebaseClientApp(
  envSource?: FirebaseEnvSource
): FirebaseApp {
  if (!envSource && cachedApp) {
    return cachedApp;
  }

  const validation = validateFirebaseClientConfig(envSource);
  if (!validation.valid) {
    throw new FirebaseConfigError(validation.missingKeys);
  }

  const app = getApps().length > 0 ? getApp() : initializeApp(validation.config);
  if (!envSource) {
    cachedApp = app;
  }
  return app;
}

function configureBrowserPersistence(auth: Auth): void {
  if (persistenceApplied) return;
  if (typeof window === 'undefined') return;
  persistenceApplied = true;
  // Use browserLocalPersistence where supported; ignore environments where storage is unavailable.
  void setPersistence(auth, browserLocalPersistence).catch(() => {
    // Non-fatal: Firebase Auth falls back to in-memory persistence safely.
  });
}

/**
 * Safely initializes Firebase Auth on the shared Firebase client app and configures
 * browserLocalPersistence when supported by the runtime environment.
 */
export function getFirebaseClientAuth(envSource?: FirebaseEnvSource): Auth {
  if (!envSource && cachedAuth) {
    return cachedAuth;
  }

  const app = getFirebaseClientApp(envSource);
  const auth = getAuth(app);
  configureBrowserPersistence(auth);

  if (!envSource) {
    cachedAuth = auth;
  }
  return auth;
}

/**
 * Returns the active Firebase ID token for the currently signed-in user, or null
 * when Firebase is unconfigured or no user is signed in.
 * Never persists tokens manually in localStorage or logs token values.
 */
export async function getCurrentFirebaseIdToken(
  forceRefresh = false,
  envSource?: FirebaseEnvSource
): Promise<string | null> {
  if (!isFirebaseClientConfigured(envSource)) {
    return null;
  }
  const auth = getFirebaseClientAuth(envSource);
  const currentUser = auth.currentUser;
  if (!currentUser) {
    return null;
  }
  return currentUser.getIdToken(forceRefresh);
}

/**
 * Internal helper for isolated tests to clear cached client singletons.
 */
export function resetFirebaseClientCache(): void {
  cachedApp = null;
  cachedAuth = null;
  persistenceApplied = false;
}
