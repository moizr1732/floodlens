import { ArrowRight, CheckCircle2, Clock, FileWarning, Layers } from 'lucide-react';
import {
  formatRelativeTime,
  ReviewStatusIndicator,
  SeverityIndicator,
} from '../components/SeverityIndicator.tsx';
import type { NavRoute } from '../components/Layout.tsx';
import type { HealthStatus, Incident, SeverityLevel } from '../types/incident.ts';

interface OverviewPageProps {
  incidents: Incident[];
  health: HealthStatus | null;
  onSelectIncident: (id: string) => void;
  onNavigate: (route: NavRoute) => void;
  onFilterQueue: (severity?: SeverityLevel | 'all', status?: string) => void;
}

export function OverviewPage({
  incidents,
  health,
  onSelectIncident,
  onNavigate,
  onFilterQueue,
}: OverviewPageProps) {
  const activeIncidents = incidents.filter((i) => i.reviewStatus !== 'dismissed');
  const criticalCount = activeIncidents.filter((i) => i.severity === 'critical').length;
  const highCount = activeIncidents.filter((i) => i.severity === 'high').length;
  const pendingReviewCount = incidents.filter(
    (i) => i.reviewStatus === 'unverified' || i.reviewStatus === 'in_review'
  ).length;
  const verifiedCount = incidents.filter((i) => i.reviewStatus === 'verified').length;

  const recentIncidents = [...incidents]
    .sort((a, b) => new Date(b.reportedAt).getTime() - new Date(a.reportedAt).getTime())
    .slice(0, 6);

  const recentActivity = incidents
    .flatMap((inc) =>
      inc.auditLog.map((entry) => ({
        ...entry,
        incidentId: inc.id,
        incidentTitle: inc.title,
        isDemo: inc.isDemo,
      }))
    )
    .sort((a, b) => new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime())
    .slice(0, 7);

  return (
    <div className="space-y-6">
      {/* Synthetic Data Transparency Banner */}
      <div className="bg-white border border-slate-200 rounded-lg px-4 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="text-sm text-slate-700">
          <span className="font-semibold text-[#0F2740]">DEMO Workspace Notice:</span>{' '}
          Preloaded incidents are synthetic training records labeled{' '}
          <span className="font-mono text-xs font-semibold text-slate-700">DEMO</span>. Submit a
          new report to test live field intake and server-side Gemini multimodal analysis.
        </div>
        <button
          type="button"
          onClick={() => onNavigate('live-map')}
          className="inline-flex items-center gap-1.5 text-sm font-medium text-[#0F9488] hover:text-[#0D7F75] whitespace-nowrap shrink-0 cursor-pointer"
        >
          <span>Open Live Map</span>
          <ArrowRight className="w-4 h-4" aria-hidden="true" />
        </button>
      </div>

      {/* 4-Column KPI Strip */}
      <section aria-label="Incident summary metrics" className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
        <button
          type="button"
          onClick={() => onFilterQueue('all', 'all')}
          className="text-left bg-white border border-slate-200 hover:border-slate-300 rounded-lg p-5 transition-colors cursor-pointer"
        >
          <div className="flex items-center justify-between text-xs font-medium text-slate-500">
            <span>Active Incidents</span>
            <Layers className="w-4 h-4 text-slate-400" aria-hidden="true" />
          </div>
          <div className="mt-2 text-3xl font-bold text-[#0F2740] tabular-nums">
            {activeIncidents.length}
          </div>
          <p className="mt-1 text-xs text-slate-500 tabular-nums">
            {incidents.length} total records including dismissed
          </p>
        </button>

        <button
          type="button"
          onClick={() => onFilterQueue('critical', 'all')}
          className="text-left bg-white border border-slate-200 hover:border-red-300 rounded-lg p-5 transition-colors cursor-pointer"
        >
          <div className="flex items-center justify-between text-xs font-medium text-slate-500">
            <span>Critical &amp; High Severity</span>
            <FileWarning className="w-4 h-4 text-red-600" aria-hidden="true" />
          </div>
          <div className="mt-2 text-3xl font-bold text-red-700 tabular-nums">
            {criticalCount + highCount}
          </div>
          <p className="mt-1 text-xs text-slate-500 tabular-nums">
            {criticalCount} critical · {highCount} high priority
          </p>
        </button>

        <button
          type="button"
          onClick={() => onNavigate('review')}
          className="text-left bg-white border border-slate-200 hover:border-teal-300 rounded-lg p-5 transition-colors cursor-pointer"
        >
          <div className="flex items-center justify-between text-xs font-medium text-slate-500">
            <span>Pending Human Review</span>
            <Clock className="w-4 h-4 text-[#0F9488]" aria-hidden="true" />
          </div>
          <div className="mt-2 text-3xl font-bold text-[#0F2740] tabular-nums">
            {pendingReviewCount}
          </div>
          <p className="mt-1 text-xs text-slate-500">
            Unverified or actively under review
          </p>
        </button>

        <button
          type="button"
          onClick={() => onFilterQueue('all', 'verified')}
          className="text-left bg-white border border-slate-200 hover:border-emerald-300 rounded-lg p-5 transition-colors cursor-pointer"
        >
          <div className="flex items-center justify-between text-xs font-medium text-slate-500">
            <span>Verified Incidents</span>
            <CheckCircle2 className="w-4 h-4 text-emerald-700" aria-hidden="true" />
          </div>
          <div className="mt-2 text-3xl font-bold text-emerald-800 tabular-nums">
            {verifiedCount}
          </div>
          <p className="mt-1 text-xs text-slate-500">
            Human-corroborated operational records
          </p>
        </button>
      </section>

      {/* Main Content Split */}
      <div className="grid grid-cols-1 xl:grid-cols-3 gap-6 items-start">
        {/* Recent Incidents Table */}
        <section className="xl:col-span-2 bg-white border border-slate-200 rounded-lg overflow-hidden">
          <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between gap-4">
            <div>
              <h2 className="text-base font-semibold text-[#0F2740]">Recent Incidents</h2>
              <p className="text-xs text-slate-500 mt-0.5">
                Latest field intake and synthetic demonstration reports
              </p>
            </div>
            <button
              type="button"
              onClick={() => onNavigate('queue')}
              className="text-sm font-medium text-[#0F9488] hover:text-[#0D7F75] whitespace-nowrap cursor-pointer"
            >
              View full queue
            </button>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50/80 text-xs font-medium text-slate-500">
                  <th className="py-2.5 px-5">Incident</th>
                  <th className="py-2.5 px-3">Severity</th>
                  <th className="py-2.5 px-3">Verification</th>
                  <th className="py-2.5 px-5 text-right">Reported</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 text-sm">
                {recentIncidents.map((inc) => (
                  <tr
                    key={inc.id}
                    onClick={() => onSelectIncident(inc.id)}
                    className="hover:bg-slate-50 transition-colors cursor-pointer"
                  >
                    <td className="py-3 px-5">
                      <div className="font-medium text-[#0F2740] line-clamp-1">{inc.title}</div>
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
                      </div>
                    </td>
                    <td className="py-3 px-3 align-middle">
                      <SeverityIndicator severity={inc.severity} />
                    </td>
                    <td className="py-3 px-3 align-middle">
                      <ReviewStatusIndicator status={inc.reviewStatus} />
                    </td>
                    <td className="py-3 px-5 text-right text-xs text-slate-500 tabular-nums whitespace-nowrap align-middle">
                      {formatRelativeTime(inc.reportedAt)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>

        {/* Right Column: Recent Activity & Platform Architecture Readiness */}
        <div className="space-y-6">
          <section className="bg-white border border-slate-200 rounded-lg">
            <div className="px-5 py-4 border-b border-slate-200">
              <h2 className="text-base font-semibold text-[#0F2740]">Recent Activity</h2>
              <p className="text-xs text-slate-500 mt-0.5">
                Chronological intake, analysis, and review events
              </p>
            </div>
            <ul className="divide-y divide-slate-100">
              {recentActivity.map((item) => (
                <li key={item.id}>
                  <button
                    type="button"
                    onClick={() => onSelectIncident(item.incidentId)}
                    className="w-full text-left px-5 py-3 hover:bg-slate-50 transition-colors cursor-pointer"
                  >
                    <div className="flex items-center justify-between gap-2 text-xs text-slate-500">
                      <span className="font-mono font-medium text-slate-700">
                        {item.incidentId}
                        {item.isDemo ? ' · DEMO' : ''}
                      </span>
                      <span className="tabular-nums">{formatRelativeTime(item.timestamp)}</span>
                    </div>
                    <p className="mt-1 text-sm font-medium text-[#0F2740]">{item.action}</p>
                    <p className="mt-0.5 text-xs text-slate-500 truncate">
                      {item.actor} — {item.incidentTitle}
                    </p>
                  </button>
                </li>
              ))}
            </ul>
          </section>

          <section className="bg-white border border-slate-200 rounded-lg">
            <div className="px-5 py-4 border-b border-slate-200">
              <h2 className="text-base font-semibold text-[#0F2740]">Platform Architecture</h2>
              <p className="text-xs text-slate-500 mt-0.5">
                Server-side capability status and integration adapters
              </p>
            </div>
            <dl className="divide-y divide-slate-100 text-sm">
              <div className="px-5 py-3 flex items-center justify-between gap-3">
                <dt className="font-medium text-[#0F2740]">Gemini Multimodal API</dt>
                <dd className="text-xs text-slate-600 text-right">
                  {health?.integrations.gemini.mode ?? 'Checking server status...'}
                </dd>
              </div>
              <div className="px-5 py-3 flex items-center justify-between gap-3">
                <dt className="font-medium text-[#0F2740]">Firestore Persistence</dt>
                <dd className="text-xs text-slate-600 text-right">
                  {health?.integrations.firestore.mode ?? 'Adapter prepared'}
                </dd>
              </div>
              <div className="px-5 py-3 flex items-center justify-between gap-3">
                <dt className="font-medium text-[#0F2740]">Evidence Storage</dt>
                <dd className="text-xs text-slate-600 text-right">
                  {health?.integrations.storage.mode ?? 'Adapter prepared'}
                </dd>
              </div>
              <div className="px-5 py-3 flex items-center justify-between gap-3">
                <dt className="font-medium text-[#0F2740]">Google Maps Platform</dt>
                <dd className="text-xs text-slate-600 text-right">
                  {health?.integrations.googleMaps.mode ?? 'Basin grid active'}
                </dd>
              </div>
            </dl>
          </section>
        </div>
      </div>
    </div>
  );
}
