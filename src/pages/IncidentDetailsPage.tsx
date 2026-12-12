import { useState } from 'react';
import {
  AlertCircle,
  ArrowLeft,
  CheckCircle2,
  ClipboardCheck,
  Cpu,
  HelpCircle,
  Loader2,
  MapPin,
  ShieldAlert,
} from 'lucide-react';
import { DuplicateAssessmentPanel } from '../components/DuplicateAssessmentPanel.tsx';
import { EvidenceImage } from '../components/EvidenceImage.tsx';
import {
  DuplicateStatusIndicator,
  formatRelativeTime,
  ReviewStatusIndicator,
  SeverityIndicator,
} from '../components/SeverityIndicator.tsx';
import type { DuplicateReviewPayload, Incident } from '../types/incident.ts';

interface IncidentDetailsPageProps {
  incident: Incident | null;
  allIncidents: Incident[];
  geminiConfigured: boolean;
  onBack: () => void;
  onSelectIncident: (id: string) => void;
  onOpenReview: (id: string) => void;
  onRunAnalysis: (id: string) => Promise<void>;
  onSubmitDuplicateReview: (id: string, payload: DuplicateReviewPayload) => Promise<void>;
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
}: IncidentDetailsPageProps) {
  const [analyzing, setAnalyzing] = useState(false);
  const [analysisError, setAnalysisError] = useState<string | null>(null);

  if (!incident) {
    return (
      <div className="bg-white border border-slate-200 rounded-lg p-10 text-center">
        <p className="text-base font-semibold text-[#0F2740]">No incident selected</p>
        <p className="text-sm text-slate-500 mt-1">
          Choose an incident from the queue or live map to inspect evidence and verification details.
        </p>
        <button
          type="button"
          onClick={onBack}
          className="mt-4 inline-flex items-center gap-2 px-4 py-2 rounded-md bg-[#0F9488] text-white text-sm font-medium cursor-pointer"
        >
          <ArrowLeft className="w-4 h-4" aria-hidden="true" />
          <span>Back to Incident Queue</span>
        </button>
      </div>
    );
  }

  const handleAnalyze = async () => {
    setAnalyzing(true);
    setAnalysisError(null);
    try {
      await onRunAnalysis(incident.id);
    } catch (err) {
      setAnalysisError(
        err instanceof Error ? err.message : 'Unable to complete Gemini analysis.'
      );
    } finally {
      setAnalyzing(false);
    }
  };

  const displayError = analysisError || incident.analysisError;

  return (
    <div className="space-y-6">
      {/* Header Bar */}
      <div className="bg-white border border-slate-200 rounded-lg p-5 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div className="space-y-2 min-w-0">
          <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500">
            <button
              type="button"
              onClick={onBack}
              className="inline-flex items-center gap-1 font-medium text-[#0F9488] hover:text-[#0D7F75] cursor-pointer"
            >
              <ArrowLeft className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Incident Queue</span>
            </button>
            <span aria-hidden="true">/</span>
            <span className="font-mono font-medium text-slate-700">{incident.id}</span>
            {incident.isDemo && (
              <>
                <span aria-hidden="true">·</span>
                <span className="font-semibold text-slate-700">DEMO Synthetic Record</span>
              </>
            )}
            <span aria-hidden="true">·</span>
            <span>{incident.category}</span>
          </div>

          <h2 className="text-xl font-bold text-[#0F2740]">{incident.title}</h2>

          <div className="flex flex-wrap items-center gap-2.5 pt-0.5">
            <SeverityIndicator severity={incident.severity} />
            <ReviewStatusIndicator status={incident.reviewStatus} />
            {incident.duplicateAssessment &&
              incident.duplicateAssessment.status !== 'none' && (
                <DuplicateStatusIndicator status={incident.duplicateAssessment.status} />
              )}
            <span className="text-xs text-slate-500 tabular-nums">
              Reported {formatRelativeTime(incident.reportedAt)} by {incident.reportedBy}
            </span>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2.5 shrink-0">
          <button
            type="button"
            onClick={handleAnalyze}
            disabled={analyzing}
            className="inline-flex items-center gap-2 px-4 py-2 rounded-md bg-[#0F9488] hover:bg-[#0D7F75] disabled:opacity-60 text-white text-sm font-medium transition-colors whitespace-nowrap cursor-pointer"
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
            className="inline-flex items-center gap-2 px-4 py-2 rounded-md border border-slate-200 hover:bg-slate-50 text-[#0F2740] text-sm font-medium transition-colors whitespace-nowrap cursor-pointer"
          >
            <ClipboardCheck className="w-4 h-4" aria-hidden="true" />
            <span>Verify &amp; Update Status</span>
          </button>
        </div>
      </div>

      {/* Main 2-Column Evidence + Analysis Layout */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6 items-start">
        {/* Original Evidence */}
        <section className="bg-white border border-slate-200 rounded-lg p-5 space-y-4">
          <div className="border-b border-slate-100 pb-3">
            <h3 className="text-base font-semibold text-[#0F2740]">Original Field Evidence</h3>
            <p className="text-xs text-slate-500 mt-0.5">
              Unaltered submission payload and location context
            </p>
          </div>

          <EvidenceImage
            src={incident.evidenceImageUrl}
            alt={incident.evidenceCaption || incident.title}
            className="w-full h-72 object-cover"
          />

          {incident.evidenceCaption && (
            <p className="text-xs text-slate-500">{incident.evidenceCaption}</p>
          )}

          <div className="border-t border-slate-100 pt-4 space-y-3">
            <div>
              <h4 className="text-xs font-semibold text-slate-500 uppercase tracking-wider">
                Reporter Description
              </h4>
              <p className="mt-1.5 text-sm text-[#0F2740] leading-relaxed">
                {incident.description}
              </p>
            </div>

            <dl className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-2 border-t border-slate-100 text-xs">
              <div>
                <dt className="text-slate-500">Location</dt>
                <dd className="mt-0.5 font-medium text-[#0F2740] flex items-center gap-1">
                  <MapPin className="w-3.5 h-3.5 text-[#0F9488] shrink-0" aria-hidden="true" />
                  <span>{incident.locationName}</span>
                </dd>
              </div>
              <div>
                <dt className="text-slate-500">Sector &amp; Coordinates</dt>
                <dd className="mt-0.5 font-mono tabular-nums text-slate-700">
                  {incident.sector} · {incident.latitude.toFixed(4)}, {incident.longitude.toFixed(4)}
                </dd>
              </div>
              <div>
                <dt className="text-slate-500">Reported Timestamp</dt>
                <dd className="mt-0.5 font-mono tabular-nums text-slate-700">
                  {new Date(incident.reportedAt).toLocaleString()}
                </dd>
              </div>
              <div>
                <dt className="text-slate-500">Source Attribution</dt>
                <dd className="mt-0.5 font-medium text-slate-700">
                  {incident.reportedBy}
                  {incident.isDemo ? ' (Synthetic DEMO)' : ''}
                </dd>
              </div>
            </dl>
          </div>
        </section>

        {/* Right Column: Multimodal Analysis + Uncertainty + Audit Trail */}
        <div className="space-y-6">
          {/* AI Analysis Card */}
          <section className="bg-white border border-slate-200 rounded-lg p-5 space-y-4">
            <div className="border-b border-slate-100 pb-3 flex items-center justify-between gap-2">
              <div>
                <h3 className="text-base font-semibold text-[#0F2740]">
                  Multimodal Hazard Analysis
                </h3>
                <p className="text-xs text-slate-500 mt-0.5">
                  Server-side Gemini evaluation grounded strictly in attached evidence
                </p>
              </div>
              {incident.aiAnalysis && (
                <span className="text-xs font-mono text-slate-500">
                  {incident.aiAnalysis.modelUsed}
                </span>
              )}
            </div>

            {displayError && (
              <div className="p-3.5 rounded-md bg-red-50 border border-red-200 text-xs text-red-800 flex items-start gap-2.5">
                <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
                <div>
                  <p className="font-semibold">Analysis could not be completed</p>
                  <p className="mt-0.5 leading-relaxed">{displayError}</p>
                </div>
              </div>
            )}

            {incident.aiAnalysis ? (
              <div className="space-y-4">
                <p className="text-sm text-[#0F2740] leading-relaxed">
                  {incident.aiAnalysis.summary}
                </p>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 border-t border-slate-100 pt-3 text-xs">
                  <div>
                    <span className="text-slate-500 block">Estimated Water Depth</span>
                    <span className="mt-0.5 font-medium text-[#0F2740] block">
                      {incident.aiAnalysis.estimatedWaterDepth}
                    </span>
                  </div>
                  <div>
                    <span className="text-slate-500 block">Model Suggested Severity</span>
                    <div className="mt-1">
                      <SeverityIndicator severity={incident.aiAnalysis.suggestedSeverity} />
                    </div>
                  </div>
                </div>

                {incident.aiAnalysis.observedHazards.length > 0 && (
                  <div className="border-t border-slate-100 pt-3">
                    <h4 className="text-xs font-semibold text-slate-500">Observed Hazards</h4>
                    <ul className="mt-2 space-y-1.5 text-sm text-slate-700">
                      {incident.aiAnalysis.observedHazards.map((hazard, i) => (
                        <li key={i} className="flex items-start gap-2">
                          <ShieldAlert className="w-4 h-4 text-orange-600 shrink-0 mt-0.5" aria-hidden="true" />
                          <span>{hazard}</span>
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
                <p className="text-sm font-medium text-[#0F2740]">
                  No AI analysis generated yet
                </p>
                <p className="text-xs text-slate-500 max-w-md mx-auto leading-relaxed">
                  {geminiConfigured
                    ? 'FloodLens never fabricates AI output. Click "Run Gemini Analysis" above to inspect this report and photo using Gemini.'
                    : 'FloodLens never fabricates AI output. Configure GEMINI_API_KEY in Settings > Secrets, then click "Run Gemini Analysis" above.'}
                </p>
              </div>
            )}
          </section>

          {/* Uncertainty & Verification Card */}
          <section className="bg-white border border-slate-200 rounded-lg p-5 space-y-4">
            <div className="border-b border-slate-100 pb-3 flex items-center justify-between gap-2">
              <div>
                <h3 className="text-base font-semibold text-[#0F2740]">
                  Uncertainty &amp; Human Verification
                </h3>
                <p className="text-xs text-slate-500 mt-0.5">
                  Known evidence gaps, confidence bounds, and reviewer log
                </p>
              </div>
              {incident.aiAnalysis && (
                <span className="text-xs font-medium text-[#0F2740]">
                  Confidence: {incident.aiAnalysis.confidenceLevel.toUpperCase()}
                </span>
              )}
            </div>

            {incident.aiAnalysis ? (
              <div className="space-y-4">
                <div>
                  <h4 className="text-xs font-semibold text-slate-500">Uncertainty Factors</h4>
                  <ul className="mt-2 space-y-1.5 text-sm text-slate-700">
                    {incident.aiAnalysis.uncertaintyFactors.map((factor, i) => (
                      <li key={i} className="flex items-start gap-2">
                        <HelpCircle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" aria-hidden="true" />
                        <span>{factor}</span>
                      </li>
                    ))}
                  </ul>
                </div>

                {incident.aiAnalysis.recommendedVerificationSteps.length > 0 && (
                  <div className="border-t border-slate-100 pt-3">
                    <h4 className="text-xs font-semibold text-slate-500">
                      Recommended Verification Steps
                    </h4>
                    <ul className="mt-2 space-y-1.5 text-sm text-slate-700">
                      {incident.aiAnalysis.recommendedVerificationSteps.map((step, i) => (
                        <li key={i} className="flex items-start gap-2">
                          <CheckCircle2 className="w-4 h-4 text-[#0F9488] shrink-0 mt-0.5" aria-hidden="true" />
                          <span>{step}</span>
                        </li>
                      ))}
                    </ul>
                  </div>
                )}
              </div>
            ) : (
              <div className="text-xs text-slate-600 space-y-1.5">
                <p className="font-medium text-[#0F2740]">
                  Standard Human Verification Checklist:
                </p>
                <p>• Confirm water depth against fixed street furniture or curb height.</p>
                <p>• Verify timestamp and weather correlation before elevating operational status.</p>
                {!incident.evidenceImageUrl && (
                  <p className="text-amber-700 font-medium">
                    • No photograph attached — visual verification remains unconfirmed.
                  </p>
                )}
              </div>
            )}

            {incident.reviewerNotes && (
              <div className="border-t border-slate-100 pt-3">
                <h4 className="text-xs font-semibold text-slate-500">Reviewer Notes</h4>
                <p className="mt-1 text-sm text-[#0F2740]">{incident.reviewerNotes}</p>
              </div>
            )}

            <div className="border-t border-slate-100 pt-3">
              <h4 className="text-xs font-semibold text-slate-500 mb-2">Verification Audit Trail</h4>
              <ul className="space-y-2.5 text-xs">
                {incident.auditLog.map((entry) => (
                  <li key={entry.id} className="flex items-start justify-between gap-3">
                    <div>
                      <span className="font-medium text-[#0F2740]">{entry.action}</span>
                      <span className="text-slate-500"> · {entry.actor}</span>
                      {entry.note && <p className="text-slate-600 mt-0.5">{entry.note}</p>}
                    </div>
                    <span className="text-slate-400 tabular-nums whitespace-nowrap">
                      {formatRelativeTime(entry.timestamp)}
                    </span>
                  </li>
                ))}
              </ul>
            </div>
          </section>
        </div>
      </div>

      {/* Duplicate Intelligence & Human Review */}
      <DuplicateAssessmentPanel
        incident={incident}
        allIncidents={allIncidents}
        onSelectIncident={onSelectIncident}
        onSubmitDuplicateReview={onSubmitDuplicateReview}
      />
    </div>
  );
}
