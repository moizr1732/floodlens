import { useMemo, useState } from 'react';
import {
  ArrowUpRight,
  BarChart3,
  Camera,
  CheckCircle2,
  Cpu,
  GitCompareArrows,
  Info,
  Layers,
  Radio,
  ShieldCheck,
} from 'lucide-react';
import {
  getReviewStatusColor,
  getSeverityColor,
} from '../components/SeverityIndicator.tsx';
import type {
  DuplicateStatus,
  Incident,
  ReviewStatus,
  SeverityLevel,
} from '../types/incident.ts';

interface AnalyticsPageProps {
  incidents: Incident[];
  onSelectIncident: (id: string) => void;
}

type OriginScope = 'all' | 'field' | 'demo';
type TimeWindow = '24h' | '7d' | 'all_time';

export interface TimeSeriesBucket {
  id: string;
  label: string;
  rangeLabel: string;
  total: number;
  demoCount: number;
  fieldCount: number;
  criticalHighCount: number;
}

export interface TimeSeriesResult {
  buckets: TimeSeriesBucket[];
  outsideWindowCount: number;
  invalidTimestampCount: number;
  futureTimestampCount: number;
}

const SEVERITY_CONFIG: Array<{ key: SeverityLevel; label: string }> = [
  { key: 'critical', label: 'Critical' },
  { key: 'high', label: 'High' },
  { key: 'medium', label: 'Medium' },
  { key: 'low', label: 'Low' },
];

const STATUS_CONFIG: Array<{ key: ReviewStatus; label: string }> = [
  { key: 'verified', label: 'Verified' },
  { key: 'in_review', label: 'In Review' },
  { key: 'unverified', label: 'Unverified' },
  { key: 'dismissed', label: 'Dismissed' },
];

const DUPLICATE_CONFIG: Array<{
  key: DuplicateStatus;
  label: string;
  barColor: string;
}> = [
  { key: 'possible_duplicate', label: 'Possible Duplicate', barColor: '#D97706' },
  { key: 'confirmed_duplicate', label: 'Confirmed Duplicate', barColor: '#4338CA' },
  { key: 'not_duplicate', label: 'Confirmed Distinct', barColor: '#16A34A' },
  { key: 'none', label: 'No Duplicate Flag', barColor: '#94A3B8' },
];

function formatShortDate(date: Date): string {
  return date.toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
}

function getLocalDayKey(date: Date): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

/**
 * Pure time-series bucketing helper.
 * Never clamps incidents older than the selected window into recent buckets.
 */
