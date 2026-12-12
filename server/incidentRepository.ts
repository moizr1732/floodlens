import fs from 'fs';
import { createDemoIncidents } from './demoData.ts';
import {
  FirebaseAdminConfigError,
  getFirebaseProjectId,
  getFirestoreDb,
  isVercelRuntime,
} from './firebaseAdmin.ts';
import { MAX_FIRESTORE_SERIALIZED_BYTES } from './imageValidation.ts';
import type { Incident } from '../src/types/incident.ts';

const DATA_FILE = '/tmp/floodlens-incidents.json';
const COLLECTION_NAME = 'incidents';

export function getSerializedDocBytes(doc: unknown): number {
  return Buffer.byteLength(JSON.stringify(doc), 'utf8');
}

function readLocalFallback(): Incident[] {
  try {
    if (fs.existsSync(DATA_FILE)) {
      const raw = fs.readFileSync(DATA_FILE, 'utf-8');
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed) && parsed.length > 0) {
        return parsed as Incident[];
      }
    }
  } catch {
    // Fall back to fresh synthetic demo seed
  }
  const seeded = createDemoIncidents();
  writeLocalFallback(seeded);
  return seeded;
}

function writeLocalFallback(items: Incident[]): void {
  try {
    fs.writeFileSync(DATA_FILE, JSON.stringify(items, null, 2), 'utf-8');
  } catch {
    // Keep operating even if /tmp write fails
  }
}

function sortNewestFirst(items: Incident[]): Incident[] {
  return [...items].sort(
    (a, b) => new Date(b.reportedAt).getTime() - new Date(a.reportedAt).getTime()
  );
}

function stripUndefined<T>(obj: T): T {
  return JSON.parse(JSON.stringify(obj)) as T;
}

export class FirestoreDocumentSizeError extends Error {
  statusCode: number;

  constructor(byteSize: number, limitBytes = MAX_FIRESTORE_SERIALIZED_BYTES) {
    super(
      `Incident document (${Math.round(
        byteSize / 1024
      )} KB) exceeds the safe 920 KB Firestore document limit. Use a smaller photo or shorter description.`
    );
    this.statusCode = 400;
  }
}

export class FirestoreUnavailableError extends Error {
  statusCode: number;
  code: string;

  constructor(message = 'Database service is temporarily unavailable. Please try again shortly.') {
    super(message);
    this.name = 'FirestoreUnavailableError';
    this.statusCode = 503;
    this.code = 'FIRESTORE_UNAVAILABLE';
  }
}

export function isStrictFirestoreEnvironment(
  env: Record<string, string | undefined> = process.env
): boolean {
  return env.NODE_ENV === 'production' || isVercelRuntime(env);
}

export function prepareFirestoreDoc(incident: Incident): Record<string, unknown> {
  const clean = stripUndefined(incident);
  const byteSize = getSerializedDocBytes(clean);
  if (byteSize > MAX_FIRESTORE_SERIALIZED_BYTES) {
    throw new FirestoreDocumentSizeError(byteSize, MAX_FIRESTORE_SERIALIZED_BYTES);
  }
  return clean as unknown as Record<string, unknown>;
}

export async function listIncidents(options?: {
  getDb?: typeof getFirestoreDb;
  env?: Record<string, string | undefined>;
}): Promise<{
  incidents: Incident[];
  source: 'firestore' | 'json_fallback';
  error?: string;
}> {
  const isStrict = isStrictFirestoreEnvironment(options?.env);
  const resolveDb = options?.getDb ?? getFirestoreDb;
  try {
    const db = resolveDb();
    const colRef = db.collection(COLLECTION_NAME);
    const snapshot = await colRef.orderBy('reportedAt', 'desc').limit(100).get();

    if (snapshot.empty) {
      if (isStrict) {
        return { incidents: [], source: 'firestore' };
      }
      const seeded = createDemoIncidents();
      const batch = db.batch();
      for (const item of seeded) {
        batch.set(colRef.doc(item.id), prepareFirestoreDoc(item));
      }
      await batch.commit();
      writeLocalFallback(seeded);
      return { incidents: sortNewestFirst(seeded), source: 'firestore' };
    }

    const docs = snapshot.docs.map((doc) => doc.data() as Incident);
    const sorted = sortNewestFirst(docs);
    if (!isStrict) {
      writeLocalFallback(sorted);
    }
    return { incidents: sorted, source: 'firestore' };
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    if (isStrict || err instanceof FirebaseAdminConfigError) {
      console.error(`[FloodLens] Production Firestore read failed:`, message);
      throw new FirestoreUnavailableError();
    }
    console.error(
      `[FloodLens] Firestore read failed, serving JSON fallback (${getFirebaseProjectId()}):`,
      message
    );
    return {
      incidents: sortNewestFirst(readLocalFallback()),
      source: 'json_fallback',
      error: message,
    };
  }
}

