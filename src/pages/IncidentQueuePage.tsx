import { useEffect, useMemo, useState } from 'react';
import {
  ArrowUpDown,
  ArrowUpRight,
  Camera,
  Radio,
  Search,
  SlidersHorizontal,
  X,
} from 'lucide-react';
import {
  DuplicateStatusIndicator,
  formatRelativeTime,
  RecordOriginIndicator,
  ReviewStatusIndicator,
  SeverityIndicator,
} from '../components/SeverityIndicator.tsx';
import type {
  DuplicateStatus,
  HazardCategory,
  Incident,
  ReviewStatus,
  SeverityLevel,
} from '../types/incident.ts';

interface IncidentQueuePageProps {
  incidents: Incident[];
  initialSeverity?: SeverityLevel | 'all';
  initialStatus?: ReviewStatus | 'all';
  onSelectIncident: (id: string) => void;
}

type OriginFilter = 'all' | 'field' | 'demo';
type SortOption = 'newest' | 'oldest' | 'severity' | 'pending_first';

const SEVERITY_RANK: Record<SeverityLevel, number> = {
  critical: 4,
  high: 3,
  medium: 2,
  low: 1,
};

const PENDING_RANK: Record<ReviewStatus, number> = {
  unverified: 4,
  in_review: 3,
  verified: 2,
  dismissed: 1,
};

const CATEGORIES: HazardCategory[] = [
  'Road Flooding',
  'River Overflow',
  'Drainage Backup',
  'Coastal Surge',
  'Infrastructure Risk',
];

