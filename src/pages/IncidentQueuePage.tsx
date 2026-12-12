import { useEffect, useMemo, useState } from 'react';
import { ArrowUpDown, Camera, Search, X } from 'lucide-react';
import {
  DuplicateStatusIndicator,
  formatRelativeTime,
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

const SEVERITY_RANK: Record<SeverityLevel, number> = {
  critical: 4,
  high: 3,
  medium: 2,
  low: 1,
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
  const [duplicateFilter, setDuplicateFilter] = useState<DuplicateStatus | 'all'>('all');
  const [categoryFilter, setCategoryFilter] = useState<HazardCategory | 'all'>('all');
  const [sortBy, setSortBy] = useState<'newest' | 'severity'>('newest');

  useEffect(() => {
    setSeverityFilter(initialSeverity);
    setStatusFilter(initialStatus);
  }, [initialSeverity, initialStatus]);

  const filtered = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return incidents
      .filter((inc) => {
        if (severityFilter !== 'all' && inc.severity !== severityFilter) return false;
        if (statusFilter !== 'all' && inc.reviewStatus !== statusFilter) return false;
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
        return new Date(b.reportedAt).getTime() - new Date(a.reportedAt).getTime();
      });
  }, [incidents, searchQuery, severityFilter, statusFilter, duplicateFilter, categoryFilter, sortBy]);

  const hasActiveFilters =
    searchQuery.trim() !== '' ||
    severityFilter !== 'all' ||
    statusFilter !== 'all' ||
    duplicateFilter !== 'all' ||
    categoryFilter !== 'all';

  const clearFilters = () => {
    setSearchQuery('');
    setSeverityFilter('all');
    setStatusFilter('all');
    setDuplicateFilter('all');
    setCategoryFilter('all');
  };

  return (
    <div className="space-y-4">
      {/* Search & Filter Toolbar */}
      <div className="bg-white border border-slate-200 rounded-lg p-4 space-y-3">
        <div className="flex flex-col md:flex-row gap-3">
          <div className="relative flex-1">
            <Search
              className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2"
              aria-hidden="true"
            />
            <input
              type="search"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search by incident ID, location, sector, title, or reporter..."
              aria-label="Search incidents"
              className="w-full pl-9 pr-3 py-2 text-sm bg-slate-50 border border-slate-200 rounded-md focus:outline-none focus:bg-white focus:border-[#0F9488]"
            />
          </div>

          <div className="flex flex-wrap sm:flex-nowrap gap-2">
            <select
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value as ReviewStatus | 'all')}
              aria-label="Filter by verification status"
              className="px-3 py-2 text-sm bg-white border border-slate-200 rounded-md text-[#0F2740] focus:outline-none focus:border-[#0F9488]"
            >
              <option value="all">All Statuses</option>
              <option value="unverified">Unverified</option>
              <option value="in_review">In Review</option>
              <option value="verified">Verified</option>
              <option value="dismissed">Dismissed</option>
            </select>

            <select
              value={duplicateFilter}
              onChange={(e) => setDuplicateFilter(e.target.value as DuplicateStatus | 'all')}
              aria-label="Filter by duplicate status"
              className="px-3 py-2 text-sm bg-white border border-slate-200 rounded-md text-[#0F2740] focus:outline-none focus:border-[#0F9488]"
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
              className="px-3 py-2 text-sm bg-white border border-slate-200 rounded-md text-[#0F2740] focus:outline-none focus:border-[#0F9488]"
            >
              <option value="all">All Categories</option>
              {CATEGORIES.map((cat) => (
                <option key={cat} value={cat}>
                  {cat}
                </option>
              ))}
            </select>

            <button
              type="button"
              onClick={() => setSortBy((s) => (s === 'newest' ? 'severity' : 'newest'))}
              className="inline-flex items-center gap-1.5 px-3 py-2 text-sm bg-white border border-slate-200 rounded-md text-[#0F2740] hover:bg-slate-50 whitespace-nowrap cursor-pointer"
            >
              <ArrowUpDown className="w-4 h-4 text-slate-500" aria-hidden="true" />
              <span>{sortBy === 'newest' ? 'Sort: Newest' : 'Sort: Severity'}</span>
            </button>
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
          <div className="flex flex-wrap items-center gap-1 p-1 bg-slate-100 rounded-md">
            {(['all', 'critical', 'high', 'medium', 'low'] as const).map((lvl) => (
              <button
                key={lvl}
                type="button"
                onClick={() => setSeverityFilter(lvl)}
                className={`px-3 py-1 text-xs font-medium rounded transition-colors whitespace-nowrap cursor-pointer ${
                  severityFilter === lvl
                    ? 'bg-white text-[#0F2740] shadow-xs'
                    : 'text-slate-600 hover:text-[#0F2740]'
                }`}
              >
                {lvl === 'all' ? 'All Severities' : lvl.charAt(0).toUpperCase() + lvl.slice(1)}
              </button>
            ))}
          </div>

          <div className="flex items-center gap-3 text-xs text-slate-500 tabular-nums">
            <span>
              {filtered.length} of {incidents.length} incident{incidents.length === 1 ? '' : 's'}
            </span>
            {hasActiveFilters && (
              <button
                type="button"
                onClick={clearFilters}
                className="inline-flex items-center gap-1 text-xs font-medium text-[#0F9488] hover:text-[#0D7F75] cursor-pointer"
              >
                <X className="w-3.5 h-3.5" aria-hidden="true" />
                <span>Clear filters</span>
              </button>
            )}
          </div>
        </div>
      </div>

      {/* Queue Table */}
      <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
        {filtered.length > 0 ? (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50/90 text-xs font-medium text-slate-500">
                  <th className="py-3 px-5">Incident &amp; Location</th>
                  <th className="py-3 px-3">Category</th>
                  <th className="py-3 px-3">Severity</th>
                  <th className="py-3 px-3">Verification</th>
                  <th className="py-3 px-3">AI Analysis</th>
                  <th className="py-3 px-5 text-right">Reported</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 text-sm">
                {filtered.map((inc) => (
                  <tr
                    key={inc.id}
                    onClick={() => onSelectIncident(inc.id)}
                    className="hover:bg-slate-50 transition-colors cursor-pointer"
                  >
                    <td className="py-3.5 px-5 max-w-md">
                      <div className="flex items-center gap-2">
                        <span className="font-medium text-[#0F2740] truncate">
                          {inc.title}
                        </span>
                        {inc.evidenceImageUrl && (
                          <Camera
                            className="w-3.5 h-3.5 text-slate-400 shrink-0"
                            aria-label="Includes image evidence"
                          />
                        )}
                      </div>
                      <div className="mt-0.5 text-xs text-slate-500 flex flex-wrap items-center gap-1.5">
                        <span className="font-mono text-slate-600">{inc.id}</span>
                        {inc.isDemo && (
                          <>
                            <span aria-hidden="true">·</span>
                            <span className="font-semibold text-slate-700">DEMO</span>
                          </>
                        )}
                        <span aria-hidden="true">·</span>
                        <span>{inc.locationName}</span>
                        <span aria-hidden="true">·</span>
                        <span>{inc.sector}</span>
                      </div>
                    </td>
                    <td className="py-3.5 px-3 text-xs text-slate-700 whitespace-nowrap align-middle">
                      {inc.category}
                    </td>
                    <td className="py-3.5 px-3 align-middle">
                      <SeverityIndicator severity={inc.severity} />
                    </td>
                    <td className="py-3.5 px-3 align-middle">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <ReviewStatusIndicator status={inc.reviewStatus} />
                        {inc.duplicateAssessment &&
                          inc.duplicateAssessment.status !== 'none' && (
                            <DuplicateStatusIndicator status={inc.duplicateAssessment.status} />
                          )}
                      </div>
                    </td>
                    <td className="py-3.5 px-3 text-xs whitespace-nowrap align-middle">
                      {inc.aiAnalysis ? (
                        <span className="font-medium text-[#0F9488]">
                          Analyzed ({inc.aiAnalysis.confidenceLevel})
                        </span>
                      ) : (
                        <span className="text-slate-400">Not analyzed</span>
                      )}
                    </td>
                    <td className="py-3.5 px-5 text-right text-xs text-slate-500 tabular-nums whitespace-nowrap align-middle">
                      <div>{formatRelativeTime(inc.reportedAt)}</div>
                      <div className="text-[11px] text-slate-400 truncate max-w-[140px] ml-auto">
                        {inc.reportedBy}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <div className="py-14 px-6 text-center">
            <p className="text-sm font-medium text-[#0F2740]">No matching incidents found</p>
            <p className="text-xs text-slate-500 mt-1">
              Try broadening your search query or resetting active severity and status filters.
            </p>
            {hasActiveFilters && (
              <button
                type="button"
                onClick={clearFilters}
                className="mt-4 px-4 py-2 text-xs font-medium rounded-md bg-[#0F9488] text-white hover:bg-[#0D7F75] cursor-pointer"
              >
                Reset All Filters
              </button>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