export async function getIncidentById(
  id: string,
  options?: {
    getDb?: typeof getFirestoreDb;
    env?: Record<string, string | undefined>;
  }
): Promise<Incident | null> {
  const isStrict = isStrictFirestoreEnvironment(options?.env);
  const resolveDb = options?.getDb ?? getFirestoreDb;
  try {
    const db = resolveDb();
    const docSnap = await db.collection(COLLECTION_NAME).doc(id).get();
    if (docSnap.exists) {
      return docSnap.data() as Incident;
    }
    if (isStrict) {
      return null;
    }
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    console.error(`[FloodLens] Firestore getIncidentById failed for ${id}:`, message);
    if (isStrict || err instanceof FirebaseAdminConfigError) {
      throw new FirestoreUnavailableError();
    }
  }
  const local = readLocalFallback();
  return local.find((item) => item.id === id) ?? null;
}

export async function saveNewIncident(incident: Incident): Promise<{
  incident: Incident;
  persistedTo: 'firestore' | 'json_fallback';
}> {
  const isStrict = isStrictFirestoreEnvironment();
  const firestoreDoc = prepareFirestoreDoc(incident);

  if (!isStrict) {
    const local = readLocalFallback().filter((item) => item.id !== incident.id);
    writeLocalFallback(sortNewestFirst([incident, ...local]));
  }

  try {
    const db = getFirestoreDb();
    await db.collection(COLLECTION_NAME).doc(incident.id).set(firestoreDoc);
    return { incident, persistedTo: 'firestore' };
  } catch (err) {
    if (err instanceof FirestoreDocumentSizeError) {
      throw err;
    }
    const message = err instanceof Error ? err.message : String(err);
    console.error(`[FloodLens] Firestore saveNewIncident failed for ${incident.id}:`, message);
    if (isStrict || err instanceof FirebaseAdminConfigError) {
      throw new FirestoreUnavailableError();
    }
    return { incident, persistedTo: 'json_fallback' };
  }
}

export async function updateIncidentRecord(incident: Incident): Promise<{
  incident: Incident;
  persistedTo: 'firestore' | 'json_fallback';
}> {
  const isStrict = isStrictFirestoreEnvironment();
  const firestoreDoc = prepareFirestoreDoc(incident);

  if (!isStrict) {
    const local = readLocalFallback();
    const idx = local.findIndex((item) => item.id === incident.id);
    if (idx >= 0) {
      local[idx] = incident;
      writeLocalFallback(sortNewestFirst(local));
    } else {
      writeLocalFallback(sortNewestFirst([incident, ...local]));
    }
  }

  try {
    const db = getFirestoreDb();
    await db.collection(COLLECTION_NAME).doc(incident.id).set(firestoreDoc);
    return { incident, persistedTo: 'firestore' };
  } catch (err) {
    if (err instanceof FirestoreDocumentSizeError) {
      throw err;
    }
    const message = err instanceof Error ? err.message : String(err);
    console.error(`[FloodLens] Firestore updateIncidentRecord failed for ${incident.id}:`, message);
    if (isStrict || err instanceof FirebaseAdminConfigError) {
      throw new FirestoreUnavailableError();
    }
    return { incident, persistedTo: 'json_fallback' };
  }
}

export async function resetDemoIncidents(): Promise<{
  incidents: Incident[];
  persistedTo: 'firestore' | 'json_fallback';
}> {
  const isStrict = isStrictFirestoreEnvironment();
  const seeded = sortNewestFirst(createDemoIncidents());
  if (!isStrict) {
    writeLocalFallback(seeded);
  }

  try {
    const db = getFirestoreDb();
    const colRef = db.collection(COLLECTION_NAME);
    const existing = await colRef.limit(500).get();
    const batch = db.batch();
    for (const doc of existing.docs) {
      batch.delete(doc.ref);
    }
    for (const item of seeded) {
      batch.set(colRef.doc(item.id), prepareFirestoreDoc(item));
    }
    await batch.commit();
    return { incidents: seeded, persistedTo: 'firestore' };
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    console.error('[FloodLens] Firestore resetDemoIncidents failed:', message);
    if (isStrict || err instanceof FirebaseAdminConfigError) {
      throw new FirestoreUnavailableError();
    }
    return { incidents: seeded, persistedTo: 'json_fallback' };
  }
}
