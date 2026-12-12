import { cert, getApp, getApps, initializeApp, type App, type ServiceAccount } from 'firebase-admin/app';
import { getAuth, type Auth } from 'firebase-admin/auth';
import { getFirestore, type Firestore } from 'firebase-admin/firestore';

export const EXPECTED_FIREBASE_PROJECT_ID = 'floodlens-ea119';

export class FirebaseAdminConfigError extends Error {
  statusCode: number;
  code: string;

  constructor(message: string) {
    super(message);
    this.name = 'FirebaseAdminConfigError';
    this.statusCode = 503;
    this.code = 'FIREBASE_ADMIN_CONFIG_ERROR';
  }
}

export interface ParsedServiceAccount {
  projectId: string;
  clientEmail: string;
  privateKey: string;
}

export type FirebaseAdminInitConfig =
  | {
      mode: 'service_account';
      projectId: string;
      serviceAccount: ParsedServiceAccount;
    }
  | {
      mode: 'adc';
      projectId: string;
    };

export function isVercelRuntime(
  env: Record<string, string | undefined> = process.env
): boolean {
  return Boolean(env.VERCEL?.trim() || env.VERCEL_ENV?.trim());
}

/**
 * Validates and returns the configured Firebase project ID.
 * Defaults to `floodlens-ea119` and fails closed if FIREBASE_PROJECT_ID points to a different project.
 */
export function resolveFirebaseProjectId(
  env: Record<string, string | undefined> = process.env,
  expectedProjectId: string = EXPECTED_FIREBASE_PROJECT_ID
): string {
  const configured = env.FIREBASE_PROJECT_ID?.trim();
  if (!configured) {
    return expectedProjectId;
  }
  if (configured !== expectedProjectId) {
    throw new FirebaseAdminConfigError(
      `FIREBASE_PROJECT_ID mismatch: expected "${expectedProjectId}".`
    );
  }
  return configured;
}

export function getFirebaseProjectId(): string {
  return resolveFirebaseProjectId();
}

/**
 * Safely parses and validates FIREBASE_SERVICE_ACCOUNT_JSON without ever echoing
 * raw JSON fragments, private keys, or credential strings in thrown errors.
 */
export function parseFirebaseServiceAccountJson(
  rawJson: string,
  expectedProjectId: string = EXPECTED_FIREBASE_PROJECT_ID
): ParsedServiceAccount {
  if (typeof rawJson !== 'string' || rawJson.trim().length === 0) {
    throw new FirebaseAdminConfigError(
      'FIREBASE_SERVICE_ACCOUNT_JSON is empty or unreadable.'
    );
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(rawJson);
  } catch {
    throw new FirebaseAdminConfigError(
      'FIREBASE_SERVICE_ACCOUNT_JSON is not valid JSON.'
    );
  }

  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new FirebaseAdminConfigError(
      'FIREBASE_SERVICE_ACCOUNT_JSON must be a JSON object.'
    );
  }

  const record = parsed as Record<string, unknown>;
  const projectId =
    typeof record.project_id === 'string'
      ? record.project_id.trim()
      : typeof record.projectId === 'string'
        ? record.projectId.trim()
        : '';
  const clientEmail =
    typeof record.client_email === 'string'
      ? record.client_email.trim()
      : typeof record.clientEmail === 'string'
        ? record.clientEmail.trim()
        : '';
  const rawPrivateKey =
    typeof record.private_key === 'string'
      ? record.private_key
      : typeof record.privateKey === 'string'
        ? record.privateKey
        : '';

  if (!projectId || !clientEmail || !rawPrivateKey) {
    throw new FirebaseAdminConfigError(
      'FIREBASE_SERVICE_ACCOUNT_JSON is missing required fields (project_id, client_email, private_key).'
    );
  }

  if (!clientEmail.includes('@') || /\s/.test(clientEmail)) {
    throw new FirebaseAdminConfigError(
      'FIREBASE_SERVICE_ACCOUNT_JSON contains an invalid client_email format.'
    );
  }

  const normalizedPrivateKey = rawPrivateKey.replace(/\\n/g, '\n').trim();
  if (
    !normalizedPrivateKey.includes('-----BEGIN') ||
    !normalizedPrivateKey.includes('PRIVATE KEY-----')
  ) {
    throw new FirebaseAdminConfigError(
      'FIREBASE_SERVICE_ACCOUNT_JSON contains an invalid private_key format.'
    );
  }

  if (projectId !== expectedProjectId) {
    throw new FirebaseAdminConfigError(
      `FIREBASE_SERVICE_ACCOUNT_JSON project_id does not match expected project "${expectedProjectId}".`
    );
  }

  return {
    projectId,
    clientEmail,
    privateKey: normalizedPrivateKey,
  };
}

