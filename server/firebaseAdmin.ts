import { getApp, getApps, initializeApp, type App } from 'firebase-admin/app';
import { getAuth, type Auth } from 'firebase-admin/auth';
import { getFirestore, type Firestore } from 'firebase-admin/firestore';

const DEFAULT_PROJECT_ID = 'floodlens-ea119';

export function getFirebaseProjectId(): string {
  const configured = process.env.FIREBASE_PROJECT_ID?.trim();
  return configured && configured.length > 0 ? configured : DEFAULT_PROJECT_ID;
}

let cachedApp: App | null = null;
let cachedDb: Firestore | null = null;
let cachedAuth: Auth | null = null;

export function getFirebaseAdminApp(): App {
  if (cachedApp) return cachedApp;
  const projectId = getFirebaseProjectId();
  cachedApp = getApps().length ? getApp() : initializeApp({ projectId });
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
  const projectId = getFirebaseProjectId();
  try {
    const db = getFirestoreDb();
    const snap = await db.collection('incidents').limit(1).get();
    return {
      connected: true,
      projectId,
      docCountSample: snap.size,
    };
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    return {
      connected: false,
      projectId,
      docCountSample: 0,
      error: message,
    };
  }
}