export function buildTimeSeriesBuckets(
  items: Incident[],
  window: TimeWindow,
  nowMs: number = Date.now()
): TimeSeriesResult {
  let outsideWindowCount = 0;
  let invalidTimestampCount = 0;
  let futureTimestampCount = 0;

  if (window === '24h') {
    const fourHoursMs = 4 * 3_600_000;
    const windowStart = nowMs - 24 * 3_600_000;
    const labels = [
      { label: '20–24h', range: '20 to 24 hours ago' },
      { label: '16–20h', range: '16 to 20 hours ago' },
      { label: '12–16h', range: '12 to 16 hours ago' },
      { label: '8–12h', range: '8 to 12 hours ago' },
      { label: '4–8h', range: '4 to 8 hours ago' },
      { label: 'Last 4h', range: 'Within the last 4 hours' },
    ];
    const buckets: TimeSeriesBucket[] = labels.map((l, i) => ({
      id: `24h-${i}`,
      label: l.label,
      rangeLabel: l.range,
      total: 0,
      demoCount: 0,
      fieldCount: 0,
      criticalHighCount: 0,
    }));

    for (const inc of items) {
      const ts = new Date(inc.reportedAt).getTime();
      if (!Number.isFinite(ts)) {
        invalidTimestampCount += 1;
        continue;
      }
      if (ts > nowMs + 60_000) {
        futureTimestampCount += 1;
        continue;
      }
      if (ts < windowStart) {
        outsideWindowCount += 1;
        continue;
      }
      const ageMs = Math.max(0, nowMs - ts);
      const bucketFromRight = Math.min(5, Math.floor(ageMs / fourHoursMs));
      const idx = 5 - bucketFromRight;
      const target = buckets[idx];
      target.total += 1;
      if (inc.isDemo) target.demoCount += 1;
      else target.fieldCount += 1;
      if (inc.severity === 'critical' || inc.severity === 'high') {
        target.criticalHighCount += 1;
      }
    }

    return { buckets, outsideWindowCount, invalidTimestampCount, futureTimestampCount };
  }

  if (window === '7d') {
    const nowDate = new Date(nowMs);
    const todayYear = nowDate.getFullYear();
    const todayMonth = nowDate.getMonth();
    const todayDay = nowDate.getDate();
    const startOf7dMs = new Date(todayYear, todayMonth, todayDay - 6).getTime();

    const buckets: TimeSeriesBucket[] = [];
    const dayIndex = new Map<string, number>();

    for (let i = 0; i < 7; i++) {
      const dayDate = new Date(todayYear, todayMonth, todayDay - 6 + i);
      const key = getLocalDayKey(dayDate);
      dayIndex.set(key, i);
      buckets.push({
        id: `7d-${key}`,
        label: i === 6 ? 'Today' : formatShortDate(dayDate),
        rangeLabel: dayDate.toLocaleDateString(undefined, {
          weekday: 'short',
          month: 'short',
          day: 'numeric',
          year: 'numeric',
        }),
        total: 0,
        demoCount: 0,
        fieldCount: 0,
        criticalHighCount: 0,
      });
    }

    for (const inc of items) {
      const ts = new Date(inc.reportedAt).getTime();
      if (!Number.isFinite(ts)) {
        invalidTimestampCount += 1;
        continue;
      }
      if (ts > nowMs + 60_000) {
        futureTimestampCount += 1;
        continue;
      }
      if (ts < startOf7dMs) {
        outsideWindowCount += 1;
        continue;
      }
      const key = getLocalDayKey(new Date(ts));
      const idx = dayIndex.get(key);
      if (idx === undefined) {
        outsideWindowCount += 1;
        continue;
      }
      const target = buckets[idx];
      target.total += 1;
      if (inc.isDemo) target.demoCount += 1;
      else target.fieldCount += 1;
      if (inc.severity === 'critical' || inc.severity === 'high') {
        target.criticalHighCount += 1;
      }
    }

    return { buckets, outsideWindowCount, invalidTimestampCount, futureTimestampCount };
  }

  // All Time: group strictly by actual incident calendar day (chronological, zero clamping)
  const grouped = new Map<string, { date: Date; bucket: TimeSeriesBucket }>();

  for (const inc of items) {
    const ts = new Date(inc.reportedAt).getTime();
    if (!Number.isFinite(ts)) {
      invalidTimestampCount += 1;
      continue;
    }
    const d = new Date(ts);
    const key = getLocalDayKey(d);
    let entry = grouped.get(key);
    if (!entry) {
      const normalized = new Date(d.getFullYear(), d.getMonth(), d.getDate());
      entry = {
        date: normalized,
        bucket: {
          id: `all-${key}`,
          label: formatShortDate(normalized),
          rangeLabel: normalized.toLocaleDateString(undefined, {
            weekday: 'short',
            month: 'short',
            day: 'numeric',
            year: 'numeric',
          }),
          total: 0,
          demoCount: 0,
          fieldCount: 0,
          criticalHighCount: 0,
        },
      };
      grouped.set(key, entry);
    }
    entry.bucket.total += 1;
    if (inc.isDemo) entry.bucket.demoCount += 1;
    else entry.bucket.fieldCount += 1;
    if (inc.severity === 'critical' || inc.severity === 'high') {
      entry.bucket.criticalHighCount += 1;
    }
  }

  const buckets = Array.from(grouped.values())
    .sort((a, b) => a.date.getTime() - b.date.getTime())
    .map((entry) => entry.bucket);

  return { buckets, outsideWindowCount, invalidTimestampCount, futureTimestampCount };
}

