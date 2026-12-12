export type SeverityLevel = 'critical' | 'high' | 'medium' | 'low';

export type ReviewStatus = 'unverified' | 'in_review' | 'verified' | 'dismissed';

export type HazardCategory =
  | 'Road Flooding'
  | 'River Overflow'
  | 'Drainage Backup'
  | 'Coastal Surge'
  | 'Infrastructure Risk';

export type ConfidenceLevel = 'low' | 'moderate' | 'high';

export type DuplicateStatus =
  | 'none'
  | 'possible_duplicate'
  | 'confirmed_duplicate'
  | 'not_duplicate';

export type DuplicateRelationship =
  | 'likely_same_incident'
  | 'related_nearby_event'
  | 'distinct_incidents';

export type DuplicateDetectionSource =
  | 'deterministic_only'
  | 'deterministic_plus_gemini';

export interface DuplicateCandidate {
  candidateIncidentId: string;
  candidateTitle: string;
  candidateCategory: HazardCategory;
  candidateSeverity: SeverityLevel;
  candidateReviewStatus: ReviewStatus;
  candidateReportedAt: string;
  candidateLocationName: string;
  relationship: DuplicateRelationship;
  confidence: ConfidenceLevel;
  matchScore: number;
  distanceMeters: number | null;
  timeDeltaMinutes: number | null;
  source: DuplicateDetectionSource;
  explanation: string;
  matchingCues: string[];
  differingCues: string[];
  evidenceCompared: boolean;
}

export type DuplicateAiComparisonStatus =
  | 'completed'
  | 'partial'
  | 'unavailable'
  | 'not_needed';

export interface GeminiPairwiseComparison {
  relationship: DuplicateRelationship;
  confidence: ConfidenceLevel;
  explanation: string;
  matchingCues: string[];
  differingCues: string[];
  evidenceCompared: boolean;
}

export interface DuplicateAssessment {
  status: DuplicateStatus;
  candidates: DuplicateCandidate[];
  primaryIncidentId?: string;
  reviewedBy?: string;
  reviewedByUid?: string;
  reviewedAt?: string;
  reviewNote?: string;
  lastCheckedAt: string;
  aiComparisonStatus?: DuplicateAiComparisonStatus;
  aiComparisonNote?: string;
}

export interface DuplicateReviewPayload {
  decision: 'confirmed_duplicate' | 'not_duplicate';
  primaryIncidentId?: string;
  reviewerName: string;
  reviewNote?: string;
}

export interface GeminiAnalysis {
  summary: string;
  observedHazards: string[];
  estimatedWaterDepth: string;
  suggestedSeverity: SeverityLevel;
  confidenceLevel: ConfidenceLevel;
  uncertaintyFactors: string[];
  recommendedVerificationSteps: string[];
  modelUsed: string;
  analyzedAt: string;
}

export interface AuditEntry {
  id: string;
  timestamp: string;
  actor: string;
  action: string;
  note?: string;
}

export interface Incident {
  id: string;
  title: string;
  description: string;
  category: HazardCategory;
  severity: SeverityLevel;
  reviewStatus: ReviewStatus;
  isDemo: boolean;
  locationName: string;
  sector: string;
  latitude: number;
  longitude: number;
  reportedBy: string;
  submittedByUid?: string;
  reportedAt: string;
  updatedAt: string;
  evidenceImageUrl?: string;
  evidenceCaption?: string;
  aiAnalysis: GeminiAnalysis | null;
  analysisError?: string | null;
  reviewerNotes?: string;
  reviewedByUid?: string;
  duplicateAssessment?: DuplicateAssessment;
  auditLog: AuditEntry[];
}

export interface CreateIncidentPayload {
  title: string;
  description: string;
  category: HazardCategory;
  severity: SeverityLevel;
  locationName: string;
  sector: string;
  latitude: number;
  longitude: number;
  reportedBy: string;
  evidenceImageDataUrl?: string;
  evidenceCaption?: string;
  runAiAnalysis?: boolean;
}

export interface UpdateReviewPayload {
  reviewStatus: ReviewStatus;
  severity?: SeverityLevel;
  reviewerName: string;
  reviewerNotes: string;
}

export interface HealthStatus {
  status: 'ok';
  geminiConfigured: boolean;
  persistenceMode: string;
  integrations: {
    gemini: { ready: boolean; mode: string };
    firestore: { ready: boolean; mode: string };
    storage: { ready: boolean; mode: string };
    googleMaps: { ready: boolean; mode: string };
  };
}

export type CopilotMessageRole = 'user' | 'assistant';

export interface CopilotHistoryMessage {
  role: CopilotMessageRole;
  content: string;
}

export interface CopilotChatRequest {
  message: string;
  history?: CopilotHistoryMessage[];
}

export interface CopilotChatResponse {
  answer: string;
  referencedIncidentIds: string[];
  incidentCountAnalyzed: number;
  modelUsed: string;
  generatedAt: string;
}

export type UserRole = 'citizen' | 'reviewer' | 'admin';

export interface AuthenticatedUser {
  uid: string;
  email: string | null;
  emailVerified: boolean;
  displayName: string | null;
  role: UserRole;
  isAnonymous: boolean;
}

