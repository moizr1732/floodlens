import { useEffect, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import {
  AlertCircle,
  ArrowLeft,
  CheckCircle2,
  ClipboardCheck,
  Clock,
  Cpu,
  FileText,
  HelpCircle,
  Loader2,
  Lock,
  LogIn,
  MapPin,
  Maximize2,
  ShieldAlert,
  UserCheck,
  X,
} from 'lucide-react';
import { isReviewerRole } from '../components/AuthModal.tsx';
import { DuplicateAssessmentPanel } from '../components/DuplicateAssessmentPanel.tsx';
import { EvidenceImage } from '../components/EvidenceImage.tsx';
import {
  DuplicateStatusIndicator,
  formatRelativeTime,
  RecordOriginIndicator,
  ReviewStatusIndicator,
  SeverityIndicator,
} from '../components/SeverityIndicator.tsx';
import type {
  ConfidenceLevel,
  DuplicateReviewPayload,
  Incident,
  UserRole,
} from '../types/incident.ts';

interface IncidentDetailsPageProps {
  incident: Incident | null;
  allIncidents: Incident[];
  geminiConfigured: boolean;
  onBack: () => void;
  onSelectIncident: (id: string) => void;
  onOpenReview: (id: string) => void;
  onRunAnalysis: (id: string) => Promise<void>;
  onSubmitDuplicateReview: (id: string, payload: DuplicateReviewPayload) => Promise<void>;
  isAuthenticated?: boolean;
  userRole?: UserRole | null;
  onRequireAuth?: () => void;
}

const CONFIDENCE_META: Record<
  ConfidenceLevel,
  { label: string; colorClass: string; segments: number }
> = {
  high: { label: 'High Confidence', colorClass: 'text-[#15803D]', segments: 3 },
  moderate: { label: 'Moderate Confidence', colorClass: 'text-[#B45309]', segments: 2 },
  low: { label: 'Low Confidence', colorClass: 'text-[#B91C1C]', segments: 1 },
};

function isValidCoordinatePair(lat: number, lon: number): boolean {
  return (
    Number.isFinite(lat) &&
    Number.isFinite(lon) &&
    lat >= -90 &&
    lat <= 90 &&
    lon >= -180 &&
    lon <= 180
  );
}

export function IncidentDetailsPage({
  incident,
  allIncidents,
  geminiConfigured,
  onBack,
  onSelectIncident,
  onOpenReview,
  onRunAnalysis,
  onSubmitDuplicateReview,
  isAuthenticated = false,
  userRole = null,
  onRequireAuth,
}: IncidentDetailsPageProps) {
  const canReview = Boolean(isAuthenticated) && isReviewerRole(userRole);
  const [analyzing, setAnalyzing] = useState(false);
  const [analysisError, setAnalysisError] = useState<string | null>(null);
  const [analysisErrorIsQuota, setAnalysisErrorIsQuota] = useState(false);
  const [lightboxOpen, setLightboxOpen] = useState(false);

  const expandButtonRef = useRef<HTMLButtonElement | null>(null);
  const closeButtonRef = useRef<HTMLButtonElement | null>(null);

  // Close lightbox and clear stale local error when switching incidents
  useEffect(() => {
    setLightboxOpen(false);
    setAnalysisError(null);
    setAnalysisErrorIsQuota(false);
  }, [incident?.id]);

  // Keyboard accessibility for evidence lightbox (Escape closes, focus management)
  useEffect(() => {
    if (!lightboxOpen) return;
    closeButtonRef.current?.focus();

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setLightboxOpen(false);
        expandButtonRef.current?.focus();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [lightboxOpen]);

  const closeLightbox = () => {
    setLightboxOpen(false);
    expandButtonRef.current?.focus();
  };

  if (!incident) {
    return (
      <div className="bg-white border border-slate-200/90 rounded-xl p-10 text-center space-y-3 max-w-lg mx-auto my-6">
        <p className="text-base font-bold text-[#0F2740]">No incident selected</p>
        <p className="text-sm text-slate-500">
          Choose an incident from the queue or live map to inspect original evidence, AI analysis,
          and human verification records.
        </p>
        <button
          type="button"
          onClick={onBack}
          className="mt-2 inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-[#0F9488] hover:bg-[#0D7F75] text-white text-sm font-semibold transition-colors cursor-pointer"
        >
          <ArrowLeft className="w-4 h-4" aria-hidden="true" />
          <span>Back to Incident Queue</span>
        </button>
      </div>
    );
  }

  const handleAnalyze = async () => {
    if (!canReview) return;
    setAnalyzing(true);
    setAnalysisError(null);
    setAnalysisErrorIsQuota(false);
    try {
      await onRunAnalysis(incident.id);
    } catch (err) {
      const apiErr = err as { status?: unknown; code?: unknown };
      const isQuota = apiErr?.status === 429 || apiErr?.code === 'GEMINI_RATE_LIMITED';
      setAnalysisErrorIsQuota(isQuota);
      setAnalysisError(
        err instanceof Error ? err.message : 'Unable to complete Gemini analysis.'
      );
    } finally {
      setAnalyzing(false);
    }
  };

  const displayError = analysisError || incident.analysisError;
  const isQuotaErrorBanner =
    analysisErrorIsQuota ||
    (typeof displayError === 'string' && displayError.toLowerCase().includes('usage limit'));
  const hasCoords = isValidCoordinatePair(incident.latitude, incident.longitude);
  const aiDiffersOnSeverity =
    incident.aiAnalysis && incident.aiAnalysis.suggestedSeverity !== incident.severity;
  const confidenceMeta = incident.aiAnalysis
    ? CONFIDENCE_META[incident.aiAnalysis.confidenceLevel]
    : null;

  return (
    <div className="space-y-6">
      {/* Investigation Header Bar */}
      <header className="bg-white border border-slate-200/90 rounded-xl p-5 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div className="space-y-2.5 min-w-0">
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-slate-500">
            <button
              type="button"
              onClick={onBack}
              className="inline-flex items-center gap-1 font-semibold text-[#0F9488] hover:text-[#0D7F75] cursor-pointer"
            >
              <ArrowLeft className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Incident Queue</span>
            </button>
            <span className="text-slate-300" aria-hidden="true">
              /
            </span>
            <span className="font-mono font-semibold text-[#0F2740]">{incident.id}</span>
            <span className="text-slate-300" aria-hidden="true">
              ·
            </span>
            <RecordOriginIndicator isDemo={incident.isDemo} />
            <span className="text-slate-300" aria-hidden="true">
              ·
            </span>
            <span>{incident.category}</span>
          </div>

          <h2 className="text-xl sm:text-2xl font-bold text-[#0F2740] leading-tight">
            {incident.title}
          </h2>

          <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 text-xs">
            <SeverityIndicator severity={incident.severity} />
            <ReviewStatusIndicator status={incident.reviewStatus} />
            {incident.duplicateAssessment &&
              incident.duplicateAssessment.status !== 'none' && (
                <DuplicateStatusIndicator status={incident.duplicateAssessment.status} />
              )}
            <span className="text-slate-500 tabular-nums">
              Reported {formatRelativeTime(incident.reportedAt)} by{' '}
              <strong className="font-medium text-slate-700">{incident.reportedBy}</strong>
            </span>
          </div>
        </div>

        <div className="flex flex-col sm:flex-row sm:flex-wrap items-stretch sm:items-center gap-2.5 shrink-0 w-full lg:w-auto">
          <button
            type="button"
            onClick={handleAnalyze}
            disabled={analyzing || !canReview}
            title={
              canReview
                ? undefined
                : isAuthenticated
                  ? 'Reviewer or admin permissions are required to run Gemini analysis'
                  : 'Sign in with a reviewer account to run Gemini analysis'
            }
            className="w-full sm:w-auto inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-lg bg-[#0F9488] hover:bg-[#0D7F75] disabled:opacity-55 text-white text-sm font-semibold transition-colors whitespace-nowrap cursor-pointer disabled:cursor-not-allowed"
          >
            {analyzing ? (
              <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
            ) : (
              <Cpu className="w-4 h-4" aria-hidden="true" />
            )}
            <span>
              {analyzing
                ? 'Analyzing...'
                : incident.aiAnalysis
                  ? 'Re-run Gemini Analysis'
                  : 'Run Gemini Analysis'}
            </span>
          </button>

          <button
            type="button"
            onClick={() => onOpenReview(incident.id)}
            className="w-full sm:w-auto inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-[#0F2740] text-sm font-semibold transition-colors whitespace-nowrap cursor-pointer"
          >
            <ClipboardCheck className="w-4 h-4 text-[#0F2740]" aria-hidden="true" />
            <span>Human Review</span>
          </button>
        </div>
      </header>

      {/* Main 2-Column Investigation Split */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* LEFT: Original Citizen Report & Evidence Viewer (Unaltered) */}
        <section
          aria-label="Original citizen report and field evidence"
          className="lg:col-span-6 bg-white border border-slate-200/90 rounded-xl overflow-hidden"
        >
          <div className="px-5 py-4 border-b border-slate-200/80 flex items-center justify-between gap-3">
            <div className="flex items-center gap-2">
              <FileText className="w-4 h-4 text-[#0F2740] shrink-0" aria-hidden="true" />
              <div>
                <h3 className="text-base font-bold text-[#0F2740]">
                  Original Field Report &amp; Evidence
                </h3>
                <p className="text-xs text-slate-500 mt-0.5">
                  Preserved verbatim as submitted — never overwritten by AI
                </p>
              </div>
            </div>
            <RecordOriginIndicator isDemo={incident.isDemo} />
          </div>

          <div className="p-5 space-y-5">
            {/* Evidence Viewer with Dark Frame & Click-to-Expand Lightbox */}
            {incident.evidenceImageUrl ? (
              <div className="rounded-xl overflow-hidden bg-[#0B1D30] border border-[#173A59]">
                <div className="relative group">
                  <button
                    ref={expandButtonRef}
                    type="button"
                    onClick={() => setLightboxOpen(true)}
                    className="block w-full text-left cursor-zoom-in focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-[#5EEAD4]"
                    aria-label="Expand field evidence photograph in fullscreen lightbox"
                  >
                    <EvidenceImage
                      src={incident.evidenceImageUrl}
                      alt={incident.evidenceCaption || incident.title}
                      className="w-full h-72 sm:h-80 object-cover rounded-none border-0 bg-[#0B1D30]"
                    />
                  </button>

                  <div className="px-4 py-2.5 bg-[#0F2740] border-t border-white/10 flex items-center justify-between gap-3 text-xs">
                    <p className="text-slate-200 truncate">
                      {incident.evidenceCaption || 'Original attached field photograph'}
                    </p>
                    <button
                      type="button"
                      onClick={() => setLightboxOpen(true)}
                      className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-[#173A59] hover:bg-[#1E4A70] text-white text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                    >
                      <Maximize2 className="w-3.5 h-3.5" aria-hidden="true" />
                      <span>Expand</span>
                    </button>
                  </div>
                </div>
              </div>
            ) : (
              <EvidenceImage
                src={undefined}
                alt={incident.title}
                className="w-full h-56"
              />
            )}

            {/* Verbatim Citizen Report */}
            <div className="space-y-2">
              <h4 className="text-xs font-semibold text-slate-500">
                Original Citizen Description
              </h4>
              <p className="text-sm text-[#0F2740] leading-relaxed whitespace-pre-wrap">
                {incident.description}
              </p>
            </div>

            {/* Structured Location, Coordinates & Provenance */}
            <dl className="grid grid-cols-1 sm:grid-cols-2 gap-4 pt-4 border-t border-slate-100 text-xs">
              <div>
                <dt className="text-slate-500">Location</dt>
                <dd className="mt-1 font-semibold text-[#0F2740] flex items-start gap-1.5">
                  <MapPin className="w-3.5 h-3.5 text-[#0F9488] shrink-0 mt-0.5" aria-hidden="true" />
                  <span>{incident.locationName}</span>
                </dd>
              </div>
              <div>
                <dt className="text-slate-500">Sector &amp; Coordinates</dt>
                <dd className="mt-1 text-slate-700">
                  <span className="font-medium text-[#0F2740]">{incident.sector}</span>
                  <span className="block font-mono tabular-nums text-slate-600 mt-0.5">
                    {hasCoords
                      ? `${incident.latitude.toFixed(4)}, ${incident.longitude.toFixed(4)}`
                      : 'Coordinates unavailable'}
                  </span>
                </dd>
              </div>
              <div>
                <dt className="text-slate-500">Reported Timestamp</dt>
                <dd className="mt-1 font-mono tabular-nums text-slate-700">
                  {new Date(incident.reportedAt).toLocaleString()}
                </dd>
              </div>
              <div>
                <dt className="text-slate-500">Source Attribution</dt>
                <dd className="mt-1 font-medium text-[#0F2740] flex flex-wrap items-center gap-1.5">
                  <span>{incident.reportedBy}</span>
                  <span className="text-slate-300" aria-hidden="true">
                    ·
                  </span>
                  <RecordOriginIndicator isDemo={incident.isDemo} />
                </dd>
              </div>
            </dl>
          </div>
        </section>

        {/* RIGHT: Clearly Separated Gemini AI Advisory + Human Verification & Audit Trail */}
        <div className="lg:col-span-6 space-y-6">
          {/* 1. Gemini AI Advisory Card */}
          <section
            aria-label="Gemini multimodal AI advisory analysis"
            className="bg-white border border-slate-200/90 rounded-xl overflow-hidden"
          >
            <div className="px-5 py-3.5 bg-[#0F2740] text-white flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Cpu className="w-4 h-4 text-[#5EEAD4] shrink-0" aria-hidden="true" />
                <div>
                  <h3 className="text-sm sm:text-base font-bold text-white">
                    Gemini AI Assessment
                  </h3>
                  <p className="text-[11px] text-slate-300">
                    Advisory analysis only — human verification controls operational status
                  </p>
                </div>
              </div>
              {incident.aiAnalysis && (
                <span className="text-[11px] font-mono text-slate-200 bg-[#173A59] px-2 py-1 rounded">
                  {incident.aiAnalysis.modelUsed}
                </span>
              )}
            </div>

            <div className="p-5 space-y-4">
              {!canReview && (
                <div
                  role="status"
                  className="rounded-lg bg-slate-50 border border-slate-200/90 px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs text-slate-700"
                >
                  <span className="inline-flex items-center gap-1.5 min-w-0">
                    <Lock className="w-3.5 h-3.5 text-slate-500 shrink-0" aria-hidden="true" />
                    <span>
                      {isAuthenticated
                        ? 'Reviewer permissions are required to trigger or re-run Gemini AI analysis.'
                        : 'Reviewer sign-in is required to trigger or re-run Gemini AI analysis.'}
                    </span>
                  </span>
                  {!isAuthenticated && onRequireAuth && (
                    <button
                      type="button"
                      onClick={onRequireAuth}
                      className="inline-flex items-center gap-1 font-semibold text-[#0F9488] hover:text-[#0D7F75] whitespace-nowrap cursor-pointer"
                    >
                      <LogIn className="w-3.5 h-3.5" aria-hidden="true" />
                      <span>Sign In</span>
                    </button>
                  )}
                </div>
              )}

              {displayError && (
                <div
                  role="alert"
                  className={`p-3.5 rounded-lg border text-xs flex items-start gap-2.5 ${
                    isQuotaErrorBanner
                      ? 'bg-amber-50 border-amber-200 text-amber-950'
                      : 'bg-red-50 border-red-200 text-red-900'
                  }`}
                >
                  <AlertCircle
                    className={`w-4 h-4 shrink-0 mt-0.5 ${
                      isQuotaErrorBanner ? 'text-amber-600' : 'text-red-600'
                    }`}
                    aria-hidden="true"
                  />
                  <div>
                    <p className="font-semibold">
                      {isQuotaErrorBanner
                        ? 'AI service temporarily unavailable'
                        : 'AI analysis could not be completed'}
                    </p>
                    <p className="mt-0.5 leading-relaxed">{displayError}</p>
                  </div>
                </div>
              )}

              {incident.aiAnalysis ? (
                <div className="space-y-4">
                  <p className="text-sm text-[#0F2740] leading-relaxed">
                    {incident.aiAnalysis.summary}
                  </p>

                  {/* Structured AI Metrics: Water Depth, Suggested Severity, Confidence */}
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 p-3.5 rounded-lg bg-[#F8FAFC] border border-slate-200/80 text-xs">
                    <div>
                      <span className="text-slate-500 block">Estimated Depth</span>
                      <span className="mt-1 font-semibold text-[#0F2740] block">
                        {incident.aiAnalysis.estimatedWaterDepth}
                      </span>
                    </div>

                    <div>
                      <span className="text-slate-500 block">AI Suggested Severity</span>
                      <div className="mt-1">
                        <SeverityIndicator severity={incident.aiAnalysis.suggestedSeverity} />
                      </div>
                      {aiDiffersOnSeverity && (
                        <span className="block mt-1 text-[11px] text-slate-500">
                          Differs from current record ({incident.severity})
                        </span>
                      )}
                    </div>

                    <div>
                      <span className="text-slate-500 block">AI Confidence</span>
                      {confidenceMeta && (
                        <div className="mt-1 space-y-1">
                          <span className={`font-semibold block ${confidenceMeta.colorClass}`}>
                            {confidenceMeta.label}
                          </span>
                          <div className="flex items-center gap-1" aria-hidden="true">
                            {[1, 2, 3].map((level) => (
                              <span
                                key={level}
                                className={`h-1.5 flex-1 rounded-full ${
                                  level <= confidenceMeta.segments
                                    ? 'bg-[#0F9488]'
                                    : 'bg-slate-200'
                                }`}
                              />
                            ))}
                          </div>
                        </div>
                      )}
                    </div>
                  </div>

                  {/* Observed Hazards */}
                  {incident.aiAnalysis.observedHazards.length > 0 && (
                    <div className="pt-1">
                      <h4 className="text-xs font-semibold text-slate-600 mb-2">
                        Observed Hazards
                      </h4>
                      <ul className="space-y-1.5 text-sm text-slate-700">
                        {incident.aiAnalysis.observedHazards.map((hazard, i) => (
                          <li key={i} className="flex items-start gap-2">
                            <ShieldAlert
                              className="w-4 h-4 text-[#EA580C] shrink-0 mt-0.5"
                              aria-hidden="true"
                            />
                            <span>{hazard}</span>
                          </li>
                        ))}
                      </ul>
                    </div>
                  )}

                  {/* Honest Uncertainty Factors */}
                  {incident.aiAnalysis.uncertaintyFactors.length > 0 && (
                    <div className="border-t border-slate-100 pt-3.5">
                      <h4 className="text-xs font-semibold text-slate-600 mb-2">
                        Uncertainty &amp; Evidence Gaps
                      </h4>
                      <ul className="space-y-1.5 text-sm text-slate-700">
                        {incident.aiAnalysis.uncertaintyFactors.map((factor, i) => (
                          <li key={i} className="flex items-start gap-2">
                            <HelpCircle
                              className="w-4 h-4 text-[#D97706] shrink-0 mt-0.5"
                              aria-hidden="true"
                            />
                            <span>{factor}</span>
                          </li>
                        ))}
                      </ul>
                    </div>
                  )}

                  {/* Recommended Verification Steps */}
                  {incident.aiAnalysis.recommendedVerificationSteps.length > 0 && (
                    <div className="border-t border-slate-100 pt-3.5">
                      <h4 className="text-xs font-semibold text-slate-600 mb-2">
                        Recommended Human Verification Steps
                      </h4>
                      <ul className="space-y-1.5 text-sm text-slate-700">
                        {incident.aiAnalysis.recommendedVerificationSteps.map((step, i) => (
                          <li key={i} className="flex items-start gap-2">
                            <CheckCircle2
                              className="w-4 h-4 text-[#0F9488] shrink-0 mt-0.5"
                              aria-hidden="true"
                            />
                            <span>{step}</span>
                          </li>
                        ))}
                      </ul>
                    </div>
                  )}

                  <p className="text-xs text-slate-400 tabular-nums border-t border-slate-100 pt-3">
                    Analyzed {new Date(incident.aiAnalysis.analyzedAt).toLocaleString()}
                  </p>
                </div>
              ) : (
                <div className="py-6 text-center space-y-2">
                  <Cpu className="w-7 h-7 text-slate-300 mx-auto" aria-hidden="true" />
                  <p className="text-sm font-semibold text-[#0F2740]">
                    No Gemini analysis generated yet
                  </p>
                  <p className="text-xs text-slate-500 max-w-md mx-auto leading-relaxed">
                    {geminiConfigured
                      ? 'FloodLens never fabricates AI assessments or confidence levels. Click "Run Gemini Analysis" above to evaluate this report and attached evidence.'
                      : 'FloodLens never fabricates AI assessments. Configure GEMINI_KEY_API or GEMINI_API_KEY in server Secrets to enable live multimodal analysis.'}
                  </p>
                </div>
              )}
            </div>
          </section>

          {/* 2. Human Verification Authority & Audit Timeline */}
          <section
            aria-label="Human verification status and audit timeline"
            className="bg-white border border-slate-200/90 rounded-xl overflow-hidden"
          >
            <div className="px-5 py-4 border-b border-slate-200/80 flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-2">
                <UserCheck className="w-4 h-4 text-[#0F9488] shrink-0" aria-hidden="true" />
                <div>
                  <h3 className="text-base font-bold text-[#0F2740]">
                    Human Verification &amp; Audit Trail
                  </h3>
                  <p className="text-xs text-slate-500 mt-0.5">
                    Authoritative operator decision record and chronological history
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => onOpenReview(incident.id)}
                className="text-xs font-semibold text-[#0F9488] hover:text-[#0D7F75] whitespace-nowrap cursor-pointer"
              >
                Update Decision →
              </button>
            </div>

            <div className="p-5 space-y-4">
              {/* Current Authoritative State */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 p-3.5 rounded-lg bg-[#F8FAFC] border border-slate-200/80 text-xs">
                <div>
                  <span className="text-slate-500 block">Human Verification Status</span>
                  <div className="mt-1">
                    <ReviewStatusIndicator status={incident.reviewStatus} />
                  </div>
                </div>
                <div>
                  <span className="text-slate-500 block">Operational Severity</span>
                  <div className="mt-1">
                    <SeverityIndicator severity={incident.severity} />
                  </div>
                </div>
              </div>

              {incident.reviewerNotes ? (
                <div className="space-y-1">
                  <h4 className="text-xs font-semibold text-slate-600">Latest Reviewer Notes</h4>
                  <p className="text-sm text-[#0F2740] leading-relaxed bg-[#F8FAFC] border border-slate-200/70 rounded-lg p-3">
                    {incident.reviewerNotes}
                  </p>
                </div>
              ) : (
                !incident.aiAnalysis && (
                  <div className="text-xs text-slate-600 space-y-1.5 bg-[#F8FAFC] border border-slate-200/70 rounded-lg p-3.5">
                    <p className="font-semibold text-[#0F2740]">
                      Standard Human Verification Checklist
                    </p>
                    <p>• Confirm water depth against fixed street furniture or curb height.</p>
                    <p>• Corroborate timestamp and nearby reports before escalating status.</p>
                    {!incident.evidenceImageUrl && (
                      <p className="text-[#B45309] font-medium">
                        • No photograph attached — visual verification remains unconfirmed.
                      </p>
                    )}
                  </div>
                )
              )}

              {/* Chronological Audit Timeline */}
              <div className="border-t border-slate-100 pt-4">
                <div className="flex items-center justify-between mb-3">
                  <h4 className="text-xs font-semibold text-slate-600">
                    Audit History ({incident.auditLog.length})
                  </h4>
                  <span className="text-[11px] text-slate-400">Chronological record</span>
                </div>

                {incident.auditLog.length > 0 ? (
                  <ol className="relative space-y-3.5 before:absolute before:left-[5px] before:top-2 before:bottom-2 before:w-px before:bg-slate-200">
                    {incident.auditLog.map((entry) => (
                      <li key={entry.id} className="relative pl-5 text-xs">
                        <span
                          className="absolute left-0 top-1.5 w-2.5 h-2.5 rounded-full bg-white border-2 border-[#0F9488]"
                          aria-hidden="true"
                        />
                        <div className="flex items-start justify-between gap-3">
                          <div className="min-w-0">
                            <p className="font-semibold text-[#0F2740]">{entry.action}</p>
                            <p className="text-slate-500 mt-0.5">{entry.actor}</p>
                            {entry.note && (
                              <p className="text-slate-700 mt-1 leading-relaxed">{entry.note}</p>
                            )}
                          </div>
                          <span
                            title={new Date(entry.timestamp).toLocaleString()}
                            className="inline-flex items-center gap-1 text-slate-400 tabular-nums whitespace-nowrap shrink-0"
                          >
                            <Clock className="w-3 h-3" aria-hidden="true" />
                            <span>{formatRelativeTime(entry.timestamp)}</span>
                          </span>
                        </div>
                      </li>
                    ))}
                  </ol>
                ) : (
                  <p className="text-xs text-slate-400">No audit entries recorded.</p>
                )}
              </div>
            </div>
          </section>
        </div>
      </div>

      {/* Duplicate Intelligence & Comparison Panel */}
      <DuplicateAssessmentPanel
        incident={incident}
        allIncidents={allIncidents}
        onSelectIncident={onSelectIncident}
        onSubmitDuplicateReview={onSubmitDuplicateReview}
        canReview={canReview}
        isAuthenticated={isAuthenticated}
        onRequireAuth={onRequireAuth}
      />

      {/* Keyboard-Accessible Evidence Lightbox */}
      <AnimatePresence>
        {lightboxOpen && incident.evidenceImageUrl && (
          <div
            role="dialog"
            aria-modal="true"
            aria-label={`Expanded field evidence for ${incident.id}`}
            className="fixed inset-0 z-50 flex items-center justify-center p-4 sm:p-6"
          >
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              transition={{ duration: 0.16 }}
              onClick={closeLightbox}
              className="fixed inset-0 bg-[#0B1D30]/90 backdrop-blur-xs"
              aria-hidden="true"
            />

            <motion.div
              initial={{ opacity: 0, scale: 0.98 }}
              animate={{ opacity: 1, scale: 1 }}
              exit={{ opacity: 0, scale: 0.98 }}
              transition={{ duration: 0.18, ease: [0.16, 1, 0.3, 1] }}
              className="relative z-10 w-full max-w-5xl bg-[#0B1D30] border border-[#173A59] rounded-xl overflow-hidden shadow-2xl flex flex-col max-h-[92vh]"
            >
              {/* Lightbox Header */}
              <div className="px-4 sm:px-5 py-3 bg-[#0F2740] border-b border-white/10 flex items-center justify-between gap-3">
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2 text-xs text-slate-300">
                    <span className="font-mono font-semibold text-white">{incident.id}</span>
                    <span aria-hidden="true">·</span>
                    <RecordOriginIndicator isDemo={incident.isDemo} onDark />
                    <span aria-hidden="true">·</span>
                    <span className="truncate">{incident.locationName}</span>
                  </div>
                  <p className="text-sm font-semibold text-white truncate mt-0.5">
                    {incident.title}
                  </p>
                </div>

                <button
                  ref={closeButtonRef}
                  type="button"
                  onClick={closeLightbox}
                  className="inline-flex items-center gap-1.5 min-h-[40px] px-3 py-2 rounded-lg bg-[#173A59] hover:bg-[#1E4A70] text-white text-xs font-semibold transition-colors cursor-pointer shrink-0"
                  aria-label="Close evidence lightbox"
                >
                  <X className="w-4 h-4" aria-hidden="true" />
                  <span>Close (Esc)</span>
                </button>
              </div>

              {/* Original Preserved Image */}
              <div className="flex-1 overflow-auto flex items-center justify-center p-4 bg-[#0B1D30]">
                <img
                  src={incident.evidenceImageUrl}
                  alt={incident.evidenceCaption || incident.title}
                  referrerPolicy="no-referrer"
                  className="max-h-[72vh] max-w-full w-auto h-auto object-contain rounded-lg"
                />
              </div>

              {/* Caption / Real Metadata Footer (Never infers missing metadata) */}
              <div className="px-4 sm:px-5 py-3 bg-[#0F2740] border-t border-white/10 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs text-slate-300">
                <span>
                  {incident.evidenceCaption
                    ? incident.evidenceCaption
                    : 'No caption provided with this submission.'}
                </span>
                <span className="font-mono tabular-nums text-slate-400 whitespace-nowrap shrink-0">
                  {hasCoords
                    ? `${incident.latitude.toFixed(4)}, ${incident.longitude.toFixed(4)}`
                    : 'Coordinates unavailable'}
                </span>
              </div>
            </motion.div>
          </div>
        )}
      </AnimatePresence>
    </div>
  );
}
