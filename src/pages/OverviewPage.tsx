import { useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  ArrowUpRight,
  Bot,
  CheckCircle2,
  Clock,
  Compass,
  Crosshair,
  GitCompareArrows,
  HelpCircle,
  Layers,
  LogIn,
  MapPin,
  PlusCircle,
  Radio,
  UserPlus,
  X,
} from 'lucide-react';
import type { AuthModalMode } from '../components/AuthModal.tsx';
import {
  formatRelativeTime,
  getReviewStatusColor,
  getSeverityColor,
  RecordOriginIndicator,
  ReviewStatusIndicator,
  SeverityIndicator,
} from '../components/SeverityIndicator.tsx';
import type { NavRoute } from '../components/Layout.tsx';
import type {
  HealthStatus,
  Incident,
  ReviewStatus,
  SeverityLevel,
  UserRole,
} from '../types/incident.ts';

interface OverviewPageProps {
  incidents: Incident[];
  health: HealthStatus | null;
  onSelectIncident: (id: string) => void;
  onNavigate: (route: NavRoute) => void;
  onFilterQueue: (severity?: SeverityLevel | 'all', status?: string) => void;
  isAuthenticated?: boolean;
  userRole?: UserRole | null;
  onOpenAuthModal?: (mode?: AuthModalMode) => void;
  onOpenCopilot?: () => void;
}

const WELCOME_DISMISSED_KEY = 'floodlens_welcome_dismissed';

function readWelcomeDismissed(): boolean {
  try {
    return typeof window !== 'undefined' && window.localStorage.getItem(WELCOME_DISMISSED_KEY) === '1';
  } catch {
    return false;
  }
}

// Preserved exact DEMO basin coordinate bounds (matching LiveIncidentsPage)
const BASIN_BOUNDS = {
  minLat: 45.498,
  maxLat: 45.54,
  minLon: -122.692,
  maxLon: -122.642,
};

function isFiniteCoordinate(lat: number, lon: number): boolean {
  return (
    Number.isFinite(lat) &&
    Number.isFinite(lon) &&
    lat >= -90 &&
    lat <= 90 &&
    lon >= -180 &&
    lon <= 180
  );
}

function isWithinBasinBounds(lat: number, lon: number): boolean {
  return (
    isFiniteCoordinate(lat, lon) &&
    lat >= BASIN_BOUNDS.minLat &&
    lat <= BASIN_BOUNDS.maxLat &&
    lon >= BASIN_BOUNDS.minLon &&
    lon <= BASIN_BOUNDS.maxLon
  );
}

function projectToBasinPercent(lat: number, lon: number) {
  const x =
    ((lon - BASIN_BOUNDS.minLon) / (BASIN_BOUNDS.maxLon - BASIN_BOUNDS.minLon)) * 100;
  const y =
    (1 - (lat - BASIN_BOUNDS.minLat) / (BASIN_BOUNDS.maxLat - BASIN_BOUNDS.minLat)) * 100;
  return {
    x: Math.max(6, Math.min(94, x)),
    y: Math.max(9, Math.min(90, y)),
  };
}

const SEVERITY_ORDER: Array<{ key: SeverityLevel; label: string }> = [
  { key: 'critical', label: 'Critical' },
  { key: 'high', label: 'High' },
  { key: 'medium', label: 'Medium' },
  { key: 'low', label: 'Low' },
];

const STATUS_ORDER: Array<{ key: ReviewStatus; label: string }> = [
  { key: 'verified', label: 'Verified' },
  { key: 'in_review', label: 'In Review' },
  { key: 'unverified', label: 'Unverified' },
  { key: 'dismissed', label: 'Dismissed' },
];

