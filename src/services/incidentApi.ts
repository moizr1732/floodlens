import { getCurrentFirebaseIdToken } from './firebaseClient.ts';
import type {
  AuthenticatedUser,
  CopilotChatRequest,
  CopilotChatResponse,
  CreateIncidentPayload,
  DuplicateReviewPayload,
  HealthStatus,
  Incident,
  UpdateReviewPayload,
  UserRole,
} from '../types/incident.ts';

export type AuthTokenProvider = (forceRefresh?: boolean) => Promise<string | null>;

export const AUTH_REQUIRED_USER_MESSAGE =
  'Please sign in to perform this action.';
export const AUTH_EXPIRED_USER_MESSAGE =
  'Your session has expired or could not be verified. Please sign in again.';
export const FORBIDDEN_USER_MESSAGE =
  'You do not have permission to perform this action. Reviewer access is required.';

const VALID_USER_ROLES = new Set<UserRole>(['citizen', 'reviewer', 'admin']);

let customTokenProvider: AuthTokenProvider | null = null;

/**
 * Registers an active Firebase ID-token provider (used by AuthProvider and tests).
 * Pass null to revert to the default Firebase client SDK token getter.
 * Never persists tokens to localStorage or logs token values.
 */
export function setAuthTokenProvider(provider: AuthTokenProvider | null): void {
  customTokenProvider = provider;
}

async function resolveActiveAuthToken(forceRefresh = false): Promise<string | null> {
  const provider: AuthTokenProvider =
    customTokenProvider ?? ((refresh) => getCurrentFirebaseIdToken(refresh));
  try {
    const token = await provider(forceRefresh);
    return typeof token === 'string' && token.trim().length > 0 ? token.trim() : null;
  } catch {
    return null;
  }
}

export const GEMINI_ANALYSIS_QUOTA_ERROR_MESSAGE =
  'Gemini is temporarily unavailable because the AI service has reached its usage limit. Please try again later.';

export class IncidentApiError extends Error {
  status: number;
  code?: string;

  constructor(message: string, status: number, code?: string) {
    super(message);
    this.name = 'IncidentApiError';
    this.status = status;
    this.code = code;
  }
}

function buildAuthHeaders(
  baseHeaders: Record<string, string> | undefined,
  token: string | null
): Record<string, string> {
  const headers: Record<string, string> = { ...(baseHeaders ?? {}) };
  if (token) {
    headers.Authorization = `Bearer ${token}`;
  }
  return headers;
}

/**
 * Sends a request to a protected API endpoint with `Authorization: Bearer <token>`.
 * Performs at most ONE forced token refresh if an authenticated request returns HTTP 401.
 * Never retries 401 when unauthenticated, never retries 403, and never logs tokens/headers.
 */
async function fetchProtected(
  url: string,
  options: {
    method?: string;
    headers?: Record<string, string>;
    body?: string;
    explicitToken?: string;
    allowSingleRefresh?: boolean;
  } = {}
): Promise<{ response: Response; hadToken: boolean }> {
  const initialToken =
    options.explicitToken !== undefined
      ? options.explicitToken.trim() || null
      : await resolveActiveAuthToken(false);

  const send = (token: string | null) => {
    const headers = buildAuthHeaders(options.headers, token);
    const init: RequestInit = {};
    if (options.method) init.method = options.method;
    if (Object.keys(headers).length > 0) init.headers = headers;
    if (options.body !== undefined) init.body = options.body;
    return fetch(url, init);
  };

  let response = await send(initialToken);

  const canRefreshOnce =
    response.status === 401 &&
    initialToken !== null &&
    options.explicitToken === undefined &&
    options.allowSingleRefresh !== false;

  if (canRefreshOnce) {
    const refreshedToken = await resolveActiveAuthToken(true);
    if (refreshedToken && refreshedToken !== initialToken) {
      response = await send(refreshedToken);
    }
  }

  return { response, hadToken: initialToken !== null };
}

function formatAuthStatusMessage(
  status: number,
  serverMessage: string | undefined,
  hadToken: boolean
): string {
  if (status === 401) {
    return hadToken ? AUTH_EXPIRED_USER_MESSAGE : AUTH_REQUIRED_USER_MESSAGE;
  }
  if (status === 403) {
    if (serverMessage && /production|disabled/i.test(serverMessage)) {
      return serverMessage;
    }
    return FORBIDDEN_USER_MESSAGE;
  }
  return serverMessage ?? `Request failed with status ${status}`;
}

