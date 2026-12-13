import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import {
  ArrowUpRight,
  CheckCircle2,
  ClipboardCheck,
  Cpu,
  Loader2,
  Lock,
  LogIn,
  Radio,
  Search,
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
  DuplicateReviewPayload,
  Incident,
  ReviewStatus,
  SeverityLevel,
  UpdateReviewPayload,
  UserRole,
} from '../types/incident.ts';

interface ReviewCenterPageProps {
  incidents: Incident[];
  initialSelectedId: string | null;
  onSelectIncident: (id: string) => void;
  onUpdateReview: (id: string, payload: UpdateReviewPayload) => Promise<void>;
  onSubmitDuplicateReview: (id: string, payload: DuplicateReviewPayload) => Promise<void>;
  isAuthenticated?: boolean;
  userRole?: UserRole | null;
  onRequireAuth?: () => void;
}

type QueueViewMode = 'pending' | 'verified' | 'dismissed' | 'duplicates' | 'all';
type OriginFilter = 'all' | 'field' | 'demo';

const SEVERITY_RANK: Record<SeverityLevel, number> = {
  critical: 4,
  high: 3,
  medium: 2,
  low: 1,
};

const REVIEW_STATUS_CHOICES: Array<{
  value: ReviewStatus;
  label: string;
  helper: string;
}> = [
  { value: 'unverified', label: 'Unverified', helper: 'Awaiting initial triage' },
  { value: 'in_review', label: 'In Review', helper: 'Active corroboration' },
  { value: 'verified', label: 'Verified', helper: 'Confirmed operational' },
  { value: 'dismissed', label: 'Dismissed', helper: 'Rejected / not actionable' },
];