/**
 * Resolves how Firebase Admin should initialize for the current runtime:
 * 1. If FIREBASE_SERVICE_ACCOUNT_JSON is set, strictly validate and use it (never fall back silently on error).
 * 2. On Vercel without FIREBASE_SERVICE_ACCOUNT_JSON (and without GOOGLE_APPLICATION_CREDENTIALS),
 *    fail closed because Vercel does not provide Google Cloud Application Default Credentials.
 * 3. Otherwise (local dev, Cloud Run, AI Studio), preserve existing Application Default Credentials.
 */
export function resolveFirebaseAdminInitConfig(
  env: Record<string, string | undefined> = process.env,
  expectedProjectId: string = EXPECTED_FIREBASE_PROJECT_ID
): FirebaseAdminInitConfig {
  const projectId = resolveFirebaseProjectId(env, expectedProjectId);
  const rawServiceAccount = env.FIREBASE_SERVICE_ACCOUNT_JSON;

  if (rawServiceAccount !== undefined && rawServiceAccount.trim().length > 0) {
    const serviceAccount = parseFirebaseServiceAccountJson(rawServiceAccount, projectId);
    return {
      mode: 'service_account',
      projectId,
      serviceAccount,
    };
  }

  const hasGoogleAppCreds = Boolean(env.GOOGLE_APPLICATION_CREDENTIALS?.trim());
  if (isVercelRuntime(env) && !hasGoogleAppCreds) {
    throw new FirebaseAdminConfigError(
      'Missing required FIREBASE_SERVICE_ACCOUNT_JSON secret for Vercel runtime.'
    );
  }

  return {
    mode: 'adc',
    projectId,
  };
}

let cachedApp: App | null = null;
let cachedDb: Firestore | null = null;
let cachedAuth: Auth | null = null;

export function getFirebaseAdminApp(): App {
  if (cachedApp) return cachedApp;

  const existingApps = getApps();
  if (existingApps.length > 0) {
    cachedApp = getApp();
    return cachedApp;
  }

  const initConfig = resolveFirebaseAdminInitConfig();
  if (initConfig.mode === 'service_account') {
    const serviceAccountCredential: ServiceAccount = {
      projectId: initConfig.serviceAccount.projectId,
      clientEmail: initConfig.serviceAccount.clientEmail,
      privateKey: initConfig.serviceAccount.privateKey,
    };
    cachedApp = initializeApp({
      credential: cert(serviceAccountCredential),
      projectId: initConfig.projectId,
    });
  } else {
    cachedApp = initializeApp({ projectId: initConfig.projectId });
  }

  return cachedApp;
}

export function getFirebaseAuth(): Auth {
  if (cachedAuth) return cachedAuth;
  const app = getFirebaseAdminApp();
  cachedAuth = getAuth(app);
  return cachedAuth;
}

export function getFirestoreDb(): Firestore {
  if (cachedDb) return cachedDb;
  const app = getFirebaseAdminApp();
  // Existing database ID is (default) in asia-south2
  const db = getFirestore(app);
  db.settings({ ignoreUndefinedProperties: true });
  cachedDb = db;
  return cachedDb;
}

export async function testFirestoreReadConnection(): Promise<{
  connected: boolean;
  projectId: string;
  docCountSample: number;
  error?: string;
}> {
  let projectId = EXPECTED_FIREBASE_PROJECT_ID;
  try {
    projectId = getFirebaseProjectId();
    const db = getFirestoreDb();
    const snap = await db.collection('incidents').limit(1).get();
    return {
      connected: true,
      projectId,
      docCountSample: snap.size,
    };
  } catch (err) {
    const message =
      err instanceof FirebaseAdminConfigError
        ? err.message
        : err instanceof Error
          ? err.message
          : String(err);
    return {
      connected: false,
      projectId,
      docCountSample: 0,
      error: message,
    };
  }
}

export function resetFirebaseAdminCacheForTests(): void {
  cachedApp = null;
  cachedDb = null;
  cachedAuth = null;
}