export function OverviewPage({
  incidents,
  health,
  onSelectIncident,
  onNavigate,
  onFilterQueue,
  isAuthenticated = false,
  userRole = null,
  onOpenAuthModal,
  onOpenCopilot,
}: OverviewPageProps) {
  const [mapFilter, setMapFilter] = useState<'all' | 'priority' | 'field'>('all');
  const [focusedMarkerId, setFocusedMarkerId] = useState<string | null>(null);
  const [welcomeDismissed, setWelcomeDismissed] = useState<boolean>(readWelcomeDismissed);

  const toggleWelcomeGuide = (dismiss: boolean) => {
    setWelcomeDismissed(dismiss);
    try {
      if (dismiss) {
        window.localStorage.setItem(WELCOME_DISMISSED_KEY, '1');
      } else {
        window.localStorage.removeItem(WELCOME_DISMISSED_KEY);
      }
    } catch {
      // Ignore storage errors in restricted browsing contexts
    }
  };

  const metrics = useMemo(() => {
    const total = incidents.length;
    const demoIncidents = incidents.filter((i) => i.isDemo);
    const fieldIncidents = incidents.filter((i) => !i.isDemo);
    const active = incidents.filter((i) => i.reviewStatus !== 'dismissed');
    const activeDemoCount = active.filter((i) => i.isDemo).length;
    const activeFieldCount = active.length - activeDemoCount;

    const criticalActive = active.filter((i) => i.severity === 'critical').length;
    const highActive = active.filter((i) => i.severity === 'high').length;
    const unverifiedCount = incidents.filter((i) => i.reviewStatus === 'unverified').length;
    const inReviewCount = incidents.filter((i) => i.reviewStatus === 'in_review').length;
    const pendingReviewCount = unverifiedCount + inReviewCount;
    const verifiedCount = incidents.filter((i) => i.reviewStatus === 'verified').length;
    const aiAnalyzedCount = incidents.filter((i) => i.aiAnalysis !== null).length;
    const possibleDuplicateCount = incidents.filter(
      (i) => i.duplicateAssessment?.status === 'possible_duplicate'
    ).length;

    const severityCounts: Record<SeverityLevel, number> = {
      critical: incidents.filter((i) => i.severity === 'critical').length,
      high: incidents.filter((i) => i.severity === 'high').length,
      medium: incidents.filter((i) => i.severity === 'medium').length,
      low: incidents.filter((i) => i.severity === 'low').length,
    };

    const statusCounts: Record<ReviewStatus, number> = {
      verified: verifiedCount,
      in_review: inReviewCount,
      unverified: unverifiedCount,
      dismissed: incidents.filter((i) => i.reviewStatus === 'dismissed').length,
    };

    return {
      total,
      demoCount: demoIncidents.length,
      fieldCount: fieldIncidents.length,
      active,
      activeDemoCount,
      activeFieldCount,
      criticalActive,
      highActive,
      unverifiedCount,
      inReviewCount,
      pendingReviewCount,
      verifiedCount,
      aiAnalyzedCount,
      possibleDuplicateCount,
      severityCounts,
      statusCounts,
    };
  }, [incidents]);

  const mapCandidates = useMemo(() => {
    return metrics.active.filter((inc) => {
      if (mapFilter === 'priority') {
        return inc.severity === 'critical' || inc.severity === 'high';
      }
      if (mapFilter === 'field') {
        return !inc.isDemo;
      }
      return true;
    });
  }, [metrics.active, mapFilter]);

  const { inBasinIncidents, outOfBasinIncidents } = useMemo(() => {
    const inBasin: Incident[] = [];
    const outOfBasin: Incident[] = [];
    for (const inc of mapCandidates) {
      if (isWithinBasinBounds(inc.latitude, inc.longitude)) {
        inBasin.push(inc);
      } else {
        outOfBasin.push(inc);
      }
    }
    return { inBasinIncidents: inBasin, outOfBasinIncidents: outOfBasin };
  }, [mapCandidates]);

  const highlightedIncident = useMemo(() => {
    if (focusedMarkerId) {
      const exact = inBasinIncidents.find((i) => i.id === focusedMarkerId);
      if (exact) return exact;
    }
    return inBasinIncidents[0] ?? null;
  }, [focusedMarkerId, inBasinIncidents]);

  const recentIncidents = useMemo(
    () =>
      [...incidents]
        .sort((a, b) => new Date(b.reportedAt).getTime() - new Date(a.reportedAt).getTime())
        .slice(0, 6),
    [incidents]
  );

  const recentActivity = useMemo(
    () =>
      incidents
        .flatMap((inc) =>
          inc.auditLog.map((entry) => ({
            ...entry,
            incidentId: inc.id,
            incidentTitle: inc.title,
            isDemo: inc.isDemo,
          }))
        )
        .sort((a, b) => new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime())
        .slice(0, 7),
    [incidents]
  );

  const safeTotal = metrics.total || 1;
  const verifiedPct = Math.round((metrics.verifiedCount / safeTotal) * 100);
  const fieldPct = Math.round((metrics.fieldCount / safeTotal) * 100);

  return (
    <div className="space-y-6">
      {/* First-Time Visitor Orientation & Quick-Start Guide (Dismissible, Non-Blocking) */}
      {!welcomeDismissed && (
        <section
          aria-label="Welcome to FloodLens quick start guide"
          className="bg-white border border-slate-200/90 rounded-xl p-4 sm:p-5 space-y-4"
        >
          <div className="flex items-start justify-between gap-3">
            <div className="space-y-1 min-w-0">
              <div className="flex items-center gap-2 text-xs font-semibold text-[#0F766E]">
                <Compass className="w-4 h-4 shrink-0" aria-hidden="true" />
                <span>Start Here · FloodLens Emergency Intelligence</span>
              </div>
              <h2 className="text-base sm:text-lg font-bold text-[#0F2740] leading-snug">
                Track flood reports, submit field sightings, and review AI-assisted triage
              </h2>
              <p className="text-xs sm:text-sm text-slate-600 leading-relaxed max-w-3xl">
                {isAuthenticated ? (
                  userRole === 'reviewer' || userRole === 'admin' ? (
                    <>
                      Signed in with <strong className="font-semibold text-[#0F2740]">Reviewer</strong>{' '}
                      access. You can submit field reports, ask the AI Copilot, run Gemini incident
                      analysis, and record authoritative verification decisions.
                    </>
                  ) : (
                    <>
                      Signed in as a <strong className="font-semibold text-[#0F2740]">Citizen</strong>.
                      You can explore all incidents, submit new field flood reports with photos, and
                      query the AI Copilot. Human verification edits remain reserved for duty reviewers.
                    </>
                  )
                ) : (
                  <>
                    You are browsing in <strong className="font-semibold text-[#0F2740]">Guest mode</strong>{' '}
                    — explore the live map, incident queue, details, and analytics freely. Create a free
                    account to submit field reports or chat with the AI Copilot.
                  </>
                )}
              </p>
            </div>

            <button
              type="button"
              onClick={() => toggleWelcomeGuide(true)}
              className="p-2 rounded-lg text-slate-400 hover:text-[#0F2740] hover:bg-slate-100 transition-colors cursor-pointer shrink-0"
              aria-label="Hide quick start guide"
              title="Hide quick start guide"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
            <button
              type="button"
              onClick={() => onNavigate('live-map')}
              className="group text-left rounded-lg border border-slate-200/90 hover:border-[#0F9488]/60 bg-[#F8FAFC] hover:bg-white p-3.5 transition-colors cursor-pointer flex items-start justify-between gap-3"
            >
              <div className="space-y-1 min-w-0">
                <div className="flex items-center gap-1.5 text-xs font-semibold text-[#0F2740] group-hover:text-[#0F9488] transition-colors">
                  <MapPin className="w-3.5 h-3.5 text-[#0F9488] shrink-0" aria-hidden="true" />
                  <span>01. Explore Live Map</span>
                </div>
                <p className="text-xs text-slate-600 leading-relaxed">
                  Inspect plotted basin markers, filter critical hazards, and review photo evidence.
                </p>
              </div>
              <ArrowRight className="w-4 h-4 text-slate-400 group-hover:text-[#0F9488] shrink-0 mt-0.5 transition-colors" aria-hidden="true" />
            </button>

            <button
              type="button"
              onClick={() => onNavigate('submit')}
              className="group text-left rounded-lg border border-slate-200/90 hover:border-[#0F9488]/60 bg-[#F8FAFC] hover:bg-white p-3.5 transition-colors cursor-pointer flex items-start justify-between gap-3"
            >
              <div className="space-y-1 min-w-0">
                <div className="flex items-center gap-1.5 text-xs font-semibold text-[#0F2740] group-hover:text-[#0F9488] transition-colors">
                  <PlusCircle className="w-3.5 h-3.5 text-[#0F9488] shrink-0" aria-hidden="true" />
                  <span>02. Submit Field Report</span>
                </div>
                <p className="text-xs text-slate-600 leading-relaxed">
                  Log water depth, location coordinates, and an optional photo for human triage.
                </p>
              </div>
              <ArrowRight className="w-4 h-4 text-slate-400 group-hover:text-[#0F9488] shrink-0 mt-0.5 transition-colors" aria-hidden="true" />
            </button>

            <button
              type="button"
              onClick={() => onOpenCopilot?.()}
              className="group text-left rounded-lg border border-slate-200/90 hover:border-[#0F9488]/60 bg-[#F8FAFC] hover:bg-white p-3.5 transition-colors cursor-pointer flex items-start justify-between gap-3"
            >
              <div className="space-y-1 min-w-0">
                <div className="flex items-center gap-1.5 text-xs font-semibold text-[#0F2740] group-hover:text-[#0F9488] transition-colors">
                  <Bot className="w-3.5 h-3.5 text-[#0F9488] shrink-0" aria-hidden="true" />
                  <span>03. Ask AI Copilot</span>
                </div>
                <p className="text-xs text-slate-600 leading-relaxed">
                  Get grounded answers citing active incident IDs, duplicates, and verification gaps.
                </p>
              </div>
              <ArrowRight className="w-4 h-4 text-slate-400 group-hover:text-[#0F9488] shrink-0 mt-0.5 transition-colors" aria-hidden="true" />
            </button>
          </div>

          {!isAuthenticated && onOpenAuthModal && (
            <div className="pt-3 border-t border-slate-100 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <p className="text-xs text-slate-500">
                Open registration — create an account in seconds with email or Google to unlock reporting &amp; Copilot.
              </p>
              <div className="flex flex-wrap items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={() => onOpenAuthModal('signup')}
                  className="inline-flex items-center justify-center gap-1.5 px-3.5 py-2 rounded-lg bg-[#0F9488] hover:bg-[#0D7F75] text-white text-xs font-semibold transition-colors whitespace-nowrap cursor-pointer"
                >
                  <UserPlus className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>Create Free Account</span>
                </button>
                <button
                  type="button"
                  onClick={() => onOpenAuthModal('signin')}
                  className="inline-flex items-center justify-center gap-1.5 px-3.5 py-2 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-[#0F2740] text-xs font-semibold transition-colors whitespace-nowrap cursor-pointer"
                >
                  <LogIn className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>Sign In</span>
                </button>
              </div>
            </div>
          )}
        </section>
      )}

      {/* Dataset Origin & Operational Context Strip */}
      <div className="bg-white border border-slate-200/90 rounded-xl px-4 sm:px-5 py-3.5 flex flex-col md:flex-row md:items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs sm:text-sm text-slate-600">
          <span className="font-semibold text-[#0F2740]">Dataset Composition</span>
          <span className="text-slate-300" aria-hidden="true">
            ·
          </span>
          <span className="tabular-nums">
            <strong className="font-semibold text-[#0F2740]">{metrics.demoCount}</strong> Synthetic{' '}
            <span className="font-mono text-xs font-semibold text-slate-600">DEMO</span>
          </span>
          <span className="text-slate-300" aria-hidden="true">
            ·
          </span>
          <span className="inline-flex items-center gap-1 tabular-nums">
            <Radio className="w-3.5 h-3.5 text-[#0F9488]" aria-hidden="true" />
            <strong className="font-semibold text-[#0F766E]">{metrics.fieldCount}</strong> Submitted
            Field Report{metrics.fieldCount === 1 ? '' : 's'}
          </span>
          {health?.integrations.firestore.ready && (
            <>
              <span className="text-slate-300 hidden sm:inline" aria-hidden="true">
                ·
              </span>
              <span className="text-xs text-slate-500 hidden sm:inline">
                Cloud Firestore synced
              </span>
            </>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-4 shrink-0 self-start md:self-auto">
          {welcomeDismissed && (
            <button
              type="button"
              onClick={() => toggleWelcomeGuide(false)}
              className="inline-flex items-center gap-1 text-xs font-medium text-slate-500 hover:text-[#0F2740] transition-colors whitespace-nowrap cursor-pointer"
            >
              <HelpCircle className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Quick guide</span>
            </button>
          )}
          <button
            type="button"
            onClick={() => onNavigate('live-map')}
            className="inline-flex items-center gap-1.5 text-xs sm:text-sm font-semibold text-[#0F9488] hover:text-[#0D7F75] transition-colors whitespace-nowrap cursor-pointer"
          >
            <span>Open Full Live Map</span>
            <ArrowRight className="w-4 h-4" aria-hidden="true" />
          </button>
        </div>
      </div>

      {/* 4-Column Executive KPI Strip */}
      <section
        aria-label="Emergency incident summary metrics"
        className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4"
      >
        <button
          type="button"
          onClick={() => onFilterQueue('all', 'all')}
          className="group text-left bg-white border border-slate-200/90 hover:border-[#0F2740]/35 rounded-xl p-5 transition-colors duration-150 cursor-pointer"
        >
          <div className="flex items-center justify-between text-xs font-medium text-slate-500">
            <span>Active Incidents</span>
            <Layers className="w-4 h-4 text-slate-400 group-hover:text-[#0F2740] transition-colors" aria-hidden="true" />
          </div>
          <div className="mt-2.5 flex items-baseline justify-between gap-2">
            <span className="text-3xl font-bold text-[#0F2740] tabular-nums tracking-tight">
              {metrics.active.length}
            </span>
            <span className="text-xs text-slate-500 tabular-nums">
              {metrics.total} total
            </span>
          </div>
          <p className="mt-2 pt-2 border-t border-slate-100 text-xs text-slate-600 tabular-nums">
            {metrics.activeDemoCount} DEMO · {metrics.activeFieldCount} Field Report
            {metrics.activeFieldCount === 1 ? '' : 's'}
          </p>
        </button>

        <button
          type="button"
          onClick={() => onFilterQueue('critical', 'all')}
          className="group text-left bg-white border border-slate-200/90 hover:border-red-300 rounded-xl p-5 transition-colors duration-150 cursor-pointer"
        >
          <div className="flex items-center justify-between text-xs font-medium text-slate-500">
            <span>Critical &amp; High Priority</span>
            <AlertTriangle className="w-4 h-4 text-[#DC2626]" aria-hidden="true" />
          </div>
          <div className="mt-2.5 flex items-baseline justify-between gap-2">
            <span className="text-3xl font-bold text-[#B91C1C] tabular-nums tracking-tight">
              {metrics.criticalActive + metrics.highActive}
            </span>
            <span className="text-xs font-medium text-slate-500 tabular-nums">
              active
            </span>
          </div>
          <p className="mt-2 pt-2 border-t border-slate-100 text-xs text-slate-600 tabular-nums">
            <span className="font-semibold text-[#B91C1C]">{metrics.criticalActive} Critical</span>
            <span className="mx-1.5 text-slate-300" aria-hidden="true">·</span>
            <span className="font-semibold text-[#C2410C]">{metrics.highActive} High</span>
          </p>
        </button>

        <button
          type="button"
          onClick={() => onNavigate('review')}
          className="group text-left bg-white border border-slate-200/90 hover:border-[#0F9488]/60 rounded-xl p-5 transition-colors duration-150 cursor-pointer"
        >
          <div className="flex items-center justify-between text-xs font-medium text-slate-500">
            <span>Pending Human Review</span>
            <Clock className="w-4 h-4 text-[#0F9488]" aria-hidden="true" />
          </div>
          <div className="mt-2.5 flex items-baseline justify-between gap-2">
            <span className="text-3xl font-bold text-[#0F2740] tabular-nums tracking-tight">
              {metrics.pendingReviewCount}
            </span>
            {metrics.possibleDuplicateCount > 0 && (
              <span className="text-xs font-semibold text-[#B45309] tabular-nums">
                {metrics.possibleDuplicateCount} dup flag
                {metrics.possibleDuplicateCount === 1 ? '' : 's'}
              </span>
            )}
          </div>
          <p className="mt-2 pt-2 border-t border-slate-100 text-xs text-slate-600 tabular-nums">
            {metrics.unverifiedCount} Unverified · {metrics.inReviewCount} In Review
          </p>
        </button>

        <button
          type="button"
          onClick={() => onFilterQueue('all', 'verified')}
          className="group text-left bg-white border border-slate-200/90 hover:border-emerald-300 rounded-xl p-5 transition-colors duration-150 cursor-pointer"
        >
          <div className="flex items-center justify-between text-xs font-medium text-slate-500">
            <span>Verified Operational</span>
            <CheckCircle2 className="w-4 h-4 text-[#15803D]" aria-hidden="true" />
          </div>
          <div className="mt-2.5 flex items-baseline justify-between gap-2">
            <span className="text-3xl font-bold text-[#15803D] tabular-nums tracking-tight">
              {metrics.verifiedCount}
            </span>
            <span className="text-xs font-mono text-slate-500 tabular-nums">
              {verifiedPct}% of total
            </span>
          </div>
          <p className="mt-2 pt-2 border-t border-slate-100 text-xs text-slate-600 tabular-nums">
            {metrics.aiAnalyzedCount} AI-analyzed · human corroborated
          </p>
        </button>
      </section>

      {/* Primary Command Focal Row: Dark Tactical Basin Map + Operational Triage Breakdown */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-stretch">
        {/* Dark Tactical Basin Map Preview */}
        <section
          aria-label="Dark tactical basin map preview"
          className="xl:col-span-8 bg-[#0B1D30] text-slate-100 border border-[#173A59] rounded-xl overflow-hidden flex flex-col"
        >
          {/* Tactical Map Toolbar */}
          <div className="px-4 sm:px-5 py-3.5 bg-[#0F2740] border-b border-white/10 flex flex-wrap items-center justify-between gap-3">
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <MapPin className="w-4 h-4 text-[#5EEAD4] shrink-0" aria-hidden="true" />
                <h2 className="text-sm sm:text-base font-semibold text-white truncate">
                  Basin Tactical Overview
                </h2>
              </div>
              <p className="text-xs text-slate-300/85 mt-0.5 tabular-nums">
                {inBasinIncidents.length} active marker
                {inBasinIncidents.length === 1 ? '' : 's'} plotted on DEMO basin coordinates
                {outOfBasinIncidents.length > 0
                  ? ` · ${outOfBasinIncidents.length} outside basin bounds`
                  : ''}
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2 max-w-full">
              <div
                className="inline-flex flex-wrap items-center p-0.5 rounded-lg bg-[#0B1D30] border border-white/10 max-w-full"
                role="group"
                aria-label="Map marker filter"
              >
                {(
                  [
                    { id: 'all', label: 'All Active' },
                    { id: 'priority', label: 'Critical & High' },
                    { id: 'field', label: 'Field Only' },
                  ] as const
                ).map((tab) => (
                  <button
                    key={tab.id}
                    type="button"
                    onClick={() => setMapFilter(tab.id)}
                    className={`px-2.5 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap cursor-pointer ${
                      mapFilter === tab.id
                        ? 'bg-[#0F9488] text-white'
                        : 'text-slate-300 hover:text-white'
                    }`}
                  >
                    {tab.label}
                  </button>
                ))}
              </div>

              <button
                type="button"
                onClick={() => onNavigate('live-map')}
                className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-[#173A59] hover:bg-[#1E4A70] border border-white/10 text-xs font-medium text-white transition-colors whitespace-nowrap cursor-pointer"
              >
                <span>Full Map</span>
                <ArrowUpRight className="w-3.5 h-3.5" aria-hidden="true" />
              </button>
            </div>
          </div>

          {/* Dark Hydro-Tactical SVG Canvas */}
          <div className="relative flex-1 min-h-[290px] sm:min-h-[390px] bg-[#0B1D30] overflow-hidden select-none">
            <svg
              viewBox="0 0 800 520"
              className="w-full h-full object-cover absolute inset-0"
              preserveAspectRatio="none"
              aria-hidden="true"
            >
              {/* Subtle topographic elevation contours */}
              <path
                d="M -20 120 Q 220 90, 410 150 T 820 115"
                fill="none"
                stroke="rgba(148, 163, 184, 0.08)"
                strokeWidth="1"
                strokeDasharray="4 6"
              />
              <path
                d="M -20 420 Q 260 390, 480 445 T 820 410"
                fill="none"
                stroke="rgba(148, 163, 184, 0.08)"
                strokeWidth="1"
                strokeDasharray="4 6"
              />

              {/* Coordinate Grid Lines */}
              {[100, 200, 300, 400, 500, 600, 700].map((x) => (
                <line
                  key={`vx-${x}`}
                  x1={x}
                  y1={0}
                  x2={x}
                  y2={520}
                  stroke="rgba(148, 163, 184, 0.13)"
                  strokeWidth="0.75"
                />
              ))}
              {[104, 208, 312, 416].map((y) => (
                <line
                  key={`hy-${y}`}
                  x1={0}
                  y1={y}
                  x2={800}
                  y2={y}
                  stroke="rgba(148, 163, 184, 0.13)"
                  strokeWidth="0.75"
                />
              ))}

              {/* Arterial Corridors */}
              <path
                d="M 40 160 L 760 190"
                stroke="rgba(226, 232, 240, 0.22)"
                strokeWidth="3.5"
                strokeLinecap="round"
              />
              <path
                d="M 190 30 L 235 490"
                stroke="rgba(226, 232, 240, 0.2)"
                strokeWidth="3"
                strokeLinecap="round"
              />
              <path
                d="M 460 20 L 510 500"
                stroke="rgba(226, 232, 240, 0.22)"
                strokeWidth="3.5"
                strokeLinecap="round"
              />
              <path
                d="M 70 365 L 740 330"
                stroke="rgba(226, 232, 240, 0.18)"
                strokeWidth="3"
                strokeLinecap="round"
              />

              {/* Basin Floodplain Outer Channel */}
              <path
                d="M 0 320 C 180 280, 280 210, 420 240 C 560 270, 660 390, 800 355"
                fill="none"
                stroke="rgba(15, 148, 136, 0.26)"
                strokeWidth="34"
                strokeLinecap="round"
              />
              {/* Primary Hydrology River Channel */}
              <path
                d="M 0 320 C 180 280, 280 210, 420 240 C 560 270, 660 390, 800 355"
                fill="none"
                stroke="#0F9488"
                strokeWidth="12"
                strokeLinecap="round"
                opacity="0.85"
              />
              <path
                d="M 0 320 C 180 280, 280 210, 420 240 C 560 270, 660 390, 800 355"
                fill="none"
                stroke="#5EEAD4"
                strokeWidth="2.5"
                strokeLinecap="round"
                opacity="0.65"
              />

              {/* Tributary */}
              <path
                d="M 330 0 C 345 100, 370 175, 420 240"
                fill="none"
                stroke="#14B8A6"
                strokeWidth="7"
                strokeLinecap="round"
                opacity="0.55"
              />

              {/* Sector Reference Labels */}
              <text
                x="56"
                y="56"
                fill="rgba(203, 213, 225, 0.55)"
                fontSize="11"
                fontFamily="Plus Jakarta Sans, sans-serif"
                fontWeight="600"
              >
                North Basin (DEMO Grid)
              </text>
              <text
                x="530"
                y="62"
                fill="rgba(203, 213, 225, 0.55)"
                fontSize="11"
                fontFamily="Plus Jakarta Sans, sans-serif"
                fontWeight="600"
              >
                East Residential
              </text>
              <text
                x="278"
                y="292"
                fill="rgba(94, 234, 212, 0.72)"
                fontSize="11"
                fontFamily="Plus Jakarta Sans, sans-serif"
                fontWeight="600"
              >
                Central Channel
              </text>
              <text
                x="555"
                y="468"
                fill="rgba(203, 213, 225, 0.55)"
                fontSize="11"
                fontFamily="Plus Jakarta Sans, sans-serif"
                fontWeight="600"
              >
                Harborfront
              </text>
              <text
                x="62"
                y="468"
                fill="rgba(203, 213, 225, 0.55)"
                fontSize="11"
                fontFamily="Plus Jakarta Sans, sans-serif"
                fontWeight="600"
              >
                South Greenway
              </text>

              {/* Coordinate Bounds Readout */}
              <text
                x="14"
                y="22"
                fill="rgba(148, 163, 184, 0.5)"
                fontSize="10"
                fontFamily="JetBrains Mono, monospace"
              >
                45.540°N · 122.692°W
              </text>
              <text
                x="656"
                y="506"
                fill="rgba(148, 163, 184, 0.5)"
                fontSize="10"
                fontFamily="JetBrains Mono, monospace"
              >
                45.498°N · 122.642°W
              </text>
            </svg>

            {/* Plotted Real Incident Markers */}
            {inBasinIncidents.map((inc) => {
              const { x, y } = projectToBasinPercent(inc.latitude, inc.longitude);
              const color = getSeverityColor(inc.severity);
              const isHighlighted = highlightedIncident?.id === inc.id;
              const isField = !inc.isDemo;

              return (
                <button
                  key={inc.id}
                  type="button"
                  onClick={() => onSelectIncident(inc.id)}
                  onMouseEnter={() => setFocusedMarkerId(inc.id)}
                  onFocus={() => setFocusedMarkerId(inc.id)}
                  style={{ left: `${x}%`, top: `${y}%` }}
                  className={`absolute -translate-x-1/2 -translate-y-1/2 group cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#5EEAD4] ${
                    isHighlighted ? 'z-20' : 'z-10'
                  }`}
                  aria-label={`Open ${inc.id}: ${inc.title} (${inc.severity}, ${
                    inc.isDemo ? 'DEMO' : 'Field Report'
                  })`}
                >
                  <span
                    style={{ backgroundColor: color }}
                    className={`flex items-center justify-center w-8 h-8 rounded-lg text-white text-xs font-mono font-bold transition-transform duration-150 ${
                      isHighlighted
                        ? 'scale-115 ring-2 ring-[#5EEAD4] ring-offset-2 ring-offset-[#0B1D30]'
                        : isField
                          ? 'ring-2 ring-[#5EEAD4]/75 group-hover:scale-110'
                          : 'ring-1 ring-white/40 group-hover:scale-110'
                    }`}
                  >
                    {inc.severity.charAt(0).toUpperCase()}
                  </span>
                  <span
                    className={`mt-1 block px-1.5 py-0.5 rounded text-[10px] font-mono whitespace-nowrap transition-colors ${
                      isHighlighted
                        ? 'bg-[#173A59] text-white border border-[#5EEAD4]/60'
                        : 'bg-[#0B1D30]/90 text-slate-200 border border-white/15'
                    }`}
                  >
                    {inc.id}
                  </span>
                </button>
              );
            })}

            {inBasinIncidents.length === 0 && (
              <div className="absolute inset-0 flex flex-col items-center justify-center text-center p-6 bg-[#0B1D30]/60">
                <Crosshair className="w-7 h-7 text-slate-400 mb-2" aria-hidden="true" />
                <p className="text-sm font-semibold text-white">
                  No matching incidents inside basin grid bounds
                </p>
                <p className="text-xs text-slate-300 mt-1 max-w-sm">
                  {outOfBasinIncidents.length > 0
                    ? `${outOfBasinIncidents.length} matching incident${
                        outOfBasinIncidents.length === 1 ? ' uses' : 's use'
                      } coordinates outside the DEMO basin grid — listed directly below.`
                    : 'Adjust the filter above or submit a new field report.'}
                </p>
              </div>
            )}
          </div>

          {/* Tactical Hover/Selection Readout & Legend Footer */}
          <div className="px-4 sm:px-5 py-3 bg-[#0F2740] border-t border-white/10 space-y-2.5">
            {highlightedIncident && (
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pb-2.5 border-b border-white/10">
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2 text-xs text-slate-300">
                    <span className="font-mono font-semibold text-white">
                      {highlightedIncident.id}
                    </span>
                    <span aria-hidden="true">·</span>
                    <RecordOriginIndicator isDemo={highlightedIncident.isDemo} onDark />
                    <span aria-hidden="true">·</span>
                    <span className="font-mono tabular-nums text-slate-300/90">
                      {highlightedIncident.latitude.toFixed(4)},{' '}
                      {highlightedIncident.longitude.toFixed(4)}
                    </span>
                  </div>
                  <p className="text-sm font-medium text-white truncate mt-0.5">
                    {highlightedIncident.title}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => onSelectIncident(highlightedIncident.id)}
                  className="inline-flex items-center gap-1 text-xs font-semibold text-[#5EEAD4] hover:text-white transition-colors whitespace-nowrap shrink-0 cursor-pointer self-start sm:self-center"
                >
                  <span>Inspect Incident</span>
                  <ArrowRight className="w-3.5 h-3.5" aria-hidden="true" />
                </button>
              </div>
            )}

            {/* Honest Out-of-Basin / Missing Coordinate Disclosure */}
            {outOfBasinIncidents.length > 0 && (
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5 text-xs text-amber-200/95 pb-2 border-b border-white/10">
                <span className="font-medium">
                  Outside DEMO basin grid ({outOfBasinIncidents.length}):
                </span>
                {outOfBasinIncidents.map((inc) => (
                  <button
                    key={inc.id}
                    type="button"
                    onClick={() => onSelectIncident(inc.id)}
                    className="inline-flex items-center gap-1 font-mono text-xs text-[#5EEAD4] hover:underline cursor-pointer"
                  >
                    <span>{inc.id}</span>
                    <span className="text-slate-300 font-sans">
                      (
                      {isFiniteCoordinate(inc.latitude, inc.longitude)
                        ? `${inc.latitude.toFixed(3)}, ${inc.longitude.toFixed(3)}`
                        : 'coords missing'}
                      )
                    </span>
                  </button>
                ))}
              </div>
            )}

            {/* Compact Dark Legend */}
            <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1.5 text-[11px] text-slate-300">
              <div className="flex flex-wrap items-center gap-x-3.5 gap-y-1">
                {SEVERITY_ORDER.map(({ key, label }) => (
                  <span key={key} className="inline-flex items-center gap-1.5">
                    <span
                      className="w-2.5 h-2.5 rounded-xs shrink-0"
                      style={{ backgroundColor: getSeverityColor(key) }}
                      aria-hidden="true"
                    />
                    <span>{label}</span>
                  </span>
                ))}
              </div>
              <span className="inline-flex items-center gap-1.5 text-slate-300">
                <span
                  className="w-2.5 h-2.5 rounded-xs ring-2 ring-[#5EEAD4] bg-transparent shrink-0"
                  aria-hidden="true"
                />
                <span>Teal outline = Field Report</span>
              </span>
            </div>
          </div>
        </section>

        {/* Right Column: Severity Distribution, Verification Breakdown & Origin Split */}
        <section
          aria-label="Operational triage breakdown"
          className="xl:col-span-4 bg-white border border-slate-200/90 rounded-xl p-5 flex flex-col justify-between gap-6"
        >
          {/* Severity Distribution */}
          <div className="space-y-3.5">
            <div className="flex items-center justify-between gap-2">
              <div>
                <h2 className="text-base font-semibold text-[#0F2740]">
                  Severity Distribution
                </h2>
                <p className="text-xs text-slate-500 mt-0.5">
                  Click a tier to filter the incident queue
                </p>
              </div>
              <span className="text-xs font-mono text-slate-400 tabular-nums">
                n={metrics.total}
              </span>
            </div>

            <div className="space-y-2.5">
              {SEVERITY_ORDER.map(({ key, label }) => {
                const count = metrics.severityCounts[key];
                const pct = Math.round((count / safeTotal) * 100);
                return (
                  <button
                    key={key}
                    type="button"
                    onClick={() => onFilterQueue(key, 'all')}
                    className="w-full text-left group rounded-lg p-1.5 -mx-1.5 hover:bg-slate-50 transition-colors cursor-pointer"
                  >
                    <div className="flex items-center justify-between text-xs mb-1">
                      <span className="font-medium text-[#0F2740] group-hover:text-[#0F9488] transition-colors">
                        {label}
                      </span>
                      <span className="font-mono tabular-nums text-slate-600">
                        {count} <span className="text-slate-400">({pct}%)</span>
                      </span>
                    </div>
                    <div className="h-2 bg-slate-100 rounded-full overflow-hidden">
                      <div
                        className="h-full rounded-full transition-all duration-300"
                        style={{
                          width: `${pct}%`,
                          backgroundColor: getSeverityColor(key),
                        }}
                      />
                    </div>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Verification Status Breakdown */}
          <div className="space-y-3.5 pt-5 border-t border-slate-100">
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-base font-semibold text-[#0F2740]">
                Verification Status
              </h2>
              <button
                type="button"
                onClick={() => onNavigate('review')}
                className="text-xs font-semibold text-[#0F9488] hover:text-[#0D7F75] cursor-pointer whitespace-nowrap"
              >
                Review Center
              </button>
            </div>

            {/* Segmented Proportion Bar */}
            <div
              className="h-2.5 w-full rounded-full bg-slate-100 overflow-hidden flex"
              aria-hidden="true"
            >
              {STATUS_ORDER.map(({ key }) => {
                const count = metrics.statusCounts[key];
                if (count === 0) return null;
                const widthPct = (count / safeTotal) * 100;
                return (
                  <div
                    key={key}
                    style={{
                      width: `${widthPct}%`,
                      backgroundColor: getReviewStatusColor(key),
                    }}
                    className="h-full first:rounded-l-full last:rounded-r-full"
                  />
                );
              })}
            </div>

            <div className="grid grid-cols-2 gap-2.5">
              {STATUS_ORDER.map(({ key, label }) => {
                const count = metrics.statusCounts[key];
                return (
                  <button
                    key={key}
                    type="button"
                    onClick={() => onFilterQueue('all', key)}
                    className="flex items-center justify-between gap-2 px-3 py-2 rounded-lg bg-[#F8FAFC] hover:bg-slate-100/90 border border-slate-200/70 transition-colors cursor-pointer text-left"
                  >
                    <span className="flex items-center gap-2 text-xs font-medium text-slate-700 min-w-0">
                      <span
                        className="w-2 h-2 rounded-full shrink-0"
                        style={{ backgroundColor: getReviewStatusColor(key) }}
                        aria-hidden="true"
                      />
                      <span className="truncate">{label}</span>
                    </span>
                    <span className="text-xs font-mono font-semibold text-[#0F2740] tabular-nums">
                      {count}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Data Origin Split & Duplicate Alert Link */}
          <div className="pt-5 border-t border-slate-100 space-y-3">
            <div className="flex items-center justify-between text-xs">
              <span className="font-semibold text-[#0F2740]">Origin Split</span>
              <span className="font-mono tabular-nums text-slate-500">
                {metrics.demoCount} DEMO / {metrics.fieldCount} Field ({fieldPct}%)
              </span>
            </div>
            <div className="h-2 bg-[#173A59]/15 rounded-full overflow-hidden flex">
              <div
                className="h-full bg-[#173A59]"
                style={{ width: `${100 - fieldPct}%` }}
                title={`${metrics.demoCount} Synthetic DEMO records`}
              />
              <div
                className="h-full bg-[#0F9488]"
                style={{ width: `${fieldPct}%` }}
                title={`${metrics.fieldCount} Submitted Field Reports`}
              />
            </div>

            {metrics.possibleDuplicateCount > 0 && (
              <button
                type="button"
                onClick={() => onNavigate('review')}
                className="w-full flex items-center justify-between gap-2 px-3 py-2 rounded-lg bg-amber-50/80 hover:bg-amber-50 border border-amber-200/80 text-xs text-amber-900 transition-colors cursor-pointer"
              >
                <span className="flex items-center gap-2 font-medium">
                  <GitCompareArrows className="w-3.5 h-3.5 text-amber-700 shrink-0" aria-hidden="true" />
                  <span className="tabular-nums">
                    {metrics.possibleDuplicateCount} possible duplicate
                    {metrics.possibleDuplicateCount === 1 ? '' : 's'} to verify
                  </span>
                </span>
                <ArrowRight className="w-3.5 h-3.5 text-amber-700 shrink-0" aria-hidden="true" />
              </button>
            )}
          </div>
        </section>
      </div>

      {/* Bottom Operational Split: Recent Incidents + Recent Activity Timeline */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
        {/* Recent Incidents Feed (Table on md+, Stacked Cards on mobile) */}
        <section className="xl:col-span-8 bg-white border border-slate-200/90 rounded-xl overflow-hidden">
          <div className="px-5 py-4 border-b border-slate-200/80 flex items-center justify-between gap-4">
            <div>
              <h2 className="text-base font-semibold text-[#0F2740]">Recent Incidents</h2>
              <p className="text-xs text-slate-500 mt-0.5">
                Latest submitted field reports and synthetic demonstration records
              </p>
            </div>
            <button
              type="button"
              onClick={() => onNavigate('queue')}
              className="inline-flex items-center gap-1 text-xs sm:text-sm font-semibold text-[#0F9488] hover:text-[#0D7F75] whitespace-nowrap cursor-pointer"
            >
              <span>Full Queue</span>
              <ArrowRight className="w-4 h-4" aria-hidden="true" />
            </button>
          </div>

          {recentIncidents.length > 0 ? (
            <>
              {/* Desktop & Tablet Table */}
              <div className="hidden md:block overflow-x-auto">
                <table className="w-full text-left border-collapse">
                  <thead>
                    <tr className="border-b border-slate-200/80 bg-[#F8FAFC] text-xs font-semibold text-slate-500">
                      <th className="py-3 px-5">Incident &amp; Location</th>
                      <th className="py-3 px-3">Origin</th>
                      <th className="py-3 px-3">Severity</th>
                      <th className="py-3 px-3">Verification</th>
                      <th className="py-3 px-5 text-right">Reported</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 text-sm">
                    {recentIncidents.map((inc) => (
                      <tr
                        key={inc.id}
                        onClick={() => onSelectIncident(inc.id)}
                        className="hover:bg-[#F8FAFC] transition-colors cursor-pointer"
                      >
                        <td className="py-3.5 px-5 max-w-sm">
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              onSelectIncident(inc.id);
                            }}
                            className="text-left font-semibold text-[#0F2740] hover:text-[#0F9488] transition-colors line-clamp-1 cursor-pointer"
                          >
                            {inc.title}
                          </button>
                          <div className="mt-0.5 text-xs text-slate-500 flex flex-wrap items-center gap-1.5">
                            <span className="font-mono text-slate-600">{inc.id}</span>
                            <span aria-hidden="true">·</span>
                            <span className="truncate">{inc.locationName}</span>
                          </div>
                        </td>
                        <td className="py-3.5 px-3 align-middle whitespace-nowrap">
                          <RecordOriginIndicator isDemo={inc.isDemo} />
                        </td>
                        <td className="py-3.5 px-3 align-middle">
                          <SeverityIndicator severity={inc.severity} />
                        </td>
                        <td className="py-3.5 px-3 align-middle">
                          <ReviewStatusIndicator status={inc.reviewStatus} />
                        </td>
                        <td className="py-3.5 px-5 text-right text-xs text-slate-500 tabular-nums whitespace-nowrap align-middle">
                          {formatRelativeTime(inc.reportedAt)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              {/* Mobile Native Stacked List (Zero horizontal table scrolling) */}
              <ul className="md:hidden divide-y divide-slate-100">
                {recentIncidents.map((inc) => (
                  <li key={inc.id}>
                    <button
                      type="button"
                      onClick={() => onSelectIncident(inc.id)}
                      className="w-full text-left px-4 py-3.5 hover:bg-[#F8FAFC] transition-colors cursor-pointer space-y-2"
                    >
                      <div className="flex items-center justify-between gap-2 text-xs text-slate-500">
                        <span className="flex items-center gap-2 min-w-0">
                          <span className="font-mono font-semibold text-[#0F2740]">
                            {inc.id}
                          </span>
                          <span aria-hidden="true">·</span>
                          <RecordOriginIndicator isDemo={inc.isDemo} />
                        </span>
                        <span className="tabular-nums shrink-0">
                          {formatRelativeTime(inc.reportedAt)}
                        </span>
                      </div>
                      <p className="text-sm font-semibold text-[#0F2740] leading-snug">
                        {inc.title}
                      </p>
                      <p className="text-xs text-slate-500 truncate">{inc.locationName}</p>
                      <div className="flex flex-wrap items-center gap-x-4 gap-y-1 pt-0.5">
                        <SeverityIndicator severity={inc.severity} />
                        <ReviewStatusIndicator status={inc.reviewStatus} />
                      </div>
                    </button>
                  </li>
                ))}
              </ul>
            </>
          ) : (
            <div className="py-12 px-6 text-center space-y-2">
              <p className="text-sm font-semibold text-[#0F2740]">No incidents recorded yet</p>
              <p className="text-xs text-slate-500">
                Submit a new field report to populate the emergency operations queue.
              </p>
              <button
                type="button"
                onClick={() => onNavigate('submit')}
                className="mt-2 inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-[#0F9488] hover:bg-[#0D7F75] text-white text-xs font-semibold cursor-pointer"
              >
                <span>Submit First Report</span>
              </button>
            </div>
          )}
        </section>

        {/* Recent Activity Timeline */}
        <section className="xl:col-span-4 bg-white border border-slate-200/90 rounded-xl overflow-hidden">
          <div className="px-5 py-4 border-b border-slate-200/80 flex items-center justify-between gap-2">
            <div>
              <h2 className="text-base font-semibold text-[#0F2740]">Recent Activity</h2>
              <p className="text-xs text-slate-500 mt-0.5">
                Chronological intake, AI analysis, and human review log
              </p>
            </div>
            <span className="text-xs font-mono text-slate-400 tabular-nums">
              {recentActivity.length}
            </span>
          </div>

          {recentActivity.length > 0 ? (
            <ul className="divide-y divide-slate-100">
              {recentActivity.map((item) => (
                <li key={item.id}>
                  <button
                    type="button"
                    onClick={() => onSelectIncident(item.incidentId)}
                    className="w-full text-left px-5 py-3.5 hover:bg-[#F8FAFC] transition-colors cursor-pointer"
                  >
                    <div className="flex items-center justify-between gap-2 text-xs text-slate-500">
                      <span className="flex items-center gap-1.5 min-w-0">
                        <span className="font-mono font-semibold text-[#0F2740]">
                          {item.incidentId}
                        </span>
                        <span aria-hidden="true">·</span>
                        <RecordOriginIndicator isDemo={item.isDemo} />
                      </span>
                      <span className="tabular-nums shrink-0">
                        {formatRelativeTime(item.timestamp)}
                      </span>
                    </div>
                    <p className="mt-1 text-sm font-medium text-[#0F2740] leading-snug">
                      {item.action}
                    </p>
                    <p className="mt-0.5 text-xs text-slate-500 truncate">
                      {item.actor} — {item.incidentTitle}
                    </p>
                  </button>
                </li>
              ))}
            </ul>
          ) : (
            <div className="py-10 px-5 text-center text-xs text-slate-500">
              No audit events recorded yet.
            </div>
          )}
        </section>
      </div>
    </div>
  );
}
