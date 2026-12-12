import type {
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

export async function analyzeIncident(id: string): Promise<Incident> {
  const res = await fetch(`/api/incidents/${encodeURIComponent(id)}/analyze`, {
    method: 'POST',
  });
  const data = await parseJsonResponse<{ incident: Incident }>(res);
  return data.incident;
}

export async function resetDemoData(): Promise<Incident[]> {
  const res = await fetch('/api/reset-demo', { method: 'POST' });
  const data = await parseJsonResponse<{ incidents: Incident[] }>(res);
  return data.incidents;
}