export function ReviewCenterPage({
  incidents,
  initialSelectedId,
  onSelectIncident,
  onUpdateReview,
  onSubmitDuplicateReview,
  isAuthenticated = false,
  userRole = null,
  onRequireAuth,
}: ReviewCenterPageProps) {
  const canReview = Boolean(isAuthenticated) && isReviewerRole(userRole);
  const [queueMode, setQueueMode] = useState<QueueViewMode>('pending');
  const [searchQuery, setSearchQuery] = useState('');
  const [originFilter, setOriginFilter] = useState<OriginFilter>('all');
  const [severityFilter, setSeverityFilter] = useState<SeverityLevel | 'all'>('all');
  const [selectedId, setSelectedId] = useState<string | null>(initialSelectedId);
  const workbenchRef = useRef<HTMLElement | null>(null);

  const handleSelectQueueItem = (id: string) => {
    setSelectedId(id);
    if (typeof window !== 'undefined' && window.innerWidth < 1024) {
      const reducedMotion = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
      requestAnimationFrame(() => {
        workbenchRef.current?.scrollIntoView({
          behavior: reducedMotion ? 'auto' : 'smooth',
          block: 'start',
        });
      });
    }
  };

  const counts = useMemo(() => {
    const pending = incidents.filter(
      (i) => i.reviewStatus === 'unverified' || i.reviewStatus === 'in_review'
    ).length;
    const verified = incidents.filter((i) => i.reviewStatus === 'verified').length;
    const dismissed = incidents.filter((i) => i.reviewStatus === 'dismissed').length;
    const duplicates = incidents.filter(
      (i) => i.duplicateAssessment?.status === 'possible_duplicate'
    ).length;
    const demo = incidents.filter((i) => i.isDemo).length;
    const field = incidents.length - demo;
    return { pending, verified, dismissed, duplicates, demo, field };
  }, [incidents]);

  const queueList = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const filtered = incidents.filter((inc) => {
      if (
        queueMode === 'pending' &&
        inc.reviewStatus !== 'unverified' &&
        inc.reviewStatus !== 'in_review'
      ) {
        return false;
      }
      if (queueMode === 'verified' && inc.reviewStatus !== 'verified') return false;
      if (queueMode === 'dismissed' && inc.reviewStatus !== 'dismissed') return false;
      if (
        queueMode === 'duplicates' &&
        inc.duplicateAssessment?.status !== 'possible_duplicate'
      ) {
        return false;
      }
      if (originFilter === 'field' && inc.isDemo) return false;
      if (originFilter === 'demo' && !inc.isDemo) return false;
      if (severityFilter !== 'all' && inc.severity !== severityFilter) return false;
      if (!q) return true;
      return (
        inc.id.toLowerCase().includes(q) ||
        inc.title.toLowerCase().includes(q) ||
        inc.locationName.toLowerCase().includes(q) ||
        inc.sector.toLowerCase().includes(q) ||
        inc.reportedBy.toLowerCase().includes(q)
      );
    });

    // Prioritize higher severity first inside pending/duplicates queues, then newest
    return [...filtered].sort((a, b) => {
      if (queueMode === 'pending' || queueMode === 'duplicates') {
        const sevDiff = SEVERITY_RANK[b.severity] - SEVERITY_RANK[a.severity];
        if (sevDiff !== 0) return sevDiff;
      }
      return new Date(b.reportedAt).getTime() - new Date(a.reportedAt).getTime();
    });
  }, [incidents, queueMode, originFilter, severityFilter, searchQuery]);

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
      if (target) {
        if (target.reviewStatus === 'verified') setQueueMode('verified');
        else if (target.reviewStatus === 'dismissed') setQueueMode('dismissed');
        else setQueueMode('pending');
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
    if (!activeIncident || !canReview) return;

    const trimmedReviewer = reviewerName.trim();
    if (!trimmedReviewer) {
      setErrorMessage('Reviewer name is required to record a verification decision.');
      return;
    }

    setSaving(true);
    setSaveMessage(null);
    setErrorMessage(null);
    try {
      await onUpdateReview(activeIncident.id, {
        reviewStatus,
        severity,
        reviewerName: trimmedReviewer,
        reviewerNotes: reviewerNotes.trim(),
      });
      setSaveMessage(
        `Verification decision saved for ${activeIncident.id} (${reviewStatus.replace('_', ' ')} · ${severity}).`
      );
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : 'Failed to save verification update.');
    } finally {
      setSaving(false);
    }
  };

  const hasSubFilters =
    searchQuery.trim() !== '' || originFilter !== 'all' || severityFilter !== 'all';

  return (
    <div className="space-y-5 min-w-0">
      {/* Review Queue Executive Summary Strip */}
      <section
        aria-label="Human review queue summary"
        className="bg-white border border-slate-200/90 rounded-xl px-4 sm:px-5 py-4 flex flex-col lg:flex-row lg:items-center justify-between gap-3"
      >
        <div className="min-w-0">
          <h2 className="text-base sm:text-lg font-bold text-[#0F2740]">
            Human Verification Workbench
          </h2>
          <p className="text-xs sm:text-sm text-slate-500 mt-0.5">
            Corroborate field reports, review Gemini advisory output, and record authoritative
            operational statuses.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 text-xs text-slate-600 tabular-nums shrink-0">
          <span>
            <strong className="font-semibold text-[#0F2740]">{counts.pending}</strong> Pending
          </span>
          <span className="text-slate-300" aria-hidden="true">
            ·
          </span>
          <span>
            <strong className="font-semibold text-[#15803D]">{counts.verified}</strong> Verified
          </span>
          <span className="text-slate-300" aria-hidden="true">
            ·
          </span>
          <span>
            <strong className="font-semibold text-slate-600">{counts.dismissed}</strong> Dismissed
          </span>
          <span className="text-slate-300" aria-hidden="true">
            ·
          </span>
          <span className="inline-flex items-center gap-1">
            <Radio className="w-3.5 h-3.5 text-[#0F9488]" aria-hidden="true" />
            <strong className="font-semibold text-[#0F766E]">{counts.field}</strong> Field /{' '}
            {counts.demo} DEMO
          </span>
        </div>
      </section>

      {/* Main Split: Prioritized Queue (Left) + Workbench (Right) */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* Left: Prioritized Verification Queue */}
        <section
          aria-label="Prioritized verification queue"
          className="lg:col-span-5 xl:col-span-4 bg-white border border-slate-200/90 rounded-xl overflow-hidden"
        >
          <div className="p-4 border-b border-slate-200/80 space-y-3">
            {/* Status View Tabs */}
            <div
              className="flex flex-wrap gap-1 p-1 bg-slate-100 rounded-lg"
              role="group"
              aria-label="Review status views"
            >
              {(
                [
                  { id: 'pending', label: `Pending (${counts.pending})` },
                  { id: 'verified', label: `Verified (${counts.verified})` },
                  { id: 'dismissed', label: `Dismissed (${counts.dismissed})` },
                  { id: 'duplicates', label: `Duplicates (${counts.duplicates})` },
                  { id: 'all', label: `All (${incidents.length})` },
                ] as const
              ).map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setQueueMode(tab.id)}
                  aria-pressed={queueMode === tab.id}
                  className={`px-2.5 py-1.5 text-xs font-semibold rounded-md transition-colors whitespace-nowrap tabular-nums cursor-pointer ${
                    queueMode === tab.id
                      ? 'bg-[#0F2740] text-white'
                      : 'text-slate-600 hover:text-[#0F2740]'
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>

            {/* Queue Search */}
            <div className="relative">
              <label htmlFor="review-queue-search" className="sr-only">
                Search review queue
              </label>
              <Search
                className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
                aria-hidden="true"
              />
              <input
                id="review-queue-search"
                type="search"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search ID, title, location, reporter..."
                className="w-full pl-8 pr-8 py-2 text-xs bg-[#F8FAFC] border border-slate-200 rounded-lg text-[#0F2740] placeholder:text-slate-400 focus:outline-none focus:bg-white focus:border-[#0F9488]"
              />
              {searchQuery && (
                <button
                  type="button"
                  onClick={() => setSearchQuery('')}
                  className="absolute right-2 top-1/2 -translate-y-1/2 p-1 text-slate-400 hover:text-slate-700 cursor-pointer"
                  aria-label="Clear review queue search"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              )}
            </div>

            {/* Origin & Severity Compact Filters */}
            <div className="grid grid-cols-2 gap-2">
              <select
                value={originFilter}
                onChange={(e) => setOriginFilter(e.target.value as OriginFilter)}
                aria-label="Filter review queue by origin"
                className="w-full px-2.5 py-1.5 text-xs font-medium bg-white border border-slate-200 rounded-lg text-[#0F2740] focus:outline-none focus:border-[#0F9488]"
              >
                <option value="all">All Origins</option>
                <option value="field">Field Reports</option>
                <option value="demo">DEMO Records</option>
              </select>

              <select
                value={severityFilter}
                onChange={(e) => setSeverityFilter(e.target.value as SeverityLevel | 'all')}
                aria-label="Filter review queue by severity"
                className="w-full px-2.5 py-1.5 text-xs font-medium bg-white border border-slate-200 rounded-lg text-[#0F2740] focus:outline-none focus:border-[#0F9488]"
              >
                <option value="all">All Severities</option>
                <option value="critical">Critical</option>
                <option value="high">High</option>
                <option value="medium">Medium</option>
                <option value="low">Low</option>
              </select>
            </div>

            <div className="flex items-center justify-between text-[11px] text-slate-500 tabular-nums">
              <span>
                {queueList.length} incident{queueList.length === 1 ? '' : 's'} shown
                {queueMode === 'pending' ? ' · severity prioritized' : ''}
              </span>
              {hasSubFilters && (
                <button
                  type="button"
                  onClick={() => {
                    setSearchQuery('');
                    setOriginFilter('all');
                    setSeverityFilter('all');
                  }}
                  className="font-semibold text-[#0F9488] hover:text-[#0D7F75] cursor-pointer"
                >
                  Clear filters
                </button>
              )}
            </div>
          </div>

          {queueList.length > 0 ? (
            <ul className="divide-y divide-slate-100 max-h-[320px] lg:max-h-[680px] overflow-y-auto fl-scroll">
              {queueList.map((inc) => {
                const isSelected = activeIncident?.id === inc.id;
                return (
                  <li key={inc.id}>
                    <button
                      type="button"
                      onClick={() => handleSelectQueueItem(inc.id)}
                      aria-current={isSelected ? 'true' : undefined}
                      className={`w-full text-left p-4 transition-colors cursor-pointer space-y-1.5 ${
                        isSelected
                          ? 'bg-[#F0FDFA] ring-1 ring-inset ring-[#0F9488]/40'
                          : 'hover:bg-[#F8FAFC]'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2 text-xs text-slate-500">
                        <span className="flex items-center gap-1.5 min-w-0">
                          <span className="font-mono font-semibold text-[#0F2740]">
                            {inc.id}
                          </span>
                          <span className="text-slate-300" aria-hidden="true">
                            ·
                          </span>
                          <RecordOriginIndicator isDemo={inc.isDemo} />
                        </span>
                        <span className="tabular-nums shrink-0">
                          {formatRelativeTime(inc.reportedAt)}
                        </span>
                      </div>

                      <p className="text-sm font-semibold text-[#0F2740] line-clamp-2 leading-snug">
                        {inc.title}
                      </p>

                      <p className="text-xs text-slate-500 truncate">{inc.locationName}</p>

                      <div className="pt-1 flex flex-wrap items-center gap-x-3 gap-y-1">
                        <SeverityIndicator severity={inc.severity} />
                        <ReviewStatusIndicator status={inc.reviewStatus} />
                        {inc.duplicateAssessment &&
                          inc.duplicateAssessment.status !== 'none' && (
                            <DuplicateStatusIndicator
                              status={inc.duplicateAssessment.status}
                            />
                          )}
                      </div>
                    </button>
                  </li>
                );
              })}
            </ul>
          ) : (
            <div className="p-8 text-center space-y-1.5">
              <CheckCircle2 className="w-7 h-7 text-[#15803D] mx-auto" aria-hidden="true" />
              <p className="text-sm font-semibold text-[#0F2740]">
                {hasSubFilters
                  ? 'No incidents match active filters'
                  : queueMode === 'duplicates'
                    ? 'No unresolved duplicate flags'
                    : queueMode === 'pending'
                      ? 'All pending incidents reviewed'
                      : `No ${queueMode} records found`}
              </p>
              <p className="text-xs text-slate-500">
                Switch status views or clear filters above to inspect other incidents.
              </p>
            </div>
          )}
        </section>

        {/* Right: Active Incident Review Workbench */}
        <section
          ref={workbenchRef}
          aria-label="Human verification decision workbench"
          className="lg:col-span-7 xl:col-span-8 bg-white border border-slate-200/90 rounded-xl overflow-hidden scroll-mt-20"
        >
          {activeIncident ? (
            <div className="divide-y divide-slate-200/80">
              {/* Workbench Header */}
              <div className="p-5 sm:p-6 flex flex-col sm:flex-row sm:items-start justify-between gap-4">
                <div className="space-y-1.5 min-w-0">
                  <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-slate-500">
                    <span className="font-mono font-semibold text-[#0F2740]">
                      {activeIncident.id}
                    </span>
                    <span className="text-slate-300" aria-hidden="true">
                      ·
                    </span>
                    <RecordOriginIndicator isDemo={activeIncident.isDemo} />
                    <span className="text-slate-300" aria-hidden="true">
                      ·
                    </span>
                    <span>{activeIncident.locationName}</span>
                  </div>
                  <h3 className="text-lg sm:text-xl font-bold text-[#0F2740] leading-snug">
                    {activeIncident.title}
                  </h3>
                  <div className="flex flex-wrap items-center gap-x-4 gap-y-1 pt-0.5">
                    <SeverityIndicator severity={activeIncident.severity} />
                    <ReviewStatusIndicator status={activeIncident.reviewStatus} />
                    {activeIncident.duplicateAssessment &&
                      activeIncident.duplicateAssessment.status !== 'none' && (
                        <DuplicateStatusIndicator
                          status={activeIncident.duplicateAssessment.status}
                        />
                      )}
                  </div>
                </div>

                <button
                  type="button"
                  onClick={() => onSelectIncident(activeIncident.id)}
                  className="w-full sm:w-auto inline-flex items-center justify-center gap-1.5 px-3.5 py-2 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-xs sm:text-sm font-semibold text-[#0F9488] whitespace-nowrap shrink-0 cursor-pointer self-start"
                >
                  <span>Full Evidence &amp; Details</span>
                  <ArrowUpRight className="w-4 h-4" aria-hidden="true" />
                </button>
              </div>

              {/* Quick Evidence & AI Advisory Context */}
              <div className="p-5 sm:p-6 grid grid-cols-1 md:grid-cols-2 gap-5">
                <div className="space-y-2">
                  <EvidenceImage
                    src={activeIncident.evidenceImageUrl}
                    alt={activeIncident.evidenceCaption || activeIncident.title}
                    className="w-full h-52 object-cover"
                  />
                  <div className="flex items-center justify-between gap-2 text-xs text-slate-500">
                    <span className="truncate">
                      Reporter:{' '}
                      <strong className="font-medium text-slate-700">
                        {activeIncident.reportedBy}
                      </strong>
                    </span>
                    <span className="font-mono tabular-nums shrink-0">
                      {formatRelativeTime(activeIncident.reportedAt)}
                    </span>
                  </div>
                </div>

                <div className="space-y-3.5 text-sm">
                  <div>
                    <h4 className="text-xs font-semibold text-slate-500 mb-1">
                      Original Report Description
                    </h4>
                    <p className="text-slate-700 leading-relaxed">{activeIncident.description}</p>
                  </div>

                  {activeIncident.aiAnalysis ? (
                    <div className="rounded-lg bg-[#0F2740] text-slate-100 p-3.5 space-y-2 text-xs">
                      <div className="flex items-center justify-between gap-2">
                        <span className="inline-flex items-center gap-1.5 font-semibold text-white">
                          <Cpu className="w-3.5 h-3.5 text-[#5EEAD4]" aria-hidden="true" />
                          <span>Gemini AI Advisory</span>
                        </span>
                        <span className="font-mono text-[11px] text-[#5EEAD4] capitalize">
                          {activeIncident.aiAnalysis.confidenceLevel} confidence
                        </span>
                      </div>
                      <p className="text-slate-200 leading-relaxed">
                        {activeIncident.aiAnalysis.summary}
                      </p>
                      <div className="pt-1.5 border-t border-white/10 flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-300">
                        <span>
                          Suggested:{' '}
                          <strong className="text-white capitalize">
                            {activeIncident.aiAnalysis.suggestedSeverity}
                          </strong>
                        </span>
                        <span>Depth: {activeIncident.aiAnalysis.estimatedWaterDepth}</span>
                      </div>
                    </div>
                  ) : (
                    <div className="rounded-lg bg-[#F8FAFC] border border-slate-200/80 p-3 text-xs text-slate-600 flex items-center justify-between gap-2">
                      <span>No Gemini AI analysis yet for this record.</span>
                      <button
                        type="button"
                        onClick={() => onSelectIncident(activeIncident.id)}
                        className="font-semibold text-[#0F9488] hover:text-[#0D7F75] whitespace-nowrap cursor-pointer"
                      >
                        Run in Details →
                      </button>
                    </div>
                  )}
                </div>
              </div>

              {/* Human Verification Decision Form */}
              <form onSubmit={handleSubmit} className="p-5 sm:p-6 space-y-5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <ClipboardCheck className="w-4 h-4 text-[#0F9488]" aria-hidden="true" />
                    <h4 className="text-base font-bold text-[#0F2740]">
                      Human Verification Decision
                    </h4>
                  </div>
                  <span className="text-xs text-slate-500">
                    Appends directly to the verification audit trail
                  </span>
                </div>

                {!canReview && (
                  <div
                    role="status"
                    className="rounded-lg bg-slate-50 border border-slate-200/90 px-4 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs text-slate-700"
                  >
                    <div className="flex items-start gap-2.5 min-w-0">
                      <Lock className="w-4 h-4 text-slate-500 shrink-0 mt-0.5" aria-hidden="true" />
                      <p className="leading-relaxed">
                        {isAuthenticated ? (
                          <>
                            <strong className="font-semibold text-[#0F2740]">
                              Reviewer permissions required.
                            </strong>{' '}
                            Signed in as Citizen — reviewer or admin permissions are required to
                            record verification decisions.
                          </>
                        ) : (
                          <>
                            <strong className="font-semibold text-[#0F2740]">
                              Reviewer sign-in required.
                            </strong>{' '}
                            You can browse the review queue in read-only mode; sign in with a
                            reviewer account to save verification decisions.
                          </>
                        )}
                      </p>
                    </div>
                    {!isAuthenticated && onRequireAuth && (
                      <button
                        type="button"
                        onClick={onRequireAuth}
                        className="inline-flex items-center justify-center gap-1.5 px-3.5 py-2 rounded-lg bg-[#0F2740] hover:bg-[#173A59] text-white text-xs font-semibold whitespace-nowrap shrink-0 cursor-pointer"
                      >
                        <LogIn className="w-3.5 h-3.5" aria-hidden="true" />
                        <span>Sign In</span>
                      </button>
                    )}
                  </div>
                )}

                {/* Status Action Selector Buttons */}
                <div>
                  <span className="block text-xs font-semibold text-slate-700 mb-2">
                    Verification Status
                  </span>
                  <div
                    className="grid grid-cols-2 sm:grid-cols-4 gap-2"
                    role="group"
                    aria-label="Select verification status"
                  >
                    {REVIEW_STATUS_CHOICES.map((choice) => {
                      const active = reviewStatus === choice.value;
                      return (
                        <button
                          key={choice.value}
                          type="button"
                          disabled={!canReview || saving}
                          onClick={() => setReviewStatus(choice.value)}
                          aria-pressed={active}
                          className={`text-left p-2.5 rounded-lg border transition-colors cursor-pointer disabled:opacity-60 disabled:cursor-not-allowed ${
                            active
                              ? 'border-[#0F9488] bg-[#F0FDFA]'
                              : 'border-slate-200 bg-white hover:bg-slate-50'
                          }`}
                        >
                          <span className="block text-xs font-semibold text-[#0F2740]">
                            {choice.label}
                          </span>
                          <span className="block text-[11px] text-slate-500 mt-0.5 leading-snug">
                            {choice.helper}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div>
                    <label
                      htmlFor="review-severity"
                      className="block text-xs font-semibold text-slate-700 mb-1.5"
                    >
                      Verified Severity
                    </label>
                    <select
                      id="review-severity"
                      value={severity}
                      disabled={!canReview || saving}
                      onChange={(e) => setSeverity(e.target.value as SeverityLevel)}
                      className="w-full px-3 py-2 text-sm bg-white border border-slate-200 rounded-lg focus:outline-none focus:border-[#0F9488] disabled:bg-slate-50 disabled:text-slate-500"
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
                      className="block text-xs font-semibold text-slate-700 mb-1.5"
                    >
                      Reviewer Attribution <span className="text-red-600">*</span>
                    </label>
                    <input
                      id="reviewer-name"
                      type="text"
                      value={reviewerName}
                      disabled={!canReview || saving}
                      onChange={(e) => setReviewerName(e.target.value)}
                      required
                      maxLength={100}
                      className="w-full px-3 py-2 text-sm bg-white border border-slate-200 rounded-lg focus:outline-none focus:border-[#0F9488] disabled:bg-slate-50 disabled:text-slate-500"
                    />
                  </div>
                </div>

                <div>
                  <label
                    htmlFor="reviewer-notes"
                    className="block text-xs font-semibold text-slate-700 mb-1.5"
                  >
                    Verification Notes &amp; Corroboration Evidence
                  </label>
                  <textarea
                    id="reviewer-notes"
                    rows={3}
                    value={reviewerNotes}
                    disabled={!canReview || saving}
                    onChange={(e) => setReviewerNotes(e.target.value)}
                    placeholder="Document gauge corroboration, visual confirmation, or rationale for verification status..."
                    className="w-full px-3 py-2 text-sm bg-white border border-slate-200 rounded-lg focus:outline-none focus:border-[#0F9488] disabled:bg-slate-50 disabled:text-slate-500"
                  />
                </div>

                {saveMessage && (
                  <p
                    role="status"
                    className="text-xs font-medium text-emerald-800 bg-emerald-50 border border-emerald-200 rounded-lg px-3.5 py-2.5"
                  >
                    {saveMessage}
                  </p>
                )}
                {errorMessage && (
                  <p
                    role="alert"
                    className="text-xs font-medium text-red-800 bg-red-50 border border-red-200 rounded-lg px-3.5 py-2.5"
                  >
                    {errorMessage}
                  </p>
                )}

                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pt-1">
                  <p className="text-xs text-slate-500">
                    Updates operational status without modifying the original citizen submission.
                  </p>
                  {!isAuthenticated && onRequireAuth ? (
                    <button
                      type="button"
                      onClick={onRequireAuth}
                      className="w-full sm:w-auto inline-flex items-center justify-center gap-2 px-5 py-2.5 rounded-lg bg-[#0F2740] hover:bg-[#173A59] text-white text-sm font-semibold transition-colors cursor-pointer shrink-0"
                    >
                      <LogIn className="w-4 h-4" aria-hidden="true" />
                      <span>Sign In as Reviewer</span>
                    </button>
                  ) : (
                    <button
                      type="submit"
                      disabled={saving || !canReview}
                      className="w-full sm:w-auto inline-flex items-center justify-center gap-2 px-5 py-2.5 rounded-lg bg-[#0F9488] hover:bg-[#0D7F75] disabled:opacity-60 text-white text-sm font-semibold transition-colors cursor-pointer disabled:cursor-not-allowed shrink-0"
                    >
                      {saving && <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />}
                      <span>
                        {!canReview
                          ? 'Reviewer Access Required'
                          : saving
                            ? 'Saving Decision...'
                            : 'Save Verification Decision'}
                      </span>
                    </button>
                  )}
                </div>
              </form>

              {/* Embedded Duplicate Assessment when present */}
              {activeIncident.duplicateAssessment && (
                <div className="p-5 sm:p-6 bg-[#F8FAFC]/60">
                  <DuplicateAssessmentPanel
                    incident={activeIncident}
                    allIncidents={incidents}
                    onSelectIncident={onSelectIncident}
                    onSubmitDuplicateReview={onSubmitDuplicateReview}
                    canReview={canReview}
                    isAuthenticated={isAuthenticated}
                    onRequireAuth={onRequireAuth}
                  />
                </div>
              )}
            </div>
          ) : (
            <div className="py-14 px-6 text-center text-slate-500">
              <p className="text-sm font-semibold text-[#0F2740]">No incidents available</p>
              <p className="text-xs text-slate-500 mt-1">
                Submit a report to populate the human review workbench.
              </p>
            </div>
          )}
        </section>
      </div>
    </div>
  );
}
