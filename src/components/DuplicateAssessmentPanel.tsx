import { useEffect, useMemo, useState, type FormEvent } from 'react';
import {
  AlertTriangle,
  ArrowUpRight,
  Camera,
  CheckCircle2,
  Clock,
  CopyCheck,
  Cpu,
  GitCompareArrows,
  Loader2,
  Lock,
  MapPin,
  ShieldCheck,
} from 'lucide-react';
import {
  DuplicateStatusIndicator,
  formatRelativeTime,
  ReviewStatusIndicator,
  SeverityIndicator,
} from './SeverityIndicator.tsx';
import type {
  DuplicateCandidate,
  DuplicateRelationship,
  DuplicateReviewPayload,
  Incident,
} from '../types/incident.ts';

interface DuplicateAssessmentPanelProps {
  incident: Incident;
  allIncidents: Incident[];
  onSelectIncident?: (id: string) => void;
  onSubmitDuplicateReview?: (id: string, payload: DuplicateReviewPayload) => Promise<void>;
}

const RELATIONSHIP_LABELS: Record<DuplicateRelationship, { label: string; classes: string }> = {
  likely_same_incident: {
    label: 'Likely Same Incident',
    classes: 'text-amber-800 bg-amber-50 border border-amber-200',
  },
  related_nearby_event: {
    label: 'Related Nearby Event',
    classes: 'text-sky-800 bg-sky-50 border border-sky-200',
  },
  distinct_incidents: {
    label: 'Distinct Incidents',
    classes: 'text-slate-700 bg-slate-100 border border-slate-200',
  },
};

const AI_STATUS_COPY: Record<
  NonNullable<Incident['duplicateAssessment']>['aiComparisonStatus'] & string,
  string
> = {
  completed: 'Deterministic + Gemini pairwise comparison completed',
  partial: 'Gemini pairwise comparison partially completed (remaining candidates deterministic-only)',
  unavailable: 'Deterministic screening only (Gemini comparison unavailable)',
  not_needed: 'Deterministic screening completed (no candidates triggered Gemini comparison)',
};

