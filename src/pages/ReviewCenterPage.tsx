import { useEffect, useMemo, useState, type FormEvent } from 'react';
import { ArrowUpRight, CheckCircle2, ClipboardCheck, Loader2 } from 'lucide-react';
import { DuplicateAssessmentPanel } from '../components/DuplicateAssessmentPanel.tsx';
import { EvidenceImage } from '../components/EvidenceImage.tsx';
import {
  DuplicateStatusIndicator,
  formatRelativeTime,
  ReviewStatusIndicator,
  SeverityIndicator,
} from '../components/SeverityIndicator.tsx';
import type {
  DuplicateReviewPayload,
  Incident,
  ReviewStatus,
  SeverityLevel,
  UpdateReviewPayload,
} from '../types/incident.ts';

interface ReviewCenterPageProps {
  incidents: Incident[];
  initialSelectedId: string | null;
  onSelectIncident: (id: string) => void;
  onUpdateReview: (id: string, payload: UpdateReviewPayload) => Promise<void>;
  onSubmitDuplicateReview: (id: string, payload: DuplicateReviewPayload) => Promise<void>;
}

export function ReviewCenterPage({
  incidents,
  initialSelectedId,
  onSelectIncident,
  onUpdateReview,
  onSubmitDuplicateReview,
}: ReviewCenterPageProps) {
  const [queueMode, setQueueMode] = useState<'pending' | 'duplicates' | 'all'>('pending');
  const [selectedId, setSelectedId] = useState<string | null>(initialSelectedId);

  const possibleDuplicateCount = useMemo(
    () => incidents.filter((i) => i.duplicateAssessment?.status === 'possible_duplicate').length,
    [incidents]
  );

  const queueList = useMemo(() => {
    const items =
      queueMode === 'pending'
        ? incidents.filter((i) => i.reviewStatus === 'unverified' || i.reviewStatus === 'in_review')
        : queueMode === 'duplicates'
          ? incidents.filter((i) => i.duplicateAssessment?.status === 'possible_duplicate')
          : incidents;
    return [...items].sort(
      (a, b) => new Date(b.reportedAt).getTime() - new Date(a.reportedAt).getTime()
    );
  }, [incidents, queueMode]);

  const activeIncident =
    incidents.find((i) => i.id === selectedId) ?? queueList[0] ?? incidents[0] ?? null;

  const [reviewStatus, setReviewStatus] = useState<ReviewStatus>(
    activeIncident?.reviewStatus ?? 'in_review'
  );
  const [severity, setSeverity] = useState<SeverityLevel>(
    activeIncident?.severity ?? 'medium'
  );
  const [reviewerName, setReviewerName] = useState('Operations Duty Reviewer');
  const [reviewerNotes, setReviewerNotes] = useState(activeIncident?.reviewerNotes ?? '');
  const [saving, setSaving] = useState(false);
  const [saveMessage, setSaveMessage] = useState<string | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  useEffect(() => {
    if (initialSelectedId) {
      setSelectedId(initialSelectedId);
      const target = incidents.find((i) => i.id === initialSelectedId);
      if (target && target.reviewStatus !== 'unverified' && target.reviewStatus !== 'in_review') {
        setQueueMode('all');
      }
    }
    // Only jump selection when initialSelectedId explicitly changes
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [initialSelectedId]);

  useEffect(() => {
    if (activeIncident) {
      setReviewStatus(activeIncident.reviewStatus);
      setSeverity(activeIncident.severity);
      setReviewerNotes(activeIncident.reviewerNotes ?? '');
    }
  }, [activeIncident?.id, activeIncident?.updatedAt]);

  useEffect(() => {
    setSaveMessage(null);
    setErrorMessage(null);
  }, [activeIncident?.id]);

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (!activeIncident) return;
    setSaving(true);
    setSaveMessage(null);
    setErrorMessage(null);
    try {
      await onUpdateReview(activeIncident.id, {
        reviewStatus,
        severity,
        reviewerName: reviewerName.trim() || 'Operations Reviewer',
        reviewerNotes: reviewerNotes.trim(),
      });
      setSaveMessage(`Verification record updated for ${activeIncident.id}.`);
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : 'Failed to save verification update.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="grid grid-cols-1 lg:grid-cols-3 gap-6 items-start">
      {/* Left Queue List */}
      <section className="bg-white border border-slate-200 rounded-lg overflow-hidden">
        <div className="p-4 border-b border-slate-200 space-y-3">
          <div className="flex items-center justify-between">
            <h2 className="text-base font-semibold text-[#0F2740]">Verification Queue</h2>
            <span className="text-xs font-mono tabular-nums text-slate-500">
              {queueList.length} shown
            </span>
          </div>

          <div className="grid grid-cols-3 gap-1 p-1 bg-slate-100 rounded-md">
            <button
              type="button"
              onClick={() => setQueueMode('pending')}
              className={`py-1.5 px-2 text-xs font-medium rounded transition-colors cursor-pointer ${
                queueMode === 'pending'
                  ? 'bg-white text-[#0F2740] shadow-xs'
                  : 'text-slate-600 hover:text-[#0F2740]'
              }`}
            >
              Needs Review
            </button>
            <button
              type="button"
              onClick={() => setQueueMode('duplicates')}
              className={`py-1.5 px-2 text-xs font-medium rounded transition-colors cursor-pointer ${
                queueMode === 'duplicates'
                  ? 'bg-white text-[#0F2740] shadow-xs'
                  : 'text-slate-600 hover:text-[#0F2740]'
              }`}
            >
              Duplicates ({possibleDuplicateCount})
            </button>
            <button
              type="button"
              onClick={() => setQueueMode('all')}
              className={`py-1.5 px-2 text-xs font-medium rounded transition-colors cursor-pointer ${
                queueMode === 'all'
                  ? 'bg-white text-[#0F2740] shadow-xs'
                  : 'text-slate-600 hover:text-[#0F2740]'
              }`}
            >
              All Records
            </button>
          </div>
        </div>

        {queueList.length > 0 ? (
          <ul className="divide-y divide-slate-100 max-h-[640px] overflow-y-auto">
            {queueList.map((inc) => {
              const isSelected = activeIncident?.id === inc.id;
              return (
                <li key={inc.id}>
                  <button
                    type="button"
                    onClick={() => setSelectedId(inc.id)}
                    className={`w-full text-left p-4 transition-colors cursor-pointer ${
                      isSelected ? 'bg-teal-50/70' : 'hover:bg-slate-50'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2 text-xs text-slate-500">
                      <span className="font-mono font-medium text-slate-700">
                        {inc.id}
                        {inc.isDemo ? ' · DEMO' : ''}
                      </span>
                      <span className="tabular-nums">{formatRelativeTime(inc.reportedAt)}</span>
                    </div>
                    <p className="mt-1 text-sm font-medium text-[#0F2740] line-clamp-2">
                      {inc.title}
                    </p>
                    <div className="mt-2 flex flex-wrap items-center gap-1.5">
                      <SeverityIndicator severity={inc.severity} />
                      <ReviewStatusIndicator status={inc.reviewStatus} />
                      {inc.duplicateAssessment &&
                        inc.duplicateAssessment.status !== 'none' && (
                          <DuplicateStatusIndicator status={inc.duplicateAssessment.status} />
                        )}
                    </div>
                  </button>
                </li>
              );
            })}
          </ul>
        ) : (
          <div className="p-8 text-center">
            <CheckCircle2 className="w-8 h-8 text-emerald-600 mx-auto mb-2" aria-hidden="true" />
            <p className="text-sm font-medium text-[#0F2740]">
              {queueMode === 'duplicates'
                ? 'No unresolved duplicate flags'
                : 'All pending items reviewed'}
            </p>
            <p className="text-xs text-slate-500 mt-1">
              Switch to "All Records" above to inspect verified, dismissed, or reviewed reports.
            </p>
          </div>
        )}
      </section>

      {/* Right Verification Workbench */}
      <section className="lg:col-span-2 bg-white border border-slate-200 rounded-lg p-6">
        {activeIncident ? (
          <div className="space-y-6">
            <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-4 border-b border-slate-100 pb-4">
              <div>
                <div className="text-xs font-mono text-slate-500 flex items-center gap-1.5">
                  <span>{activeIncident.id}</span>
                  {activeIncident.isDemo && (
                    <>
                      <span aria-hidden="true">·</span>
                      <span className="font-semibold text-slate-700">DEMO</span>
                    </>
                  )}
                  <span aria-hidden="true">·</span>
                  <span>{activeIncident.locationName}</span>
                </div>
                <h2 className="mt-1 text-lg font-bold text-[#0F2740]">
                  {activeIncident.title}
                </h2>
              </div>

              <button
                type="button"
                onClick={() => onSelectIncident(activeIncident.id)}
                className="inline-flex items-center gap-1.5 text-sm font-medium text-[#0F9488] hover:text-[#0D7F75] whitespace-nowrap shrink-0 cursor-pointer"
              >
                <span>Open Full Details</span>
                <ArrowUpRight className="w-4 h-4" aria-hidden="true" />
              </button>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
              <EvidenceImage
                src={activeIncident.evidenceImageUrl}
                alt={activeIncident.title}
                className="w-full h-52 object-cover"
              />
              <div className="space-y-3 text-sm">
                <div className="flex flex-wrap items-center gap-2">
                  <SeverityIndicator severity={activeIncident.severity} />
                  <ReviewStatusIndicator status={activeIncident.reviewStatus} />
                </div>
                <p className="text-slate-700 leading-relaxed">{activeIncident.description}</p>
                <div className="text-xs text-slate-500 pt-1">
                  Reporter: <span className="text-slate-700 font-medium">{activeIncident.reportedBy}</span>
                </div>
                {activeIncident.aiAnalysis && (
                  <div className="p-3 rounded-md bg-slate-50 border border-slate-200 text-xs space-y-1">
                    <div className="font-semibold text-[#0F2740]">
                      Gemini Summary ({activeIncident.aiAnalysis.confidenceLevel} confidence)
                    </div>
                    <p className="text-slate-600">{activeIncident.aiAnalysis.summary}</p>
                  </div>
                )}
              </div>
            </div>

            <form onSubmit={handleSubmit} className="border-t border-slate-200 pt-5 space-y-4">
              <div className="flex items-center gap-2">
                <ClipboardCheck className="w-4 h-4 text-[#0F9488]" aria-hidden="true" />
                <h3 className="text-base font-semibold text-[#0F2740]">
                  Human Verification Decision
                </h3>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                <div>
                  <label
                    htmlFor="review-status"
                    className="block text-xs font-medium text-slate-700 mb-1"
                  >
                    Verification Status
                  </label>
                  <select
                    id="review-status"
                    value={reviewStatus}
                    onChange={(e) => setReviewStatus(e.target.value as ReviewStatus)}
                    className="w-full px-3 py-2 text-sm bg-white border border-slate-200 rounded-md focus:outline-none focus:border-[#0F9488]"
                  >
                    <option value="unverified">Unverified</option>
                    <option value="in_review">In Review</option>
                    <option value="verified">Verified</option>
                    <option value="dismissed">Dismissed</option>
                  </select>
                </div>

                <div>
                  <label
                    htmlFor="review-severity"
                    className="block text-xs font-medium text-slate-700 mb-1"
                  >
                    Verified Severity
                  </label>
                  <select
                    id="review-severity"
                    value={severity}
                    onChange={(e) => setSeverity(e.target.value as SeverityLevel)}
                    className="w-full px-3 py-2 text-sm bg-white border border-slate-200 rounded-md focus:outline-none focus:border-[#0F9488]"
                  >
                    <option value="critical">Critical</option>
                    <option value="high">High</option>
                    <option value="medium">Medium</option>
                    <option value="low">Low</option>
                  </select>
                </div>

                <div>
                  <label
                    htmlFor="reviewer-name"
                    className="block text-xs font-medium text-slate-700 mb-1"
                  >
                    Reviewer Attribution
                  </label>
                  <input
                    id="reviewer-name"
                    type="text"
                    value={reviewerName}
                    onChange={(e) => setReviewerName(e.target.value)}
                    required
                    className="w-full px-3 py-2 text-sm bg-white border border-slate-200 rounded-md focus:outline-none focus:border-[#0F9488]"
                  />
                </div>
              </div>

              <div>
                <label
                  htmlFor="reviewer-notes"
                  className="block text-xs font-medium text-slate-700 mb-1"
                >
                  Verification Notes &amp; Corroboration Evidence
                </label>
                <textarea
                  id="reviewer-notes"
                  rows={3}
                  value={reviewerNotes}
                  onChange={(e) => setReviewerNotes(e.target.value)}
                  placeholder="Document gauge corroboration, visual confirmation, or reason for status change..."
                  className="w-full px-3 py-2 text-sm bg-white border border-slate-200 rounded-md focus:outline-none focus:border-[#0F9488]"
                />
              </div>

              {saveMessage && (
                <p className="text-xs font-medium text-emerald-700 bg-emerald-50 border border-emerald-200 rounded-md px-3 py-2">
                  {saveMessage}
                </p>
              )}
              {errorMessage && (
                <p className="text-xs font-medium text-red-700 bg-red-50 border border-red-200 rounded-md px-3 py-2">
                  {errorMessage}
                </p>
              )}

              <div className="flex items-center justify-end gap-3">
                <button
                  type="submit"
                  disabled={saving}
                  className="inline-flex items-center gap-2 px-5 py-2.5 rounded-md bg-[#0F9488] hover:bg-[#0D7F75] disabled:opacity-60 text-white text-sm font-medium transition-colors cursor-pointer"
                >
                  {saving && <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />}
                  <span>{saving ? 'Saving Decision...' : 'Save Verification Status'}</span>
                </button>
              </div>
            </form>

            {activeIncident.duplicateAssessment && (
              <div className="border-t border-slate-200 pt-5">
                <DuplicateAssessmentPanel
                  incident={activeIncident}
                  allIncidents={incidents}
                  onSelectIncident={onSelectIncident}
                  onSubmitDuplicateReview={onSubmitDuplicateReview}
                />
              </div>
            )}
          </div>
        ) : (
          <div className="py-12 text-center text-slate-500">
            <p className="text-sm font-medium text-[#0F2740]">No incidents available</p>
          </div>
        )}
      </section>
    </div>
  );
}