export function AnalyticsPage({ incidents, onSelectIncident }: AnalyticsPageProps) {
  const [originScope, setOriginScope] = useState<OriginScope>('all');
  const [timeWindow, setTimeWindow] = useState<TimeWindow>('all_time');
  const [activeBucketId, setActiveBucketId] = useState<string | null>(null);

  const globalOriginCounts = useMemo(() => {
    const demo = incidents.filter((i) => i.isDemo).length;
    const field = incidents.length - demo;
    return { demo, field };
  }, [incidents]);

  const scopedIncidents = useMemo(() => {
    if (originScope === 'field') return incidents.filter((i) => !i.isDemo);
    if (originScope === 'demo') return incidents.filter((i) => i.isDemo);
    return incidents;
  }, [incidents, originScope]);

  const stats = useMemo(() => {
    const total = scopedIncidents.length;
    const denom = total || 1;
    const demoItems = scopedIncidents.filter((i) => i.isDemo);
    const fieldItems = scopedIncidents.filter((i) => !i.isDemo);
    const withPhoto = scopedIncidents.filter((i) => Boolean(i.evidenceImageUrl)).length;
    const analyzed = scopedIncidents.filter((i) => i.aiAnalysis !== null).length;
    const verified = scopedIncidents.filter((i) => i.reviewStatus === 'verified').length;
    const dismissed = scopedIncidents.filter((i) => i.reviewStatus === 'dismissed').length;
    const pending = scopedIncidents.filter(
      (i) => i.reviewStatus === 'unverified' || i.reviewStatus === 'in_review'
    ).length;

    const demoPhotoCount = demoItems.filter((i) => Boolean(i.evidenceImageUrl)).length;
    const fieldPhotoCount = fieldItems.filter((i) => Boolean(i.evidenceImageUrl)).length;
    const demoAiCount = demoItems.filter((i) => i.aiAnalysis !== null).length;
    const fieldAiCount = fieldItems.filter((i) => i.aiAnalysis !== null).length;

    const severityCounts: Record<SeverityLevel, number> = {
      critical: scopedIncidents.filter((i) => i.severity === 'critical').length,
      high: scopedIncidents.filter((i) => i.severity === 'high').length,
      medium: scopedIncidents.filter((i) => i.severity === 'medium').length,
      low: scopedIncidents.filter((i) => i.severity === 'low').length,
    };

    const statusCounts: Record<ReviewStatus, number> = {
      verified,
      in_review: scopedIncidents.filter((i) => i.reviewStatus === 'in_review').length,
      unverified: scopedIncidents.filter((i) => i.reviewStatus === 'unverified').length,
      dismissed,
    };

    const duplicateCounts: Record<DuplicateStatus, number> = {
      possible_duplicate: scopedIncidents.filter(
        (i) => i.duplicateAssessment?.status === 'possible_duplicate'
      ).length,
      confirmed_duplicate: scopedIncidents.filter(
        (i) => i.duplicateAssessment?.status === 'confirmed_duplicate'
      ).length,
      not_duplicate: scopedIncidents.filter(
        (i) => i.duplicateAssessment?.status === 'not_duplicate'
      ).length,
      none: scopedIncidents.filter(
        (i) => (i.duplicateAssessment?.status ?? 'none') === 'none'
      ).length,
    };

    const flaggedDuplicates = scopedIncidents.filter(
      (i) => i.duplicateAssessment?.status === 'possible_duplicate'
    );

    const categoryMap = new Map<
      string,
      { total: number; demo: number; field: number; priority: number }
    >();
    const sectorMap = new Map<
      string,
      { total: number; priority: number; latest: Incident | null }
    >();

    for (const inc of scopedIncidents) {
      const cat = categoryMap.get(inc.category) ?? {
        total: 0,
        demo: 0,
        field: 0,
        priority: 0,
      };
      cat.total += 1;
      if (inc.isDemo) cat.demo += 1;
      else cat.field += 1;
      if (inc.severity === 'critical' || inc.severity === 'high') cat.priority += 1;
      categoryMap.set(inc.category, cat);

      const sec = sectorMap.get(inc.sector) ?? { total: 0, priority: 0, latest: null };
      sec.total += 1;
      if (inc.severity === 'critical' || inc.severity === 'high') sec.priority += 1;
      if (
        !sec.latest ||
        new Date(inc.reportedAt).getTime() > new Date(sec.latest.reportedAt).getTime()
      ) {
        sec.latest = inc;
      }
      sectorMap.set(inc.sector, sec);
    }

    const categories = Array.from(categoryMap.entries()).sort((a, b) => b[1].total - a[1].total);
    const sectors = Array.from(sectorMap.entries()).sort((a, b) => b[1].total - a[1].total);

    return {
      total,
      denom,
      demoCount: demoItems.length,
      fieldCount: fieldItems.length,
      withPhoto,
      analyzed,
      verified,
      dismissed,
      pending,
      demoPhotoCount,
      fieldPhotoCount,
      demoAiCount,
      fieldAiCount,
      severityCounts,
      statusCounts,
      duplicateCounts,
      flaggedDuplicates,
      categories,
      sectors,
    };
  }, [scopedIncidents]);

  const timeSeries = useMemo(
    () => buildTimeSeriesBuckets(scopedIncidents, timeWindow),
    [scopedIncidents, timeWindow]
  );

  const maxBucketTotal = Math.max(1, ...timeSeries.buckets.map((b) => b.total));
  const selectedBucket =
    timeSeries.buckets.find((b) => b.id === activeBucketId) ??
    timeSeries.buckets[timeSeries.buckets.length - 1] ??
    null;

  const photoPct = stats.total > 0 ? Math.round((stats.withPhoto / stats.denom) * 100) : 0;
  const analyzedPct = stats.total > 0 ? Math.round((stats.analyzed / stats.denom) * 100) : 0;
  const terminalPct =
    stats.total > 0
      ? Math.round(((stats.verified + stats.dismissed) / stats.denom) * 100)
      : 0;
  const fieldSharePct = stats.total > 0 ? Math.round((stats.fieldCount / stats.denom) * 100) : 0;

  return (
    <div className="space-y-6 min-w-0">
      {/* Header & Origin Scope Controls */}
      <div className="bg-white border border-slate-200/90 rounded-xl px-4 sm:px-5 py-4 flex flex-col lg:flex-row lg:items-center justify-between gap-3">
        <div className="min-w-0">
          <h2 className="text-base sm:text-lg font-bold text-[#0F2740]">
            Emergency Intelligence Analytics
          </h2>
          <p className="text-xs sm:text-sm text-slate-500 mt-0.5">
            Live metrics computed directly from persisted incident records — zero synthetic
            extrapolations.
          </p>
        </div>

        <div
          className="inline-flex items-center p-1 bg-slate-100 rounded-lg self-start lg:self-auto"
          role="group"
          aria-label="Filter analytics by record origin"
        >
          {(
            [
              { id: 'all', label: `All (${incidents.length})` },
              { id: 'field', label: `Field (${globalOriginCounts.field})` },
              { id: 'demo', label: `DEMO (${globalOriginCounts.demo})` },
            ] as const
          ).map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => {
                setOriginScope(tab.id);
                setActiveBucketId(null);
              }}
              aria-pressed={originScope === tab.id}
              className={`px-3 py-1.5 text-xs font-semibold rounded-md transition-colors whitespace-nowrap tabular-nums cursor-pointer ${
                originScope === tab.id
                  ? 'bg-[#0F2740] text-white'
                  : 'text-slate-600 hover:text-[#0F2740]'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>
      </div>

      {stats.total === 0 ? (
        <div className="bg-white border border-slate-200/90 rounded-xl p-12 text-center space-y-2.5">
          <BarChart3 className="w-8 h-8 text-slate-300 mx-auto" aria-hidden="true" />
          <p className="text-sm font-semibold text-[#0F2740]">
            {incidents.length === 0
              ? 'No incident data available yet'
              : `No ${originScope === 'field' ? 'submitted Field Reports' : 'DEMO records'} in current dataset`}
          </p>
          <p className="text-xs text-slate-500 max-w-md mx-auto">
            {incidents.length === 0
              ? 'Submit a flood incident report to generate real-time operational analytics.'
              : 'Switch the origin filter back to All Records to inspect available data.'}
          </p>
          {originScope !== 'all' && (
            <button
              type="button"
              onClick={() => setOriginScope('all')}
              className="mt-2 px-4 py-2 rounded-lg bg-[#0F9488] hover:bg-[#0D7F75] text-white text-xs font-semibold cursor-pointer"
            >
              Show All Records
            </button>
          )}
        </div>
      ) : (
        <>
          {/* 4-Column KPI Strip */}
          <section
            aria-label="Analytics summary metrics"
            className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4"
          >
            <div className="bg-white border border-slate-200/90 rounded-xl p-5">
              <div className="flex items-center justify-between text-xs font-medium text-slate-500">
                <span>Records in Scope</span>
                <Layers className="w-4 h-4 text-slate-400" aria-hidden="true" />
              </div>
              <div className="mt-2.5 text-3xl font-bold text-[#0F2740] tabular-nums tracking-tight">
                {stats.total}
              </div>
              <p className="mt-2 pt-2 border-t border-slate-100 text-xs text-slate-600 tabular-nums">
                {stats.demoCount} DEMO · {stats.fieldCount} Field Report
                {stats.fieldCount === 1 ? '' : 's'}
              </p>
            </div>

            <div className="bg-white border border-slate-200/90 rounded-xl p-5">
              <div className="flex items-center justify-between text-xs font-medium text-slate-500">
                <span>Photo Evidence Coverage</span>
                <Camera className="w-4 h-4 text-[#0F9488]" aria-hidden="true" />
              </div>
              <div className="mt-2.5 flex items-baseline justify-between gap-2">
                <span className="text-3xl font-bold text-[#0F2740] tabular-nums tracking-tight">
                  {photoPct}%
                </span>
                <span className="text-xs font-mono text-slate-500 tabular-nums">
                  {stats.withPhoto}/{stats.total}
                </span>
              </div>
              <p className="mt-2 pt-2 border-t border-slate-100 text-xs text-slate-600 tabular-nums">
                {stats.total - stats.withPhoto} text-only submission
                {stats.total - stats.withPhoto === 1 ? '' : 's'}
              </p>
            </div>

            <div className="bg-white border border-slate-200/90 rounded-xl p-5">
              <div className="flex items-center justify-between text-xs font-medium text-slate-500">
                <span>Gemini AI Analyzed</span>
                <Cpu className="w-4 h-4 text-[#0F9488]" aria-hidden="true" />
              </div>
              <div className="mt-2.5 flex items-baseline justify-between gap-2">
                <span className="text-3xl font-bold text-[#0F766E] tabular-nums tracking-tight">
                  {stats.analyzed}
                </span>
                <span className="text-xs font-mono text-slate-500 tabular-nums">
                  {analyzedPct}%
                </span>
              </div>
              <p className="mt-2 pt-2 border-t border-slate-100 text-xs text-slate-600">
                Server-side multimodal evaluations
              </p>
            </div>

            <div className="bg-white border border-slate-200/90 rounded-xl p-5">
              <div className="flex items-center justify-between text-xs font-medium text-slate-500">
                <span>Verification Completion</span>
                <CheckCircle2 className="w-4 h-4 text-[#15803D]" aria-hidden="true" />
              </div>
              <div className="mt-2.5 flex items-baseline justify-between gap-2">
                <span className="text-3xl font-bold text-[#15803D] tabular-nums tracking-tight">
                  {terminalPct}%
                </span>
                <span className="text-xs font-mono text-slate-500 tabular-nums">
                  {stats.verified} verified
                </span>
              </div>
              <p className="mt-2 pt-2 border-t border-slate-100 text-xs text-slate-600 tabular-nums">
                {stats.pending} pending · {stats.dismissed} dismissed
              </p>
            </div>
          </section>

          {/* Time-Series Intake Chart + DEMO vs Field Breakdown */}
          <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-stretch">
            {/* Accurate Time-Series Bar Chart (No Clamping of Old Records) */}
            <section
              aria-label="Incident intake time-series chart"
              className="xl:col-span-8 bg-white border border-slate-200/90 rounded-xl p-5 flex flex-col justify-between gap-4"
            >
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-slate-100 pb-3.5">
                <div>
                  <h3 className="text-base font-bold text-[#0F2740]">
                    Incident Intake Timeline
                  </h3>
                  <p className="text-xs text-slate-500 mt-0.5">
                    Grouped by actual <span className="font-mono">reportedAt</span> timestamps —
                    older records are never clamped into recent buckets
                  </p>
                </div>

                <div
                  className="inline-flex items-center p-0.5 bg-slate-100 rounded-lg self-start sm:self-auto"
                  role="group"
                  aria-label="Select chart time window"
                >
                  {(
                    [
                      { id: '24h', label: '24 Hours' },
                      { id: '7d', label: '7 Days' },
                      { id: 'all_time', label: 'All Time' },
                    ] as const
                  ).map((opt) => (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => {
                        setTimeWindow(opt.id);
                        setActiveBucketId(null);
                      }}
                      aria-pressed={timeWindow === opt.id}
                      className={`px-2.5 py-1 text-xs font-semibold rounded-md transition-colors whitespace-nowrap cursor-pointer ${
                        timeWindow === opt.id
                          ? 'bg-[#0F2740] text-white'
                          : 'text-slate-600 hover:text-[#0F2740]'
                      }`}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
              </div>

              {/* Interactive Accessible Bar Chart */}
              {timeSeries.buckets.length > 0 ? (
                <div className="space-y-4">
                  <div className="overflow-x-auto pb-1">
                    <div
                      className="flex items-end justify-between gap-2 sm:gap-3 h-52 min-w-[320px] pt-6 px-2 border-b border-slate-200"
                      role="list"
                      aria-label={`Incident counts across ${timeSeries.buckets.length} time buckets`}
                    >
                      {timeSeries.buckets.map((bucket) => {
                        const isSelected = selectedBucket?.id === bucket.id;
                        const totalHeightPct =
                          bucket.total > 0
                            ? Math.max(8, Math.round((bucket.total / maxBucketTotal) * 100))
                            : 0;
                        const fieldHeightPct =
                          bucket.total > 0
                            ? Math.round((bucket.fieldCount / bucket.total) * 100)
                            : 0;

                        return (
                          <div
                            key={bucket.id}
                            role="listitem"
                            className="flex-1 min-w-[44px] h-full flex flex-col items-center justify-end gap-1.5"
                          >
                            <button
                              type="button"
                              onMouseEnter={() => setActiveBucketId(bucket.id)}
                              onFocus={() => setActiveBucketId(bucket.id)}
                              onClick={() => setActiveBucketId(bucket.id)}
                              aria-label={`${bucket.rangeLabel}: ${bucket.total} incident${
                                bucket.total === 1 ? '' : 's'
                              } (${bucket.demoCount} DEMO, ${bucket.fieldCount} Field Reports)`}
                              className={`w-full h-full flex flex-col items-center justify-end rounded-t-md px-1 pt-1 transition-colors cursor-pointer ${
                                isSelected ? 'bg-[#F0FDFA]' : 'hover:bg-slate-50'
                              }`}
                            >
                              <span className="text-xs font-mono font-semibold text-[#0F2740] tabular-nums mb-1">
                                {bucket.total}
                              </span>
                              <div className="w-full max-w-[46px] flex-1 flex items-end">
                                {bucket.total > 0 ? (
                                  <div
                                    style={{ height: `${totalHeightPct}%` }}
                                    className={`w-full rounded-t-md overflow-hidden flex flex-col justify-end transition-all duration-200 ${
                                      isSelected ? 'ring-2 ring-[#0F9488] ring-offset-1' : ''
                                    }`}
                                  >
                                    {bucket.fieldCount > 0 && (
                                      <div
                                        style={{ height: `${fieldHeightPct}%` }}
                                        className="w-full bg-[#0F9488] min-h-[4px]"
                                      />
                                    )}
                                    {bucket.demoCount > 0 && (
                                      <div
                                        style={{ height: `${100 - fieldHeightPct}%` }}
                                        className="w-full bg-[#173A59] min-h-[4px]"
                                      />
                                    )}
                                  </div>
                                ) : (
                                  <div className="w-full h-1 rounded-full bg-slate-200" />
                                )}
                              </div>
                            </button>
                            <span className="text-[11px] font-medium text-slate-500 whitespace-nowrap">
                              {bucket.label}
                            </span>
                          </div>
                        );
                      })}
                    </div>
                  </div>

                  {/* Interactive Hover/Focus Bucket Readout Tooltip */}
                  {selectedBucket && (
                    <div
                      aria-live="polite"
                      className="rounded-lg bg-[#0F2740] text-slate-100 px-4 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs"
                    >
                      <div className="min-w-0">
                        <span className="font-semibold text-white">
                          {selectedBucket.rangeLabel}
                        </span>
                        <span className="mx-2 text-slate-400" aria-hidden="true">
                          ·
                        </span>
                        <span className="font-mono tabular-nums text-[#5EEAD4]">
                          {selectedBucket.total} total
                        </span>
                      </div>
                      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-slate-200 tabular-nums">
                        <span className="inline-flex items-center gap-1.5">
                          <span className="w-2.5 h-2.5 rounded-xs bg-[#0F9488]" aria-hidden="true" />
                          <span>{selectedBucket.fieldCount} Field</span>
                        </span>
                        <span className="inline-flex items-center gap-1.5">
                          <span className="w-2.5 h-2.5 rounded-xs bg-[#5B7FA3]" aria-hidden="true" />
                          <span>{selectedBucket.demoCount} DEMO</span>
                        </span>
                        <span className="text-slate-300">
                          {selectedBucket.criticalHighCount} Critical/High
                        </span>
                      </div>
                    </div>
                  )}

                  {/* Honest Out-of-Window Disclosure (Never Clamped) */}
                  {(timeSeries.outsideWindowCount > 0 ||
                    timeSeries.invalidTimestampCount > 0 ||
                    timeSeries.futureTimestampCount > 0) && (
                    <div className="rounded-lg bg-amber-50/80 border border-amber-200/80 px-3.5 py-2.5 text-xs text-amber-950 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                      <span className="flex items-start gap-2">
                        <Info className="w-4 h-4 text-amber-700 shrink-0 mt-0.5" aria-hidden="true" />
                        <span className="tabular-nums">
                          {timeSeries.outsideWindowCount > 0 && (
                            <>
                              <strong>{timeSeries.outsideWindowCount}</strong> older record
                              {timeSeries.outsideWindowCount === 1 ? ' falls' : 's fall'} before
                              this {timeWindow === '24h' ? '24-hour' : '7-day'} window and{' '}
                              {timeSeries.outsideWindowCount === 1 ? 'is' : 'are'} excluded rather
                              than clamped.
                            </>
                          )}
                          {timeSeries.invalidTimestampCount > 0 &&
                            ` ${timeSeries.invalidTimestampCount} record(s) had invalid timestamps.`}
                          {timeSeries.futureTimestampCount > 0 &&
                            ` ${timeSeries.futureTimestampCount} record(s) had future timestamps.`}
                        </span>
                      </span>
                      {timeWindow !== 'all_time' && timeSeries.outsideWindowCount > 0 && (
                        <button
                          type="button"
                          onClick={() => {
                            setTimeWindow('all_time');
                            setActiveBucketId(null);
                          }}
                          className="font-semibold text-[#0F9488] hover:text-[#0D7F75] whitespace-nowrap shrink-0 cursor-pointer self-start sm:self-center"
                        >
                          View All Time →
                        </button>
                      )}
                    </div>
                  )}
                </div>
              ) : (
                <div className="py-10 text-center text-xs text-slate-500">
                  No valid incident timestamps found in the selected scope.
                </div>
              )}

              {/* Chart Legend */}
              <div className="flex flex-wrap items-center justify-between gap-2 pt-1 text-[11px] text-slate-500">
                <div className="flex items-center gap-4">
                  <span className="inline-flex items-center gap-1.5">
                    <span className="w-2.5 h-2.5 rounded-xs bg-[#0F9488]" aria-hidden="true" />
                    <span>Submitted Field Reports</span>
                  </span>
                  <span className="inline-flex items-center gap-1.5">
                    <span className="w-2.5 h-2.5 rounded-xs bg-[#173A59]" aria-hidden="true" />
                    <span>Synthetic DEMO</span>
                  </span>
                </div>
                <span>Hover or focus any bar to inspect exact counts</span>
              </div>
            </section>

            {/* Right: DEMO vs Field Report Origin Breakdown */}
            <section
              aria-label="DEMO versus Field Report breakdown"
              className="xl:col-span-4 bg-white border border-slate-200/90 rounded-xl p-5 flex flex-col justify-between gap-5"
            >
              <div className="space-y-4">
                <div className="border-b border-slate-100 pb-3">
                  <h3 className="text-base font-bold text-[#0F2740]">
                    DEMO vs. Field Reports
                  </h3>
                  <p className="text-xs text-slate-500 mt-0.5">
                    Data provenance split across active scope
                  </p>
                </div>

                {/* Proportional Bar */}
                <div className="space-y-2">
                  <div className="flex items-center justify-between text-xs font-mono tabular-nums">
                    <span className="font-semibold text-[#0F766E]">
                      Field {fieldSharePct}%
                    </span>
                    <span className="font-semibold text-[#173A59]">
                      DEMO {100 - fieldSharePct}%
                    </span>
                  </div>
                  <div className="h-3 w-full rounded-full bg-slate-100 overflow-hidden flex">
                    <div
                      className="h-full bg-[#0F9488] transition-all duration-300"
                      style={{ width: `${fieldSharePct}%` }}
                    />
                    <div
                      className="h-full bg-[#173A59] transition-all duration-300"
                      style={{ width: `${100 - fieldSharePct}%` }}
                    />
                  </div>
                </div>

                {/* Comparison Breakdown Rows */}
                <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-1 gap-3">
                  <div className="rounded-lg bg-[#F0FDFA] border border-[#0F9488]/25 p-3.5 space-y-1.5">
                    <div className="flex items-center justify-between">
                      <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#0F766E]">
                        <Radio className="w-3.5 h-3.5" aria-hidden="true" />
                        <span>Submitted Field Reports</span>
                      </span>
                      <span className="text-lg font-bold font-mono text-[#0F2740] tabular-nums">
                        {stats.fieldCount}
                      </span>
                    </div>
                    <p className="text-[11px] text-slate-600 tabular-nums">
                      {stats.fieldPhotoCount} with photo · {stats.fieldAiCount} Gemini analyzed
                    </p>
                  </div>

                  <div className="rounded-lg bg-[#F8FAFC] border border-slate-200/90 p-3.5 space-y-1.5">
                    <div className="flex items-center justify-between">
                      <span className="text-xs font-semibold text-[#173A59]">
                        Synthetic DEMO Baseline
                      </span>
                      <span className="text-lg font-bold font-mono text-[#0F2740] tabular-nums">
                        {stats.demoCount}
                      </span>
                    </div>
                    <p className="text-[11px] text-slate-600 tabular-nums">
                      {stats.demoPhotoCount} with photo · {stats.demoAiCount} Gemini analyzed
                    </p>
                  </div>
                </div>
              </div>

              <p className="text-[11px] text-slate-500 leading-relaxed border-t border-slate-100 pt-3">
                DEMO entries are clearly labeled synthetic training records and remain separated
                from user-submitted Field Reports across all charts and tables.
              </p>
            </section>
          </div>

          {/* 3-Column Breakdown: Severity, Human Review Status, Duplicate Assessment Summary */}
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
            {/* Severity Distribution */}
            <section
              aria-label="Severity distribution"
              className="bg-white border border-slate-200/90 rounded-xl p-5 space-y-4"
            >
              <div className="border-b border-slate-100 pb-3">
                <h3 className="text-base font-bold text-[#0F2740]">Severity Distribution</h3>
                <p className="text-xs text-slate-500 mt-0.5">
                  Across {stats.total} record{stats.total === 1 ? '' : 's'}
                </p>
              </div>
              <div className="space-y-3">
                {SEVERITY_CONFIG.map(({ key, label }) => {
                  const count = stats.severityCounts[key];
                  const pct = Math.round((count / stats.denom) * 100);
                  return (
                    <div key={key} className="space-y-1">
                      <div className="flex justify-between text-xs">
                        <span className="font-semibold text-[#0F2740]">{label}</span>
                        <span className="font-mono tabular-nums text-slate-600">
                          {count} <span className="text-slate-400">({pct}%)</span>
                        </span>
                      </div>
                      <div className="h-2 bg-slate-100 rounded-full overflow-hidden">
                        <div
                          className="h-full rounded-full transition-all duration-300"
                          style={{ width: `${pct}%`, backgroundColor: getSeverityColor(key) }}
                        />
                      </div>
                    </div>
                  );
                })}
              </div>
            </section>

            {/* Human Review Status Breakdown */}
            <section
              aria-label="Human review status breakdown"
              className="bg-white border border-slate-200/90 rounded-xl p-5 space-y-4"
            >
              <div className="border-b border-slate-100 pb-3">
                <h3 className="text-base font-bold text-[#0F2740]">Human Review Status</h3>
                <p className="text-xs text-slate-500 mt-0.5">
                  Operator verification pipeline progress
                </p>
              </div>
              <div className="space-y-3">
                {STATUS_CONFIG.map(({ key, label }) => {
                  const count = stats.statusCounts[key];
                  const pct = Math.round((count / stats.denom) * 100);
                  return (
                    <div key={key} className="space-y-1">
                      <div className="flex justify-between text-xs">
                        <span className="font-semibold text-[#0F2740]">{label}</span>
                        <span className="font-mono tabular-nums text-slate-600">
                          {count} <span className="text-slate-400">({pct}%)</span>
                        </span>
                      </div>
                      <div className="h-2 bg-slate-100 rounded-full overflow-hidden">
                        <div
                          className="h-full rounded-full transition-all duration-300"
                          style={{ width: `${pct}%`, backgroundColor: getReviewStatusColor(key) }}
                        />
                      </div>
                    </div>
                  );
                })}
              </div>
            </section>

            {/* Duplicate Assessment Summary */}
            <section
              aria-label="Duplicate assessment summary"
              className="bg-white border border-slate-200/90 rounded-xl p-5 space-y-4 flex flex-col justify-between"
            >
              <div className="space-y-4">
                <div className="border-b border-slate-100 pb-3 flex items-center justify-between gap-2">
                  <div>
                    <h3 className="text-base font-bold text-[#0F2740]">
                      Duplicate Assessment
                    </h3>
                    <p className="text-xs text-slate-500 mt-0.5">
                      Automated screening &amp; human resolution
                    </p>
                  </div>
                  <GitCompareArrows className="w-4 h-4 text-[#0F9488] shrink-0" aria-hidden="true" />
                </div>

                <div className="space-y-3">
                  {DUPLICATE_CONFIG.map(({ key, label, barColor }) => {
                    const count = stats.duplicateCounts[key];
                    const pct = Math.round((count / stats.denom) * 100);
                    return (
                      <div key={key} className="space-y-1">
                        <div className="flex justify-between text-xs">
                          <span className="font-semibold text-[#0F2740]">{label}</span>
                          <span className="font-mono tabular-nums text-slate-600">
                            {count} <span className="text-slate-400">({pct}%)</span>
                          </span>
                        </div>
                        <div className="h-2 bg-slate-100 rounded-full overflow-hidden">
                          <div
                            className="h-full rounded-full transition-all duration-300"
                            style={{ width: `${pct}%`, backgroundColor: barColor }}
                          />
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>

              {stats.flaggedDuplicates.length > 0 ? (
                <div className="pt-3 border-t border-slate-100 space-y-1.5">
                  <span className="text-[11px] font-semibold text-amber-800 block">
                    Awaiting Duplicate Review ({stats.flaggedDuplicates.length}):
                  </span>
                  <div className="flex flex-wrap gap-1.5">
                    {stats.flaggedDuplicates.map((inc) => (
                      <button
                        key={inc.id}
                        type="button"
                        onClick={() => onSelectIncident(inc.id)}
                        className="inline-flex items-center gap-1 px-2 py-1 rounded bg-amber-50 hover:bg-amber-100 text-xs font-mono font-semibold text-amber-900 transition-colors cursor-pointer"
                      >
                        <span>{inc.id}</span>
                        <ArrowUpRight className="w-3 h-3" aria-hidden="true" />
                      </button>
                    ))}
                  </div>
                </div>
              ) : (
                <div className="pt-3 border-t border-slate-100 flex items-center gap-1.5 text-xs text-slate-500">
                  <ShieldCheck className="w-3.5 h-3.5 text-[#15803D] shrink-0" aria-hidden="true" />
                  <span>No unresolved possible duplicate flags in scope.</span>
                </div>
              )}
            </section>
          </div>

          {/* Category & Sector Breakdown Tables */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            <section
              aria-label="Reports by hazard category"
              className="bg-white border border-slate-200/90 rounded-xl overflow-hidden"
            >
              <div className="px-5 py-4 border-b border-slate-200/80">
                <h3 className="text-base font-bold text-[#0F2740]">
                  Reports by Hazard Category
                </h3>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse text-sm">
                  <thead>
                    <tr className="border-b border-slate-200/80 bg-[#F8FAFC] text-xs font-semibold text-slate-500">
                      <th className="py-2.5 px-5">Category</th>
                      <th className="py-2.5 px-3 text-right">Field / DEMO</th>
                      <th className="py-2.5 px-3 text-right">Total</th>
                      <th className="py-2.5 px-5 text-right">Share</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {stats.categories.map(([cat, data]) => (
                      <tr key={cat} className="hover:bg-[#F8FAFC]">
                        <td className="py-3 px-5 font-semibold text-[#0F2740]">{cat}</td>
                        <td className="py-3 px-3 text-right text-xs font-mono tabular-nums text-slate-500">
                          {data.field} / {data.demo}
                        </td>
                        <td className="py-3 px-3 text-right font-mono font-semibold tabular-nums text-[#0F2740]">
                          {data.total}
                        </td>
                        <td className="py-3 px-5 text-right font-mono tabular-nums text-slate-500">
                          {Math.round((data.total / stats.denom) * 100)}%
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>

            <section
              aria-label="Reports by operational sector"
              className="bg-white border border-slate-200/90 rounded-xl overflow-hidden"
            >
              <div className="px-5 py-4 border-b border-slate-200/80">
                <h3 className="text-base font-bold text-[#0F2740]">Reports by Sector</h3>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse text-sm">
                  <thead>
                    <tr className="border-b border-slate-200/80 bg-[#F8FAFC] text-xs font-semibold text-slate-500">
                      <th className="py-2.5 px-5">Sector</th>
                      <th className="py-2.5 px-3 text-right">Priority</th>
                      <th className="py-2.5 px-3 text-right">Total</th>
                      <th className="py-2.5 px-5 text-right">Latest Record</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {stats.sectors.map(([sec, data]) => (
                      <tr key={sec} className="hover:bg-[#F8FAFC]">
                        <td className="py-3 px-5 font-semibold text-[#0F2740]">{sec}</td>
                        <td className="py-3 px-3 text-right font-mono tabular-nums text-xs text-[#B91C1C]">
                          {data.priority}
                        </td>
                        <td className="py-3 px-3 text-right font-mono font-semibold tabular-nums text-[#0F2740]">
                          {data.total}
                        </td>
                        <td className="py-3 px-5 text-right text-xs">
                          {data.latest ? (
                            <button
                              type="button"
                              onClick={() => onSelectIncident(data.latest!.id)}
                              className="inline-flex items-center gap-1 font-mono font-semibold text-[#0F9488] hover:text-[#0D7F75] cursor-pointer"
                            >
                              <span>{data.latest.id}</span>
                              <ArrowUpRight className="w-3 h-3" aria-hidden="true" />
                            </button>
                          ) : (
                            '—'
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>
          </div>
        </>
      )}
    </div>
  );
}