export function IncidentQueuePage({
  incidents,
  initialSeverity = 'all',
  initialStatus = 'all',
  onSelectIncident,
}: IncidentQueuePageProps) {
  const [searchQuery, setSearchQuery] = useState('');
  const [severityFilter, setSeverityFilter] = useState<SeverityLevel | 'all'>(initialSeverity);
  const [statusFilter, setStatusFilter] = useState<ReviewStatus | 'all'>(initialStatus);
  const [originFilter, setOriginFilter] = useState<OriginFilter>('all');
  const [duplicateFilter, setDuplicateFilter] = useState<DuplicateStatus | 'all'>('all');
  const [categoryFilter, setCategoryFilter] = useState<HazardCategory | 'all'>('all');
  const [sortBy, setSortBy] = useState<SortOption>('newest');

  useEffect(() => {
    setSeverityFilter(initialSeverity);
    setStatusFilter(initialStatus);
  }, [initialSeverity, initialStatus]);

  const summary = useMemo(() => {
    const demoCount = incidents.filter((i) => i.isDemo).length;
    const fieldCount = incidents.length - demoCount;
    const priorityCount = incidents.filter(
      (i) => i.reviewStatus !== 'dismissed' && (i.severity === 'critical' || i.severity === 'high')
    ).length;
    const pendingCount = incidents.filter(
      (i) => i.reviewStatus === 'unverified' || i.reviewStatus === 'in_review'
    ).length;
    return { demoCount, fieldCount, priorityCount, pendingCount };
  }, [incidents]);

  const filtered = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return incidents
      .filter((inc) => {
        if (severityFilter !== 'all' && inc.severity !== severityFilter) return false;
        if (statusFilter !== 'all' && inc.reviewStatus !== statusFilter) return false;
        if (originFilter === 'field' && inc.isDemo) return false;
        if (originFilter === 'demo' && !inc.isDemo) return false;
        if (
          duplicateFilter !== 'all' &&
          (inc.duplicateAssessment?.status ?? 'none') !== duplicateFilter
        ) {
          return false;
        }
        if (categoryFilter !== 'all' && inc.category !== categoryFilter) return false;
        if (!q) return true;
        return (
          inc.id.toLowerCase().includes(q) ||
          inc.title.toLowerCase().includes(q) ||
          inc.description.toLowerCase().includes(q) ||
          inc.locationName.toLowerCase().includes(q) ||
          inc.sector.toLowerCase().includes(q) ||
          inc.reportedBy.toLowerCase().includes(q) ||
          inc.category.toLowerCase().includes(q)
        );
      })
      .sort((a, b) => {
        if (sortBy === 'severity') {
          const diff = SEVERITY_RANK[b.severity] - SEVERITY_RANK[a.severity];
          if (diff !== 0) return diff;
        }
        if (sortBy === 'pending_first') {
          const diff = PENDING_RANK[b.reviewStatus] - PENDING_RANK[a.reviewStatus];
          if (diff !== 0) return diff;
          const sevDiff = SEVERITY_RANK[b.severity] - SEVERITY_RANK[a.severity];
          if (sevDiff !== 0) return sevDiff;
        }
        if (sortBy === 'oldest') {
          return new Date(a.reportedAt).getTime() - new Date(b.reportedAt).getTime();
        }
        return new Date(b.reportedAt).getTime() - new Date(a.reportedAt).getTime();
      });
  }, [
    incidents,
    searchQuery,
    severityFilter,
    statusFilter,
    originFilter,
    duplicateFilter,
    categoryFilter,
    sortBy,
  ]);

  const activeFilterCount = [
    searchQuery.trim() !== '',
    severityFilter !== 'all',
    statusFilter !== 'all',
    originFilter !== 'all',
    duplicateFilter !== 'all',
    categoryFilter !== 'all',
  ].filter(Boolean).length;

  const hasActiveFilters = activeFilterCount > 0;

  const clearFilters = () => {
    setSearchQuery('');
    setSeverityFilter('all');
    setStatusFilter('all');
    setOriginFilter('all');
    setDuplicateFilter('all');
    setCategoryFilter('all');
  };

  return (
    <div className="space-y-5 min-w-0">
      {/* Triage Queue Summary Header */}
      <div className="bg-white border border-slate-200/90 rounded-xl px-4 sm:px-5 py-4 flex flex-col lg:flex-row lg:items-center justify-between gap-3">
        <div className="min-w-0">
          <h2 className="text-base sm:text-lg font-bold text-[#0F2740]">
            Incident Triage Queue
          </h2>
          <p className="text-xs sm:text-sm text-slate-500 mt-0.5">
            Search, filter, and prioritize incoming field reports alongside labeled synthetic DEMO
            records.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 text-xs text-slate-600 tabular-nums shrink-0">
          <span>
            <strong className="font-semibold text-[#0F2740]">{incidents.length}</strong> total
          </span>
          <span className="text-slate-300" aria-hidden="true">
            ·
          </span>
          <span className="inline-flex items-center gap-1">
            <Radio className="w-3.5 h-3.5 text-[#0F9488]" aria-hidden="true" />
            <strong className="font-semibold text-[#0F766E]">{summary.fieldCount}</strong> Field
            Report{summary.fieldCount === 1 ? '' : 's'}
          </span>
          <span className="text-slate-300" aria-hidden="true">
            ·
          </span>
          <span>
            <strong className="font-semibold text-[#0F2740]">{summary.demoCount}</strong> DEMO
          </span>
          <span className="text-slate-300 hidden sm:inline" aria-hidden="true">
            ·
          </span>
          <span className="hidden sm:inline">
            <strong className="font-semibold text-[#B91C1C]">{summary.priorityCount}</strong>{' '}
            Critical/High
          </span>
          <span className="text-slate-300 hidden sm:inline" aria-hidden="true">
            ·
          </span>
          <span className="hidden sm:inline">
            <strong className="font-semibold text-[#0F2740]">{summary.pendingCount}</strong>{' '}
            pending review
          </span>
        </div>
      </div>

      {/* Search & Multi-Facet Filter Toolbar */}
      <section
        aria-label="Filter and sort incidents"
        className="bg-white border border-slate-200/90 rounded-xl p-4 space-y-3.5"
      >
        {/* Row 1: Search + Origin Segmented Filter + Sort */}
        <div className="flex flex-col lg:flex-row gap-3">
          <div className="relative flex-1 min-w-0">
            <label htmlFor="queue-search-input" className="sr-only">
              Search incidents by ID, title, location, sector, reporter, or category
            </label>
            <Search
              className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none"
              aria-hidden="true"
            />
            <input
              id="queue-search-input"
              type="search"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search ID, title, location, sector, or reporter..."
              className="w-full pl-10 pr-9 py-2.5 text-sm bg-[#F8FAFC] border border-slate-200 rounded-lg text-[#0F2740] placeholder:text-slate-400 focus:outline-none focus:bg-white focus:border-[#0F9488] transition-colors"
            />
            {searchQuery && (
              <button
                type="button"
                onClick={() => setSearchQuery('')}
                className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 rounded text-slate-400 hover:text-slate-700 cursor-pointer"
                aria-label="Clear search query"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            )}
          </div>

          <div className="flex flex-wrap sm:flex-nowrap items-center gap-2.5">
            {/* Origin Filter */}
            <div
              className="inline-flex items-center p-1 bg-slate-100 rounded-lg w-full sm:w-auto"
              role="group"
              aria-label="Filter by record origin"
            >
              {(
                [
                  { id: 'all', label: 'All Origins' },
                  { id: 'field', label: `Field (${summary.fieldCount})` },
                  { id: 'demo', label: `DEMO (${summary.demoCount})` },
                ] as const
              ).map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => setOriginFilter(opt.id)}
                  aria-pressed={originFilter === opt.id}
                  className={`flex-1 sm:flex-initial px-3 py-1.5 text-xs font-semibold rounded-md transition-colors whitespace-nowrap tabular-nums cursor-pointer ${
                    originFilter === opt.id
                      ? 'bg-[#0F2740] text-white'
                      : 'text-slate-600 hover:text-[#0F2740]'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>

            {/* Sort Select */}
            <div className="relative flex-1 sm:flex-initial">
              <label htmlFor="queue-sort-select" className="sr-only">
                Sort incidents
              </label>
              <ArrowUpDown
                className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
                aria-hidden="true"
              />
              <select
                id="queue-sort-select"
                value={sortBy}
                onChange={(e) => setSortBy(e.target.value as SortOption)}
                className="w-full sm:w-auto pl-8 pr-7 py-2 text-xs sm:text-sm font-medium bg-white border border-slate-200 rounded-lg text-[#0F2740] focus:outline-none focus:border-[#0F9488] cursor-pointer"
              >
                <option value="newest">Sort: Newest First</option>
                <option value="severity">Sort: Highest Severity</option>
                <option value="pending_first">Sort: Pending Review First</option>
                <option value="oldest">Sort: Oldest First</option>
              </select>
            </div>
          </div>
        </div>

        {/* Row 2: Severity Segmented Tabs + Dropdown Refinements */}
        <div className="flex flex-col xl:flex-row xl:items-center justify-between gap-3 pt-1 border-t border-slate-100">
          <div
            className="flex flex-wrap items-center gap-1 p-1 bg-slate-100 rounded-lg self-start max-w-full"
            role="group"
            aria-label="Filter by severity"
          >
            {(['all', 'critical', 'high', 'medium', 'low'] as const).map((lvl) => (
              <button
                key={lvl}
                type="button"
                onClick={() => setSeverityFilter(lvl)}
                aria-pressed={severityFilter === lvl}
                className={`px-2.5 sm:px-3 py-1.5 text-xs font-semibold rounded-md transition-colors whitespace-nowrap cursor-pointer ${
                  severityFilter === lvl
                    ? 'bg-white text-[#0F2740] shadow-xs'
                    : 'text-slate-600 hover:text-[#0F2740]'
                }`}
              >
                {lvl === 'all' ? 'All Severities' : lvl.charAt(0).toUpperCase() + lvl.slice(1)}
              </button>
            ))}
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 xl:flex xl:items-center">
            <select
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value as ReviewStatus | 'all')}
              aria-label="Filter by verification status"
              className="w-full xl:w-auto px-3 py-2 text-xs font-medium bg-white border border-slate-200 rounded-lg text-[#0F2740] focus:outline-none focus:border-[#0F9488]"
            >
              <option value="all">All Review Statuses</option>
              <option value="unverified">Unverified</option>
              <option value="in_review">In Review</option>
              <option value="verified">Verified</option>
              <option value="dismissed">Dismissed</option>
            </select>

            <select
              value={duplicateFilter}
              onChange={(e) => setDuplicateFilter(e.target.value as DuplicateStatus | 'all')}
              aria-label="Filter by duplicate status"
              className="w-full xl:w-auto px-3 py-2 text-xs font-medium bg-white border border-slate-200 rounded-lg text-[#0F2740] focus:outline-none focus:border-[#0F9488]"
            >
              <option value="all">All Duplicate States</option>
              <option value="possible_duplicate">Possible Duplicate</option>
              <option value="confirmed_duplicate">Confirmed Duplicate</option>
              <option value="not_duplicate">Not Duplicate</option>
              <option value="none">No Duplicate Flag</option>
            </select>

            <select
              value={categoryFilter}
              onChange={(e) => setCategoryFilter(e.target.value as HazardCategory | 'all')}
              aria-label="Filter by hazard category"
              className="w-full xl:w-auto px-3 py-2 text-xs font-medium bg-white border border-slate-200 rounded-lg text-[#0F2740] focus:outline-none focus:border-[#0F9488]"
            >
              <option value="all">All Categories</option>
              {CATEGORIES.map((cat) => (
                <option key={cat} value={cat}>
                  {cat}
                </option>
              ))}
            </select>
          </div>
        </div>

        {/* Row 3: Active Result Counter & Reset */}
        <div className="flex flex-wrap items-center justify-between gap-2 pt-1 text-xs text-slate-500 tabular-nums">
          <span className="inline-flex items-center gap-1.5">
            <SlidersHorizontal className="w-3.5 h-3.5 text-slate-400" aria-hidden="true" />
            <span>
              Showing <strong className="font-semibold text-[#0F2740]">{filtered.length}</strong> of{' '}
              {incidents.length} incident{incidents.length === 1 ? '' : 's'}
              {hasActiveFilters ? ` · ${activeFilterCount} active filter${activeFilterCount === 1 ? '' : 's'}` : ''}
            </span>
          </span>

          {hasActiveFilters && (
            <button
              type="button"
              onClick={clearFilters}
              className="inline-flex items-center gap-1 text-xs font-semibold text-[#0F9488] hover:text-[#0D7F75] cursor-pointer"
            >
              <X className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Clear all filters</span>
            </button>
          )}
        </div>
      </section>

      {/* Queue Results: Desktop Dense Table + Mobile Responsive Stacked Cards */}
      <section
        aria-label="Incident queue results"
        className="bg-white border border-slate-200/90 rounded-xl overflow-hidden"
      >
        {filtered.length > 0 ? (
          <>
            {/* Desktop & Tablet Table */}
            <div className="hidden md:block overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-slate-200/90 bg-[#F8FAFC] text-xs font-semibold text-slate-500">
                    <th className="py-3 px-5">Incident &amp; Location</th>
                    <th className="py-3 px-3">Origin</th>
                    <th className="py-3 px-3">Severity</th>
                    <th className="py-3 px-3">Verification</th>
                    <th className="py-3 px-3">AI Analysis</th>
                    <th className="py-3 px-4 text-right">Reported</th>
                    <th className="py-3 px-5 text-right">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 text-sm">
                  {filtered.map((inc) => (
                    <tr
                      key={inc.id}
                      onClick={() => onSelectIncident(inc.id)}
                      className="group hover:bg-[#F8FAFC] transition-colors cursor-pointer"
                    >
                      <td className="py-3.5 px-5 max-w-md">
                        <div className="flex items-center gap-2 min-w-0">
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              onSelectIncident(inc.id);
                            }}
                            className="text-left font-semibold text-[#0F2740] group-hover:text-[#0F9488] transition-colors truncate cursor-pointer"
                          >
                            {inc.title}
                          </button>
                          {inc.evidenceImageUrl && (
                            <Camera
                              className="w-3.5 h-3.5 text-slate-400 shrink-0"
                              aria-label="Includes photograph evidence"
                            />
                          )}
                        </div>
                        <div className="mt-0.5 text-xs text-slate-500 flex flex-wrap items-center gap-x-1.5 gap-y-0.5">
                          <span className="font-mono font-medium text-slate-600">{inc.id}</span>
                          <span aria-hidden="true">·</span>
                          <span>{inc.category}</span>
                          <span aria-hidden="true">·</span>
                          <span className="truncate">{inc.locationName}</span>
                        </div>
                      </td>

                      <td className="py-3.5 px-3 align-middle whitespace-nowrap">
                        <RecordOriginIndicator isDemo={inc.isDemo} />
                      </td>

                      <td className="py-3.5 px-3 align-middle whitespace-nowrap">
                        <SeverityIndicator severity={inc.severity} />
                      </td>

                      <td className="py-3.5 px-3 align-middle">
                        <div className="flex flex-col items-start gap-1">
                          <ReviewStatusIndicator status={inc.reviewStatus} />
                          {inc.duplicateAssessment &&
                            inc.duplicateAssessment.status !== 'none' && (
                              <DuplicateStatusIndicator
                                status={inc.duplicateAssessment.status}
                              />
                            )}
                        </div>
                      </td>

                      <td className="py-3.5 px-3 text-xs whitespace-nowrap align-middle">
                        {inc.aiAnalysis ? (
                          <span className="font-medium text-[#0F766E]">
                            Analyzed · {inc.aiAnalysis.confidenceLevel}
                          </span>
                        ) : (
                          <span className="text-slate-400">Not analyzed</span>
                        )}
                      </td>

                      <td className="py-3.5 px-4 text-right text-xs text-slate-600 tabular-nums whitespace-nowrap align-middle">
                        <div>{formatRelativeTime(inc.reportedAt)}</div>
                        <div className="text-[11px] text-slate-400 truncate max-w-[130px] ml-auto">
                          {inc.reportedBy}
                        </div>
                      </td>

                      <td className="py-3.5 px-5 text-right align-middle whitespace-nowrap">
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            onSelectIncident(inc.id);
                          }}
                          className="inline-flex items-center gap-1 text-xs font-semibold text-[#0F9488] hover:text-[#0D7F75] cursor-pointer"
                        >
                          <span>Details</span>
                          <ArrowUpRight className="w-3.5 h-3.5" aria-hidden="true" />
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            {/* Mobile Stacked Incident Cards (375px safe, zero horizontal overflow) */}
            <ul className="md:hidden divide-y divide-slate-200/80">
              {filtered.map((inc) => (
                <li key={inc.id} className="p-4 space-y-3">
                  {/* Top Meta Line: ID · Origin · Relative Time */}
                  <div className="flex items-center justify-between gap-2 text-xs text-slate-500">
                    <div className="flex items-center gap-2 min-w-0">
                      <span className="font-mono font-semibold text-[#0F2740] shrink-0">
                        {inc.id}
                      </span>
                      <span className="text-slate-300" aria-hidden="true">
                        ·
                      </span>
                      <RecordOriginIndicator isDemo={inc.isDemo} />
                    </div>
                    <span className="tabular-nums shrink-0">
                      {formatRelativeTime(inc.reportedAt)}
                    </span>
                  </div>

                  {/* Title & Location */}
                  <div className="space-y-1">
                    <div className="flex items-start gap-1.5">
                      <h3 className="text-sm font-semibold text-[#0F2740] leading-snug">
                        {inc.title}
                      </h3>
                      {inc.evidenceImageUrl && (
                        <Camera
                          className="w-3.5 h-3.5 text-slate-400 shrink-0 mt-0.5"
                          aria-label="Includes photograph evidence"
                        />
                      )}
                    </div>
                    <p className="text-xs text-slate-500 leading-relaxed">
                      {inc.locationName} · {inc.category}
                    </p>
                  </div>

                  {/* Status Row: Severity + Review Status + Duplicate Flag */}
                  <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5">
                    <SeverityIndicator severity={inc.severity} />
                    <ReviewStatusIndicator status={inc.reviewStatus} />
                    {inc.duplicateAssessment &&
                      inc.duplicateAssessment.status !== 'none' && (
                        <DuplicateStatusIndicator
                          status={inc.duplicateAssessment.status}
                        />
                      )}
                  </div>

                  {/* Footer Row: AI Status + Obvious View Details CTA */}
                  <div className="pt-2 border-t border-slate-100 flex items-center justify-between gap-3">
                    <span className="text-xs text-slate-500 truncate">
                      {inc.aiAnalysis
                        ? `AI analyzed (${inc.aiAnalysis.confidenceLevel})`
                        : 'Not AI analyzed'}
                    </span>
                    <button
                      type="button"
                      onClick={() => onSelectIncident(inc.id)}
                      className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-[#0F9488] hover:bg-[#0D7F75] text-white text-xs font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                    >
                      <span>View Details</span>
                      <ArrowUpRight className="w-3.5 h-3.5" aria-hidden="true" />
                    </button>
                  </div>
                </li>
              ))}
            </ul>
          </>
        ) : (
          <div className="py-14 px-6 text-center space-y-2">
            <p className="text-sm font-semibold text-[#0F2740]">
              {incidents.length === 0
                ? 'No incidents in the workspace yet'
                : 'No incidents match your current filters'}
            </p>
            <p className="text-xs text-slate-500 max-w-md mx-auto leading-relaxed">
              {incidents.length === 0
                ? 'Submit a new flood report to begin intake, Gemini analysis, and human verification.'
                : 'Try clearing your search query or switching severity, origin, or verification status filters.'}
            </p>
            {hasActiveFilters && (
              <div className="pt-2">
                <button
                  type="button"
                  onClick={clearFilters}
                  className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold rounded-lg bg-[#0F9488] hover:bg-[#0D7F75] text-white transition-colors cursor-pointer"
                >
                  <X className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>Reset All Filters</span>
                </button>
              </div>
            )}
          </div>
        )}
      </section>
    </div>
  );
}