async function parseJsonResponse<T>(res: Response, hadToken = false): Promise<T> {
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const raw = data as { error?: unknown; code?: unknown };
    const code = typeof raw.code === 'string' ? raw.code : undefined;
    const serverMessage =
      typeof raw.error === 'string' && raw.error.trim().length > 0 ? raw.error.trim() : undefined;

    if (res.status === 401 || res.status === 403) {
      throw new IncidentApiError(
        formatAuthStatusMessage(res.status, serverMessage, hadToken),
        res.status,
        code ?? (res.status === 401 ? (hadToken ? 'AUTH_EXPIRED' : 'AUTH_REQUIRED') : 'FORBIDDEN')
      );
    }

    throw new IncidentApiError(
      serverMessage ?? `Request failed with status ${res.status}`,
      res.status,
      code
    );
  }
  return data as T;
}

/**
 * Public endpoint: never attaches Authorization headers.
 */
export async function fetchHealth(): Promise<HealthStatus> {
  const res = await fetch('/api/health');
  return parseJsonResponse<HealthStatus>(res);
}

/**
 * Public endpoint: never attaches Authorization headers.
 */
export async function fetchIncidents(): Promise<Incident[]> {
  const res = await fetch('/api/incidents');
  const data = await parseJsonResponse<{ incidents: Incident[] }>(res);
  return data.incidents;
}

/**
 * Protected endpoint: retrieves the server-verified identity and authoritative role.
 * Validates the response strictly and never falls back to browser-supplied role values.
 */
export async function fetchCurrentAuthUser(explicitToken?: string): Promise<AuthenticatedUser> {
  const { response, hadToken } = await fetchProtected('/api/auth/me', {
    method: 'GET',
    explicitToken,
    allowSingleRefresh: explicitToken === undefined,
  });
  const data = await parseJsonResponse<{ user?: unknown }>(response, hadToken);
  const candidate = data.user as Partial<AuthenticatedUser> | undefined;

  if (
    !candidate ||
    typeof candidate !== 'object' ||
    typeof candidate.uid !== 'string' ||
    candidate.uid.trim().length === 0 ||
    typeof candidate.role !== 'string' ||
    !VALID_USER_ROLES.has(candidate.role as UserRole)
  ) {
    throw new IncidentApiError(
      'Unable to verify your account identity. Please sign in again.',
      502,
      'INVALID_AUTH_RESPONSE'
    );
  }

  return {
    uid: candidate.uid.trim(),
    email: typeof candidate.email === 'string' ? candidate.email : null,
    emailVerified: candidate.emailVerified === true,
    displayName: typeof candidate.displayName === 'string' ? candidate.displayName : null,
    role: candidate.role as UserRole,
    isAnonymous: candidate.isAnonymous === true,
  };
}

export async function createIncident(payload: CreateIncidentPayload): Promise<Incident> {
  const { response, hadToken } = await fetchProtected('/api/incidents', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  const data = await parseJsonResponse<{ incident: Incident }>(response, hadToken);
  return data.incident;
}

export async function updateIncidentReview(
  id: string,
  payload: UpdateReviewPayload
): Promise<Incident> {
  const { response, hadToken } = await fetchProtected(
    `/api/incidents/${encodeURIComponent(id)}/review`,
    {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    }
  );
  const data = await parseJsonResponse<{ incident: Incident }>(response, hadToken);
  return data.incident;
}

export async function submitDuplicateReview(
  id: string,
  payload: DuplicateReviewPayload
): Promise<Incident> {
  const { response, hadToken } = await fetchProtected(
    `/api/incidents/${encodeURIComponent(id)}/duplicate-review`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    }
  );
  const data = await parseJsonResponse<{ incident: Incident }>(response, hadToken);
  return data.incident;
}

