import { useMemo } from 'react';
import type { Incident, ReviewStatus, SeverityLevel } from '../types/incident.ts';

interface AnalyticsPageProps {
  incidents: Incident[];
  onSelectIncident: (id: string) => void;
}

const SEVERITY_CONFIG: Array<{ key: SeverityLevel; label: string; barColor: string }> = [
  { key: 'critical', label: 'Critical', barColor: '#DC2626' },
  { key: 'high', label: 'High', barColor: '#EA580C' },
  { key: 'medium', label: 'Medium', barColor: '#D97706' },
  { key: 'low', label: 'Low', barColor: '#475569' },
];

const STATUS_CONFIG: Array<{ key: ReviewStatus; label: string; barColor: string }> = [
  { key: 'verified', label: 'Verified', barColor: '#16A34A' },
  { key: 'in_review', label: 'In Review', barColor: '#0F9488' },
  { key: 'unverified', label: 'Unverified', barColor: '#64748B' },
  { key: 'dismissed', label: 'Dismissed', barColor: '#94A3B8' },
];

export function AnalyticsPage({ incidents, onSelectIncident }: AnalyticsPageProps) {
  const total = incidents.length || 1;

  const demoCount = incidents.filter((i) => i.isDemo).length;
  const userSubmittedCount = incidents.length - demoCount;
  const analyzedCount = incidents.filter((i) => i.aiAnalysis !== null).length;
  const withPhotoCount = incidents.filter((i) => Boolean(i.evidenceImageUrl)).length;

  const categoryCounts = useMemo(() => {
    const map = new Map<string, number>();
    for (const inc of incidents) {
      map.set(inc.category, (map.get(inc.category) ?? 0) + 1);
    }
    return Array.from(map.entries()).sort((a, b) => b[1] - a[1]);
  }, [incidents]);

  const sectorCounts = useMemo(() => {
    const map = new Map<string, number>();
    for (const inc of incidents) {
      map.set(inc.sector, (map.get(inc.sector) ?? 0) + 1);
    }
    return Array.from(map.entries()).sort((a, b) => b[1] - a[1]);
  }, [incidents]);

  // Group incidents into 6 hourly intake buckets relative to current time
  const hourlyBuckets = useMemo(() => {
    const now = Date.now();
    const buckets = [
      { label: '5h ago', count: 0 },
      { label: '4h ago', count: 0 },
      { label: '3h ago', count: 0 },
      { label: '2h ago', count: 0 },
      { label: '1h ago', count: 0 },
      { label: 'Last 1h', count: 0 },
    ];
    for (const inc of incidents) {
      const hoursAgo = Math.floor((now - new Date(inc.reportedAt).getTime()) / 3_600_000);
      const clamped = Math.max(0, Math.min(5, hoursAgo));
      const idx = 5 - clamped;
      buckets[idx].count += 1;
    }
    return buckets;
  }, [incidents]);

  const maxBucket = Math.max(1, ...hourlyBuckets.map((b) => b.count));

  return (
    <div className="space-y-6">
      {/* Dataset Composition Strip */}
      <section className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
        <div className="bg-white border border-slate-200 rounded-lg p-5">
          <span className="text-xs font-medium text-slate-500">Total Records Analyzed</span>
          <div className="mt-2 text-3xl font-bold text-[#0F2740] tabular-nums">
            {incidents.length}
          </div>
          <p className="mt-1 text-xs text-slate-500 tabular-nums">
            {demoCount} DEMO · {userSubmittedCount} submitted
          </p>
        </div>

        <div className="bg-white border border-slate-200 rounded-lg p-5">
          <span className="text-xs font-medium text-slate-500">Photo Evidence Coverage</span>
          <div className="mt-2 text-3xl font-bold text-[#0F2740] tabular-nums">
            {Math.round((withPhotoCount / total) * 100)}%
          </div>
          <p className="mt-1 text-xs text-slate-500 tabular-nums">
            {withPhotoCount} of {incidents.length} include imagery
          </p>
        </div>

        <div className="bg-white border border-slate-200 rounded-lg p-5">
          <span className="text-xs font-medium text-slate-500">Gemini Analyzed</span>
          <div className="mt-2 text-3xl font-bold text-[#0F9488] tabular-nums">
            {analyzedCount}
          </div>
          <p className="mt-1 text-xs text-slate-500 tabular-nums">
            Live server-side model evaluations
          </p>
        </div>

        <div className="bg-white border border-slate-200 rounded-lg p-5">
          <span className="text-xs font-medium text-slate-500">Verification Completion</span>
          <div className="mt-2 text-3xl font-bold text-[#0F2740] tabular-nums">
            {Math.round(
              (incidents.filter((i) => i.reviewStatus === 'verified' || i.reviewStatus === 'dismissed').length /
                total) *
                100
            )}
            %
          </div>
          <p className="mt-1 text-xs text-slate-500">
            Reviewed to terminal status
          </p>
        </div>
      </section>

      {/* Hourly Intake Trend + Severity Breakdown */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <section className="bg-white border border-slate-200 rounded-lg p-5 space-y-4">
          <div className="border-b border-slate-100 pb-3">
            <h2 className="text-base font-semibold text-[#0F2740]">
              Incident Intake Trend (6-Hour Window)
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Live count computed directly from current dataset timestamps
            </p>
          </div>

          <div className="pt-2">
            <svg viewBox="0 0 520 200" className="w-full h-48" role="img" aria-label="6-hour incident intake bar chart">
              {/* Baseline & midlines */}
              <line x1="32" y1="20" x2="500" y2="20" stroke="#F1F5F9" strokeWidth="1" />
              <line x1="32" y1="85" x2="500" y2="85" stroke="#F1F5F9" strokeWidth="1" />
              <line x1="32" y1="150" x2="500" y2="150" stroke="#CBD5E1" strokeWidth="1" />

              {hourlyBuckets.map((bucket, idx) => {
                const barWidth = 44;
                const gap = 30;
                const x = 52 + idx * (barWidth + gap);
                const height = Math.max(4, Math.round((bucket.count / maxBucket) * 118));
                const y = 150 - height;
                return (
                  <g key={bucket.label}>
                    <rect
                      x={x}
                      y={y}
                      width={barWidth}
                      height={height}
                      rx={4}
                      fill={bucket.count > 0 ? '#0F9488' : '#E2E8F0'}
                    />
                    <text
                      x={x + barWidth / 2}
                      y={y - 6}
                      textAnchor="middle"
                      fontSize="11"
                      fontFamily="JetBrains Mono, monospace"
                      fill="#0F2740"
                    >
                      {bucket.count}
                    </text>
                    <text
                      x={x + barWidth / 2}
                      y={172}
                      textAnchor="middle"
                      fontSize="11"
                      fontFamily="Public Sans, sans-serif"
                      fill="#64748B"
                    >
                      {bucket.label}
                    </text>
                  </g>
                );
              })}
            </svg>
          </div>
        </section>

        <section className="bg-white border border-slate-200 rounded-lg p-5 space-y-5">
          <div className="border-b border-slate-100 pb-3">
            <h2 className="text-base font-semibold text-[#0F2740]">
              Severity &amp; Verification Distribution
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Proportion across all active and archived records
            </p>
          </div>

          <div className="space-y-3">
            <h3 className="text-xs font-semibold text-slate-500">By Severity</h3>
            {SEVERITY_CONFIG.map(({ key, label, barColor }) => {
              const count = incidents.filter((i) => i.severity === key).length;
              const pct = Math.round((count / total) * 100);
              return (
                <div key={key} className="space-y-1">
                  <div className="flex justify-between text-xs">
                    <span className="font-medium text-[#0F2740]">{label}</span>
                    <span className="font-mono tabular-nums text-slate-600">
                      {count} ({pct}%)
                    </span>
                  </div>
                  <div className="h-2 bg-slate-100 rounded overflow-hidden">
                    <div
                      className="h-full rounded transition-all duration-300"
                      style={{ width: `${pct}%`, backgroundColor: barColor }}
                    />
                  </div>
                </div>
              );
            })}
          </div>

          <div className="space-y-3 pt-2 border-t border-slate-100">
            <h3 className="text-xs font-semibold text-slate-500">By Verification Status</h3>
            {STATUS_CONFIG.map(({ key, label, barColor }) => {
              const count = incidents.filter((i) => i.reviewStatus === key).length;
              const pct = Math.round((count / total) * 100);
              return (
                <div key={key} className="space-y-1">
                  <div className="flex justify-between text-xs">
                    <span className="font-medium text-[#0F2740]">{label}</span>
                    <span className="font-mono tabular-nums text-slate-600">
                      {count} ({pct}%)
                    </span>
                  </div>
                  <div className="h-2 bg-slate-100 rounded overflow-hidden">
                    <div
                      className="h-full rounded transition-all duration-300"
                      style={{ width: `${pct}%`, backgroundColor: barColor }}
                    />
                  </div>
                </div>
              );
            })}
          </div>
        </section>
      </div>

      {/* Category & Sector Breakdown Tables */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <section className="bg-white border border-slate-200 rounded-lg overflow-hidden">
          <div className="px-5 py-4 border-b border-slate-200">
            <h2 className="text-base font-semibold text-[#0F2740]">Reports by Hazard Category</h2>
          </div>
          <table className="w-full text-left border-collapse text-sm">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50 text-xs font-medium text-slate-500">
                <th className="py-2.5 px-5">Category</th>
                <th className="py-2.5 px-5 text-right">Incidents</th>
                <th className="py-2.5 px-5 text-right">Share</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {categoryCounts.map(([cat, count]) => (
                <tr key={cat}>
                  <td className="py-3 px-5 font-medium text-[#0F2740]">{cat}</td>
                  <td className="py-3 px-5 text-right font-mono tabular-nums text-slate-700">
                    {count}
                  </td>
                  <td className="py-3 px-5 text-right font-mono tabular-nums text-slate-500">
                    {Math.round((count / total) * 100)}%
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>

        <section className="bg-white border border-slate-200 rounded-lg overflow-hidden">
          <div className="px-5 py-4 border-b border-slate-200">
            <h2 className="text-base font-semibold text-[#0F2740]">Reports by Sector</h2>
          </div>
          <table className="w-full text-left border-collapse text-sm">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50 text-xs font-medium text-slate-500">
                <th className="py-2.5 px-5">Sector</th>
                <th className="py-2.5 px-5 text-right">Incidents</th>
                <th className="py-2.5 px-5 text-right">Latest Record</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {sectorCounts.map(([sec, count]) => {
                const latest = incidents.find((i) => i.sector === sec);
                return (
                  <tr key={sec}>
                    <td className="py-3 px-5 font-medium text-[#0F2740]">{sec}</td>
                    <td className="py-3 px-5 text-right font-mono tabular-nums text-slate-700">
                      {count}
                    </td>
                    <td className="py-3 px-5 text-right text-xs">
                      {latest ? (
                        <button
                          type="button"
                          onClick={() => onSelectIncident(latest.id)}
                          className="font-mono text-[#0F9488] hover:underline cursor-pointer"
                        >
                          {latest.id}
                        </button>
                      ) : (
                        '—'
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </section>
      </div>
    </div>
  );
}