export function DuplicateAssessmentPanel({
  incident,
  allIncidents,
  onSelectIncident,
  onSubmitDuplicateReview,
}: DuplicateAssessmentPanelProps) {
  const assessment = incident.duplicateAssessment;
  const status = assessment?.status ?? 'none';
  const candidates = assessment?.candidates ?? [];

  const eligiblePrimaries = useMemo(() => {
    return allIncidents.filter(
      (inc) =>
        inc.id !== incident.id &&
        inc.reviewStatus !== 'dismissed' &&
        inc.duplicateAssessment?.status !== 'confirmed_duplicate'
    );
  }, [allIncidents, incident.id]);

  const eligiblePrimaryIds = useMemo(
    () => new Set(eligiblePrimaries.map((p) => p.id)),
    [eligiblePrimaries]
  );

  const candidateIds = useMemo(
    () => new Set(candidates.map((c) => c.candidateIncidentId)),
    [candidates]
  );

  const matchedEligiblePrimaries = useMemo(
    () => eligiblePrimaries.filter((p) => candidateIds.has(p.id)),
    [eligiblePrimaries, candidateIds]
  );

  const otherEligiblePrimaries = useMemo(
    () => eligiblePrimaries.filter((p) => !candidateIds.has(p.id)),
    [eligiblePrimaries, candidateIds]
  );

  const defaultPrimaryId = useMemo(() => {
    const firstEligibleCandidate = candidates.find((c) =>
      eligiblePrimaryIds.has(c.candidateIncidentId)
    );
    return firstEligibleCandidate?.candidateIncidentId ?? matchedEligiblePrimaries[0]?.id ?? '';
  }, [candidates, eligiblePrimaryIds, matchedEligiblePrimaries]);

  const [decision, setDecision] = useState<'confirmed_duplicate' | 'not_duplicate'>(
    'confirmed_duplicate'
  );
  const [selectedPrimaryId, setSelectedPrimaryId] = useState<string>(defaultPrimaryId);
  const [reviewerName, setReviewerName] = useState('Operations Duty Reviewer');
  const [reviewNote, setReviewNote] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [successMessage, setSuccessMessage] = useState<string | null>(null);

  useEffect(() => {
    setDecision('confirmed_duplicate');
    setSelectedPrimaryId(defaultPrimaryId);
    setReviewNote('');
    setErrorMessage(null);
    setSuccessMessage(null);
  }, [incident.id, defaultPrimaryId]);

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (!onSubmitDuplicateReview || status !== 'possible_duplicate') return;

    setErrorMessage(null);
    setSuccessMessage(null);

    const trimmedReviewer = reviewerName.trim();
    if (trimmedReviewer.length === 0 || trimmedReviewer.length > 100) {
      setErrorMessage('Reviewer name is required and must be 100 characters or fewer.');
      return;
    }

    const trimmedNote = reviewNote.trim();
    if (trimmedNote.length > 1000) {
      setErrorMessage('Review note must be 1000 characters or fewer.');
      return;
    }

    if (decision === 'confirmed_duplicate' && !selectedPrimaryId) {
      setErrorMessage('Select an eligible primary incident before confirming a duplicate.');
      return;
    }

    setSubmitting(true);
    try {
      await onSubmitDuplicateReview(incident.id, {
        decision,
        reviewerName: trimmedReviewer,
        ...(decision === 'confirmed_duplicate' ? { primaryIncidentId: selectedPrimaryId } : {}),
        ...(trimmedNote ? { reviewNote: trimmedNote } : {}),
      });
      setSuccessMessage(
        decision === 'confirmed_duplicate'
          ? `Confirmed duplicate linked to ${selectedPrimaryId}. Original report and evidence preserved.`
          : 'Marked as distinct report (not duplicate). Decision recorded.'
      );
    } catch (err) {
      setErrorMessage(
        err instanceof Error ? err.message : 'Unable to save duplicate review decision.'
      );
    } finally {
      setSubmitting(false);
    }
  };

  const renderCandidateCard = (cand: DuplicateCandidate) => {
    const relMeta = RELATIONSHIP_LABELS[cand.relationship];
    const isEligiblePrimary = eligiblePrimaryIds.has(cand.candidateIncidentId);
    const isSelectedPrimary =
      status === 'possible_duplicate' &&
      decision === 'confirmed_duplicate' &&
      selectedPrimaryId === cand.candidateIncidentId;

    return (
      <div
        key={cand.candidateIncidentId}
        className={`rounded-lg border p-4 space-y-3 transition-colors ${
          isSelectedPrimary
            ? 'border-[#0F9488] bg-teal-50/40'
            : 'border-slate-200 bg-slate-50/60'
        }`}
      >
        <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3">
          <div className="space-y-1 min-w-0">
            <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500">
              <span className="font-mono font-semibold text-[#0F2740]">
                {cand.candidateIncidentId}
              </span>
              <span aria-hidden="true">·</span>
              <span>{cand.candidateCategory}</span>
              <span aria-hidden="true">·</span>
              <span className="tabular-nums">
                {formatRelativeTime(cand.candidateReportedAt)}
              </span>
            </div>
            <h4 className="text-sm font-semibold text-[#0F2740]">{cand.candidateTitle}</h4>
            <div className="flex flex-wrap items-center gap-2 pt-0.5">
              <SeverityIndicator severity={cand.candidateSeverity} />
              <ReviewStatusIndicator status={cand.candidateReviewStatus} />
              <span
                className={`inline-flex items-center px-2 py-0.5 text-xs font-medium rounded ${relMeta.classes}`}
              >
                {relMeta.label}
              </span>
              <span className="text-xs font-medium text-slate-700 bg-white border border-slate-200 px-2 py-0.5 rounded tabular-nums">
                {cand.confidence.toUpperCase()} confidence ({cand.matchScore}% match)
              </span>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            {status === 'possible_duplicate' &&
              onSubmitDuplicateReview &&
              decision === 'confirmed_duplicate' &&
              isEligiblePrimary && (
                <button
                  type="button"
                  onClick={() => setSelectedPrimaryId(cand.candidateIncidentId)}
                  className={`px-2.5 py-1.5 rounded-md text-xs font-medium transition-colors cursor-pointer whitespace-nowrap ${
                    isSelectedPrimary
                      ? 'bg-[#0F9488] text-white'
                      : 'bg-white border border-slate-200 text-[#0F2740] hover:bg-slate-50'
                  }`}
                >
                  {isSelectedPrimary ? 'Selected as Primary' : 'Select as Primary'}
                </button>
              )}

            {onSelectIncident && (
              <button
                type="button"
                onClick={() => onSelectIncident(cand.candidateIncidentId)}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-md bg-white border border-slate-200 hover:bg-slate-50 text-xs font-medium text-[#0F9488] cursor-pointer whitespace-nowrap"
              >
                <span>Inspect</span>
                <ArrowUpRight className="w-3.5 h-3.5" aria-hidden="true" />
              </button>
            )}
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 text-xs text-slate-600 bg-white border border-slate-200/80 rounded-md p-2.5">
          <div className="flex items-center gap-1.5 min-w-0">
            <MapPin className="w-3.5 h-3.5 text-[#0F9488] shrink-0" aria-hidden="true" />
            <span className="truncate">
              {cand.distanceMeters !== null
                ? `${cand.distanceMeters}m apart (${cand.candidateLocationName})`
                : `Distance unknown (${cand.candidateLocationName})`}
            </span>
          </div>
          <div className="flex items-center gap-1.5">
            <Clock className="w-3.5 h-3.5 text-slate-400 shrink-0" aria-hidden="true" />
            <span className="tabular-nums">
              {cand.timeDeltaMinutes !== null
                ? `${cand.timeDeltaMinutes} min apart`
                : 'Time delta unknown'}
            </span>
          </div>
          <div className="flex items-center gap-1.5">
            {cand.evidenceCompared ? (
              <>
                <Camera className="w-3.5 h-3.5 text-[#0F9488] shrink-0" aria-hidden="true" />
                <span>Dual imagery + text compared</span>
              </>
            ) : (
              <>
                <Cpu className="w-3.5 h-3.5 text-slate-400 shrink-0" aria-hidden="true" />
                <span>
                  {cand.source === 'deterministic_plus_gemini'
                    ? 'Gemini text-only comparison'
                    : 'Deterministic signals only'}
                </span>
              </>
            )}
          </div>
        </div>

        <p className="text-xs text-[#0F2740] leading-relaxed">{cand.explanation}</p>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs">
          <div>
            <span className="font-semibold text-slate-600 block mb-1">Matching Cues</span>
            {cand.matchingCues.length > 0 ? (
              <ul className="space-y-1 text-slate-700">
                {cand.matchingCues.map((cue, idx) => (
                  <li key={idx} className="flex items-start gap-1.5">
                    <CheckCircle2
                      className="w-3.5 h-3.5 text-emerald-600 shrink-0 mt-0.5"
                      aria-hidden="true"
                    />
                    <span>{cue}</span>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="text-slate-400">No specific matching cues listed</p>
            )}
          </div>

          <div>
            <span className="font-semibold text-slate-600 block mb-1">
              Differing / Uncertainty Cues
            </span>
            {cand.differingCues.length > 0 ? (
              <ul className="space-y-1 text-slate-700">
                {cand.differingCues.map((cue, idx) => (
                  <li key={idx} className="flex items-start gap-1.5">
                    <AlertTriangle
                      className="w-3.5 h-3.5 text-amber-600 shrink-0 mt-0.5"
                      aria-hidden="true"
                    />
                    <span>{cue}</span>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="text-slate-400">No conflicting cues noted</p>
            )}
          </div>
        </div>
      </div>
    );
  };

  return (
    <section
      aria-label="Duplicate intelligence and human review"
      className="bg-white border border-slate-200 rounded-lg p-5 space-y-5"
    >
      {/* Header */}
      <div className="border-b border-slate-100 pb-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <div className="flex flex-wrap items-center gap-2.5">
            <h3 className="text-base font-semibold text-[#0F2740]">
              {status === 'possible_duplicate'
                ? 'Possible Duplicate Review'
                : 'Duplicate Intelligence & Assessment'}
            </h3>
            <DuplicateStatusIndicator status={status} />
          </div>
          <p className="text-xs text-slate-500 mt-1">
            Automated detection flags potential overlaps for human verification; original citizen
            reports and evidence are never deleted, merged, or hidden.
          </p>
        </div>

        {assessment?.lastCheckedAt && (
          <span className="text-xs text-slate-400 tabular-nums whitespace-nowrap">
            Screened {formatRelativeTime(assessment.lastCheckedAt)}
          </span>
        )}
      </div>

      {/* AI Comparison Transparency Note */}
      {assessment?.aiComparisonStatus && (
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 px-3.5 py-2.5 rounded-md bg-slate-50 border border-slate-200 text-xs text-slate-700">
          <span className="font-medium">
            {AI_STATUS_COPY[assessment.aiComparisonStatus] ?? assessment.aiComparisonStatus}
          </span>
          {assessment.aiComparisonNote && (
            <span className="text-slate-500">{assessment.aiComparisonNote}</span>
          )}
        </div>
      )}

      {/* Completed Human Decision Banner (Confirmed Duplicate / Not Duplicate) */}
      {(status === 'confirmed_duplicate' || status === 'not_duplicate') && assessment && (
        <div
          className={`rounded-md border p-4 space-y-2 ${
            status === 'confirmed_duplicate'
              ? 'bg-indigo-50/70 border-indigo-200'
              : 'bg-emerald-50/70 border-emerald-200'
          }`}
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-sm font-semibold text-[#0F2740]">
              {status === 'confirmed_duplicate' ? (
                <CopyCheck className="w-4 h-4 text-indigo-700" aria-hidden="true" />
              ) : (
                <ShieldCheck className="w-4 h-4 text-emerald-700" aria-hidden="true" />
              )}
              <span>
                {status === 'confirmed_duplicate'
                  ? 'Human Decision: Confirmed Duplicate'
                  : 'Human Decision: Confirmed Distinct (Not Duplicate)'}
              </span>
            </div>
            <span className="inline-flex items-center gap-1 text-xs font-medium text-slate-600">
              <Lock className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Decision locked</span>
            </span>
          </div>

          <dl className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs pt-1">
            {status === 'confirmed_duplicate' && assessment.primaryIncidentId && (
              <div>
                <dt className="text-slate-500">Primary Incident</dt>
                <dd className="mt-0.5 font-mono font-semibold text-[#0F2740]">
                  {onSelectIncident ? (
                    <button
                      type="button"
                      onClick={() => onSelectIncident(assessment.primaryIncidentId!)}
                      className="inline-flex items-center gap-1 text-[#0F9488] hover:text-[#0D7F75] cursor-pointer"
                    >
                      <span>{assessment.primaryIncidentId}</span>
                      <ArrowUpRight className="w-3.5 h-3.5" aria-hidden="true" />
                    </button>
                  ) : (
                    assessment.primaryIncidentId
                  )}
                </dd>
              </div>
            )}
            <div>
              <dt className="text-slate-500">Reviewed By</dt>
              <dd className="mt-0.5 font-medium text-[#0F2740]">
                {assessment.reviewedBy || 'Operations Reviewer'}
              </dd>
            </div>
            <div>
              <dt className="text-slate-500">Reviewed At</dt>
              <dd className="mt-0.5 font-mono tabular-nums text-slate-700">
                {assessment.reviewedAt
                  ? new Date(assessment.reviewedAt).toLocaleString()
                  : 'Recorded'}
              </dd>
            </div>
          </dl>

          {assessment.reviewNote && (
            <div className="pt-2 border-t border-black/5 text-xs">
              <span className="font-semibold text-slate-600">Reviewer Note: </span>
              <span className="text-[#0F2740]">{assessment.reviewNote}</span>
            </div>
          )}
        </div>
      )}

      {/* Candidate List */}
      {candidates.length > 0 ? (
        <div className="space-y-3">
          <h4 className="text-xs font-semibold text-slate-500 uppercase tracking-wider">
            Candidate Matches ({candidates.length})
          </h4>
          <div className="space-y-3">{candidates.map(renderCandidateCard)}</div>
        </div>
      ) : (
        status === 'none' && (
          <div className="py-4 text-center space-y-1 text-xs text-slate-500">
            <GitCompareArrows className="w-6 h-6 text-slate-300 mx-auto" aria-hidden="true" />
            <p className="font-medium text-[#0F2740]">No duplicate candidates detected</p>
            <p>
              {assessment
                ? 'This report did not match active incidents in proximity, timeframe, and hazard cues.'
                : 'This record predates automated duplicate screening.'}
            </p>
          </div>
        )
      )}

      {/* Human Duplicate Review Form (only when awaiting duplicate review) */}
      {status === 'possible_duplicate' && onSubmitDuplicateReview && (
        <form
          onSubmit={handleSubmit}
          className="border-t border-slate-200 pt-5 space-y-4"
        >
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <GitCompareArrows className="w-4 h-4 text-[#0F9488]" aria-hidden="true" />
              <h4 className="text-sm font-semibold text-[#0F2740]">
                Record Human Duplicate Decision
              </h4>
            </div>
            <span className="text-xs text-slate-500">Required to resolve duplicate flag</span>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <button
              type="button"
              onClick={() => setDecision('confirmed_duplicate')}
              className={`text-left p-3.5 rounded-md border transition-colors cursor-pointer ${
                decision === 'confirmed_duplicate'
                  ? 'border-[#0F9488] bg-teal-50/60'
                  : 'border-slate-200 bg-white hover:bg-slate-50'
              }`}
            >
              <div className="flex items-center gap-2 text-sm font-semibold text-[#0F2740]">
                <CopyCheck className="w-4 h-4 text-indigo-700" aria-hidden="true" />
                <span>Confirm Duplicate</span>
              </div>
              <p className="text-xs text-slate-600 mt-1">
                Link this report to an existing primary incident while preserving both records and
                original evidence.
              </p>
            </button>

            <button
              type="button"
              onClick={() => setDecision('not_duplicate')}
              className={`text-left p-3.5 rounded-md border transition-colors cursor-pointer ${
                decision === 'not_duplicate'
                  ? 'border-[#0F9488] bg-teal-50/60'
                  : 'border-slate-200 bg-white hover:bg-slate-50'
              }`}
            >
              <div className="flex items-center gap-2 text-sm font-semibold text-[#0F2740]">
                <ShieldCheck className="w-4 h-4 text-emerald-700" aria-hidden="true" />
                <span>Mark Not Duplicate</span>
              </div>
              <p className="text-xs text-slate-600 mt-1">
                Confirm this report describes a distinct event or separate local impact.
              </p>
            </button>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {decision === 'confirmed_duplicate' && (
              <div>
                <label
                  htmlFor={`dup-primary-${incident.id}`}
                  className="block text-xs font-medium text-slate-700 mb-1"
                >
                  Primary Incident <span className="text-red-600">*</span>
                </label>
                <select
                  id={`dup-primary-${incident.id}`}
                  value={selectedPrimaryId}
                  onChange={(e) => setSelectedPrimaryId(e.target.value)}
                  required
                  className="w-full px-3 py-2 text-sm bg-white border border-slate-200 rounded-md focus:outline-none focus:border-[#0F9488]"
                >
                  <option value="">Select primary incident...</option>
                  {matchedEligiblePrimaries.length > 0 && (
                    <optgroup label="Matched Duplicate Candidates">
                      {matchedEligiblePrimaries.map((inc) => (
                        <option key={inc.id} value={inc.id}>
                          {inc.id} — {inc.title} ({inc.category})
                        </option>
                      ))}
                    </optgroup>
                  )}
                  {otherEligiblePrimaries.length > 0 && (
                    <optgroup label="Other Eligible Incidents">
                      {otherEligiblePrimaries.map((inc) => (
                        <option key={inc.id} value={inc.id}>
                          {inc.id} — {inc.title} ({inc.category})
                        </option>
                      ))}
                    </optgroup>
                  )}
                </select>
                {eligiblePrimaries.length === 0 && (
                  <p className="text-xs text-amber-700 mt-1">
                    No eligible primary incidents found (dismissed and confirmed duplicate records
                    cannot be selected).
                  </p>
                )}
              </div>
            )}

            <div className={decision === 'not_duplicate' ? 'md:col-span-2' : ''}>
              <label
                htmlFor={`dup-reviewer-${incident.id}`}
                className="block text-xs font-medium text-slate-700 mb-1"
              >
                Reviewer Name <span className="text-red-600">*</span>
              </label>
              <input
                id={`dup-reviewer-${incident.id}`}
                type="text"
                maxLength={100}
                required
                value={reviewerName}
                onChange={(e) => setReviewerName(e.target.value)}
                placeholder="Enter reviewer name or unit"
                className="w-full px-3 py-2 text-sm bg-white border border-slate-200 rounded-md focus:outline-none focus:border-[#0F9488]"
              />
            </div>
          </div>

          <div>
            <div className="flex items-center justify-between mb-1">
              <label
                htmlFor={`dup-note-${incident.id}`}
                className="block text-xs font-medium text-slate-700"
              >
                Duplicate Review Rationale (Optional)
              </label>
              <span className="text-[11px] text-slate-400 tabular-nums">
                {reviewNote.length}/1000
              </span>
            </div>
            <textarea
              id={`dup-note-${incident.id}`}
              rows={2}
              maxLength={1000}
              value={reviewNote}
              onChange={(e) => setReviewNote(e.target.value)}
              placeholder="Note matching landmarks, photo confirmation, or why these represent distinct impacts..."
              className="w-full px-3 py-2 text-sm bg-white border border-slate-200 rounded-md focus:outline-none focus:border-[#0F9488]"
            />
          </div>

          {successMessage && (
            <p className="text-xs font-medium text-emerald-700 bg-emerald-50 border border-emerald-200 rounded-md px-3 py-2">
              {successMessage}
            </p>
          )}
          {errorMessage && (
            <p
              className="text-xs font-medium text-red-700 bg-red-50 border border-red-200 rounded-md px-3 py-2"
              role="alert"
            >
              {errorMessage}
            </p>
          )}

          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <p className="text-xs text-slate-500">
              Completed decisions are final and appended to the verification audit trail.
            </p>
            <button
              type="submit"
              disabled={
                submitting ||
                (decision === 'confirmed_duplicate' && !selectedPrimaryId)
              }
              className="inline-flex items-center justify-center gap-2 px-5 py-2.5 rounded-md bg-[#0F9488] hover:bg-[#0D7F75] disabled:opacity-60 text-white text-sm font-medium transition-colors cursor-pointer shrink-0"
            >
              {submitting && <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />}
              <span>
                {submitting
                  ? 'Saving Decision...'
                  : decision === 'confirmed_duplicate'
                    ? 'Confirm Duplicate Link'
                    : 'Confirm Not Duplicate'}
              </span>
            </button>
          </div>
        </form>
      )}
    </section>
  );
}