export async function analyzeIncident(id: string): Promise<Incident> {
  const { response: res, hadToken } = await fetchProtected(
    `/api/incidents/${encodeURIComponent(id)}/analyze`,
    {
      method: 'POST',
    }
  );
  const raw = (await res.json().catch(() => ({}))) as {
    error?: unknown;
    code?: unknown;
    incident?: Incident;
  };

  if (!res.ok) {
    const code = typeof raw.code === 'string' ? raw.code : undefined;
    const serverMessage =
      typeof raw.error === 'string' && raw.error.trim().length > 0 ? raw.error.trim() : undefined;

    if (res.status === 401 || res.status === 403) {
      throw new IncidentApiError(
        formatAuthStatusMessage(res.status, serverMessage, hadToken),
        res.status,
        code ?? (res.status === 401 ? (hadToken ? 'AUTH_EXPIRED' : 'AUTH_REQUIRED') : 'FORBIDDEN')
      );
    }

    if (code === 'GEMINI_RATE_LIMITED' || (res.status === 429 && !serverMessage)) {
      throw new IncidentApiError(
        GEMINI_ANALYSIS_QUOTA_ERROR_MESSAGE,
        429,
        code ?? 'GEMINI_RATE_LIMITED'
      );
    }

    throw new IncidentApiError(
      serverMessage ?? `Gemini analysis failed with status ${res.status}. Please try again.`,
      res.status,
      code
    );
  }

  if (!raw.incident) {
    throw new IncidentApiError(
      'Received an unexpected response while updating incident analysis. Please try again.',
      502,
      'INVALID_RESPONSE'
    );
  }

  return raw.incident;
}

export const COPILOT_QUOTA_ERROR_MESSAGE =
  'Copilot is temporarily unavailable because the AI service has reached its usage limit. Please try again later.';

export class CopilotApiError extends Error {
  status: number;
  code?: string;

  constructor(message: string, status: number, code?: string) {
    super(message);
    this.name = 'CopilotApiError';
    this.status = status;
    this.code = code;
  }
}

export async function sendCopilotMessage(
  payload: CopilotChatRequest
): Promise<CopilotChatResponse> {
  const { response: res, hadToken } = await fetchProtected('/api/copilot/chat', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  const raw = (await res.json().catch(() => ({}))) as {
    error?: unknown;
    code?: unknown;
  } & Partial<CopilotChatResponse>;

  if (!res.ok) {
    const code = typeof raw.code === 'string' ? raw.code : undefined;
    const serverMessage =
      typeof raw.error === 'string' && raw.error.trim().length > 0 ? raw.error.trim() : undefined;

    if (res.status === 401 || res.status === 403) {
      throw new CopilotApiError(
        formatAuthStatusMessage(res.status, serverMessage, hadToken),
        res.status,
        code ?? (res.status === 401 ? (hadToken ? 'AUTH_EXPIRED' : 'AUTH_REQUIRED') : 'FORBIDDEN')
      );
    }

    if (res.status === 429 || code === 'GEMINI_RATE_LIMITED') {
      throw new CopilotApiError(COPILOT_QUOTA_ERROR_MESSAGE, 429, code ?? 'GEMINI_RATE_LIMITED');
    }

    throw new CopilotApiError(
      serverMessage ?? `Request failed with status ${res.status}`,
      res.status,
      code
    );
  }

  if (typeof raw.answer !== 'string' || raw.answer.trim().length === 0) {
    throw new CopilotApiError(
      'Copilot returned an unexpected response format. Please try again.',
      502,
      'INVALID_RESPONSE'
    );
  }
  return {
    answer: raw.answer.trim(),
    referencedIncidentIds: Array.isArray(raw.referencedIncidentIds)
      ? raw.referencedIncidentIds.filter((id): id is string => typeof id === 'string')
      : [],
    incidentCountAnalyzed:
      typeof raw.incidentCountAnalyzed === 'number' ? raw.incidentCountAnalyzed : 0,
    modelUsed: typeof raw.modelUsed === 'string' ? raw.modelUsed : 'gemini',
    generatedAt:
      typeof raw.generatedAt === 'string' ? raw.generatedAt : new Date().toISOString(),
  };
}

export async function resetDemoData(): Promise<Incident[]> {
  const { response, hadToken } = await fetchProtected('/api/reset-demo', {
    method: 'POST',
  });
  const data = await parseJsonResponse<{ incidents: Incident[] }>(response, hadToken);
  return data.incidents;
}
