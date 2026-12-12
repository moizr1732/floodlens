import type {
  CopilotChatRequest,
  CopilotChatResponse,
  CreateIncidentPayload,
  DuplicateReviewPayload,
  HealthStatus,
  Incident,
  UpdateReviewPayload,
} from '../types/incident.ts';

async function parseJsonResponse<T>(res: Response): Promise<T> {
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const message =
      typeof (data as { error?: unknown }).error === 'string'
        ? (data as { error: string }).error
        : `Request failed with status ${res.status}`;
    throw new Error(message);
  }
  return data as T;
}

export async function fetchHealth(): Promise<HealthStatus> {
  const res = await fetch('/api/health');
  return parseJsonResponse<HealthStatus>(res);
}

export async function fetchIncidents(): Promise<Incident[]> {
  const res = await fetch('/api/incidents');
  const data = await parseJsonResponse<{ incidents: Incident[] }>(res);
  return data.incidents;
}

export async function createIncident(payload: CreateIncidentPayload): Promise<Incident> {
  const res = await fetch('/api/incidents', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  const data = await parseJsonResponse<{ incident: Incident }>(res);
  return data.incident;
}

export async function updateIncidentReview(
  id: string,
  payload: UpdateReviewPayload
): Promise<Incident> {
  const res = await fetch(`/api/incidents/${encodeURIComponent(id)}/review`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  const data = await parseJsonResponse<{ incident: Incident }>(res);
  return data.incident;
}

export async function submitDuplicateReview(
  id: string,
  payload: DuplicateReviewPayload
): Promise<Incident> {
  const res = await fetch(`/api/incidents/${encodeURIComponent(id)}/duplicate-review`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  const data = await parseJsonResponse<{ incident: Incident }>(res);
  return data.incident;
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

export async function analyzeIncident(id: string): Promise<Incident> {
  const res = await fetch(`/api/incidents/${encodeURIComponent(id)}/analyze`, {
    method: 'POST',
  });
  const raw = (await res.json().catch(() => ({}))) as {
    error?: unknown;
    code?: unknown;
    incident?: Incident;
  };

  if (!res.ok) {
    const code = typeof raw.code === 'string' ? raw.code : undefined;
    const serverMessage =
      typeof raw.error === 'string' && raw.error.trim().length > 0 ? raw.error.trim() : undefined;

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
  const res = await fetch('/api/copilot/chat', {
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
    if (res.status === 429 || code === 'GEMINI_RATE_LIMITED') {
      throw new CopilotApiError(COPILOT_QUOTA_ERROR_MESSAGE, 429, code ?? 'GEMINI_RATE_LIMITED');
    }
    const message =
      typeof raw.error === 'string' && raw.error.trim().length > 0
        ? raw.error
        : `Request failed with status ${res.status}`;
    throw new CopilotApiError(message, res.status, code);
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
  const res = await fetch('/api/reset-demo', { method: 'POST' });
  const data = await parseJsonResponse<{ incidents: Incident[] }>(res);
  return data.incidents;
}
