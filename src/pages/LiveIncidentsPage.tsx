import { useMemo, useState } from 'react';
import { ArrowUpRight, ClipboardCheck, Crosshair, MapPin, ZoomIn, ZoomOut } from 'lucide-react';
import { EvidenceImage } from '../components/EvidenceImage.tsx';
import {
  formatRelativeTime,
  getSeverityColor,
  ReviewStatusIndicator,
  SeverityIndicator,
} from '../components/SeverityIndicator.tsx';
import type { Incident, SeverityLevel } from '../types/incident.ts';

interface LiveIncidentsPageProps {
  incidents: Incident[];
  onSelectIncident: (id: string) => void;
  onReviewIncident: (id: string) => void;
}

const BOUNDS = {
  minLat: 45.498,
  maxLat: 45.54,
  minLon: -122.692,
  maxLon: -122.642,
};

function projectToPercent(lat: number, lon: number) {
  const clampedLat = Math.max(BOUNDS.minLat, Math.min(BOUNDS.maxLat, lat));
  const clampedLon = Math.max(BOUNDS.minLon, Math.min(BOUNDS.maxLon, lon));
  const x = ((clampedLon - BOUNDS.minLon) / (BOUNDS.maxLon - BOUNDS.minLon)) * 100;
  const y = (1 - (clampedLat - BOUNDS.minLat) / (BOUNDS.maxLat - BOUNDS.minLat)) * 100;
  return { x, y };
}

export function LiveIncidentsPage({
  incidents,
  onSelectIncident,
  onReviewIncident,
}: LiveIncidentsPageProps) {
  const [severityFilter, setSeverityFilter] = useState<SeverityLevel | 'all'>('all');
  const [hideDismissed, setHideDismissed] = useState(true);
  const [zoom, setZoom] = useState(1);

  const visibleIncidents = useMemo(() => {
    return incidents.filter((inc) => {
      if (hideDismissed && inc.reviewStatus === 'dismissed') return false;
      if (severityFilter !== 'all' && inc.severity !== severityFilter) return false;
      return true;
    });
  }, [incidents, severityFilter, hideDismissed]);

  const [selectedId, setSelectedId] = useState<string | null>(
    visibleIncidents[0]?.id ?? null
  );

  const selectedIncident =
    visibleIncidents.find((i) => i.id === selectedId) ?? visibleIncidents[0] ?? null;

  return (
    <div className="space-y-4">
      {/* Toolbar */}
      <div className="bg-white border border-slate-200 rounded-lg px-4 py-3 flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-xs font-medium text-slate-500 mr-1">Filter severity:</span>
          {(['all', 'critical', 'high', 'medium', 'low'] as const).map((lvl) => (
            <button
              key={lvl}
              type="button"
              onClick={() => setSeverityFilter(lvl)}
              className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap cursor-pointer ${
                severityFilter === lvl
                  ? 'bg-[#0F2740] text-white'
                  : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
              }`}
            >
              {lvl === 'all' ? 'All Severities' : lvl.charAt(0).toUpperCase() + lvl.slice(1)}
            </button>
          ))}
        </div>

        <div className="flex items-center gap-4">
          <label className="inline-flex items-center gap-2 text-xs text-slate-700 cursor-pointer">
            <input
              type="checkbox"
              checked={hideDismissed}
              onChange={(e) => setHideDismissed(e.target.checked)}
              className="rounded border-slate-300 text-[#0F9488] focus:ring-[#0F9488]"
            />
            <span>Hide dismissed</span>
          </label>
          <span className="text-xs text-slate-500 tabular-nums">
            Showing {visibleIncidents.length} marker{visibleIncidents.length === 1 ? '' : 's'}
          </span>
        </div>
      </div>

      {/* Map + Inspector Split */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6 items-stretch">
        {/* Coordinate Basin Map Viewport */}
        <div className="lg:col-span-2 bg-white border border-slate-200 rounded-lg overflow-hidden flex flex-col">
          <div className="px-4 py-3 border-b border-slate-200 flex items-center justify-between gap-3">
            <div className="flex items-center gap-2 text-xs text-slate-600">
              <MapPin className="w-4 h-4 text-[#0F9488]" aria-hidden="true" />
              <span className="font-semibold text-[#0F2740]">DEMO Basin Coordinate Grid</span>
              <span aria-hidden="true">·</span>
              <span>Prepared for Google Maps Platform integration</span>
            </div>
            <div className="flex items-center gap-1">
              <button
                type="button"
                onClick={() => setZoom((z) => Math.max(1, Number((z - 0.25).toFixed(2))))}
                disabled={zoom <= 1}
                className="p-1.5 rounded border border-slate-200 text-slate-600 hover:bg-slate-50 disabled:opacity-40 cursor-pointer"
                aria-label="Zoom out map"
              >
                <ZoomOut className="w-4 h-4" />
              </button>
              <span className="text-xs font-mono tabular-nums text-slate-600 px-2">
                {zoom.toFixed(2)}x
              </span>
              <button
                type="button"
                onClick={() => setZoom((z) => Math.min(1.75, Number((z + 0.25).toFixed(2))))}
                disabled={zoom >= 1.75}
                className="p-1.5 rounded border border-slate-200 text-slate-600 hover:bg-slate-50 disabled:opacity-40 cursor-pointer"
                aria-label="Zoom in map"
              >
                <ZoomIn className="w-4 h-4" />
              </button>
            </div>
          </div>

          <div className="relative flex-1 min-h-[460px] bg-[#EBF1F5] overflow-hidden select-none">
            <div
              className="absolute inset-0 transition-transform duration-200 origin-center"
              style={{ transform: `scale(${zoom})` }}
            >
              {/* Topographic / Hydrology SVG Canvas */}
              <svg
                viewBox="0 0 800 520"
                className="w-full h-full object-cover"
                preserveAspectRatio="none"
                aria-hidden="true"
              >
                {/* Grid lines */}
                {[100, 200, 300, 400, 500, 600, 700].map((x) => (
                  <line key={`vx-${x}`} x1={x} y1={0} x2={x} y2={520} stroke="#CBD5E1" strokeWidth="0.7" />
                ))}
                {[104, 208, 312, 416].map((y) => (
                  <line key={`hy-${y}`} x1={0} y1={y} x2={800} y2={y} stroke="#CBD5E1" strokeWidth="0.7" />
                ))}

                {/* Arterial roads */}
                <path d="M 40 160 L 760 190" stroke="#FFFFFF" strokeWidth="5" strokeLinecap="round" />
                <path d="M 190 30 L 235 490" stroke="#FFFFFF" strokeWidth="4" strokeLinecap="round" />
                <path d="M 460 20 L 510 500" stroke="#FFFFFF" strokeWidth="5" strokeLinecap="round" />
                <path d="M 70 365 L 740 330" stroke="#FFFFFF" strokeWidth="4" strokeLinecap="round" />

                {/* Main Synthetic River Channel */}
                <path
                  d="M 0 320 C 180 280, 280 210, 420 240 C 560 270, 660 390, 800 355"
                  fill="none"
                  stroke="#93C5FD"
                  strokeWidth="28"
                  strokeLinecap="round"
                  opacity="0.7"
                />
                <path
                  d="M 0 320 C 180 280, 280 210, 420 240 C 560 270, 660 390, 800 355"
                  fill="none"
                  stroke="#3B82F6"
                  strokeWidth="12"
                  strokeLinecap="round"
                  opacity="0.65"
                />

                {/* Tributary */}
                <path
                  d="M 330 0 C 345 100, 370 175, 420 240"
                  fill="none"
                  stroke="#60A5FA"
                  strokeWidth="8"
                  strokeLinecap="round"
                  opacity="0.55"
                />

                {/* Sector Labels */}
                <text x="64" y="64" fill="#475569" fontSize="12" fontFamily="Plus Jakarta Sans, sans-serif" fontWeight="600">
                  NORTH BASIN (DEMO)
                </text>
                <text x="530" y="72" fill="#475569" fontSize="12" fontFamily="Plus Jakarta Sans, sans-serif" fontWeight="600">
                  EAST RESIDENTIAL (DEMO)
                </text>
                <text x="275" y="290" fill="#1E3A5F" fontSize="12" fontFamily="Plus Jakarta Sans, sans-serif" fontWeight="600">
                  CENTRAL CHANNEL (DEMO)
                </text>
                <text x="545" y="465" fill="#475569" fontSize="12" fontFamily="Plus Jakarta Sans, sans-serif" fontWeight="600">
                  HARBORFRONT (DEMO)
                </text>
                <text x="72" y="465" fill="#475569" fontSize="12" fontFamily="Plus Jakarta Sans, sans-serif" fontWeight="600">
                  SOUTH GREENWAY (DEMO)
                </text>
              </svg>

              {/* Incident Markers */}
              {visibleIncidents.map((inc) => {
                const { x, y } = projectToPercent(inc.latitude, inc.longitude);
                const isSelected = selectedIncident?.id === inc.id;
                const color = getSeverityColor(inc.severity);

                return (
                  <button
                    key={inc.id}
                    type="button"
                    onClick={() => setSelectedId(inc.id)}
                    style={{
                      left: `${Math.max(6, Math.min(94, x))}%`,
                      top: `${Math.max(8, Math.min(92, y))}%`,
                    }}
                    className={`absolute -translate-x-1/2 -translate-y-1/2 group cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#0F2740] ${
                      isSelected ? 'z-20' : 'z-10'
                    }`}
                    aria-label={`${inc.id}: ${inc.title} (${inc.severity})`}
                  >
                    <span
                      style={{ backgroundColor: color }}
                      className={`flex items-center justify-center w-8 h-8 rounded-md text-white text-xs font-mono font-semibold shadow-sm border-2 transition-transform duration-150 ${
                        isSelected
                          ? 'border-[#0F2740] scale-115 ring-4 ring-[#0F9488]/30'
                          : 'border-white group-hover:scale-110'
                      }`}
                    >
                      {inc.severity.charAt(0).toUpperCase()}
                    </span>
                    <span className="mt-1 block px-1.5 py-0.5 rounded bg-white/95 border border-slate-200 text-[11px] font-mono text-[#0F2740] shadow-xs whitespace-nowrap">
                      {inc.id}
                    </span>
                  </button>
                );
              })}
            </div>

            {/* Map Legend Overlay */}
            <div className="absolute bottom-3 left-3 bg-white/95 border border-slate-200 rounded-md px-3 py-2 text-xs text-slate-700 flex flex-wrap items-center gap-3">
              <span className="font-semibold text-[#0F2740]">Severity Key:</span>
              <span className="inline-flex items-center gap-1.5">
                <span className="w-2.5 h-2.5 rounded-xs bg-[#DC2626]" aria-hidden="true" />
                <span>C · Critical</span>
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="w-2.5 h-2.5 rounded-xs bg-[#EA580C]" aria-hidden="true" />
                <span>H · High</span>
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="w-2.5 h-2.5 rounded-xs bg-[#D97706]" aria-hidden="true" />
                <span>M · Medium</span>
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="w-2.5 h-2.5 rounded-xs bg-[#475569]" aria-hidden="true" />
                <span>L · Low</span>
              </span>
            </div>
          </div>
        </div>

        {/* Selected Incident Inspector */}
        <aside className="bg-white border border-slate-200 rounded-lg p-5 flex flex-col justify-between">
          {selectedIncident ? (
            <div className="space-y-4">
              <div className="flex items-start justify-between gap-2">
                <div>
                  <div className="text-xs font-mono text-slate-500 flex items-center gap-1.5">
                    <span>{selectedIncident.id}</span>
                    {selectedIncident.isDemo && (
                      <>
                        <span aria-hidden="true">·</span>
                        <span className="font-semibold text-slate-700">DEMO</span>
                      </>
                    )}
                  </div>
                  <h2 className="mt-1 text-base font-semibold text-[#0F2740]">
                    {selectedIncident.title}
                  </h2>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <SeverityIndicator severity={selectedIncident.severity} />
                <ReviewStatusIndicator status={selectedIncident.reviewStatus} />
              </div>

              <EvidenceImage
                src={selectedIncident.evidenceImageUrl}
                alt={selectedIncident.title}
                className="w-full h-44 object-cover"
              />

              <p className="text-sm text-slate-700 leading-relaxed">
                {selectedIncident.description}
              </p>

              <dl className="border-t border-slate-100 pt-3 space-y-2 text-xs">
                <div className="flex justify-between gap-2">
                  <dt className="text-slate-500">Location</dt>
                  <dd className="font-medium text-[#0F2740] text-right">
                    {selectedIncident.locationName}
                  </dd>
                </div>
                <div className="flex justify-between gap-2">
                  <dt className="text-slate-500">Coordinates</dt>
                  <dd className="font-mono tabular-nums text-slate-700">
                    {selectedIncident.latitude.toFixed(4)}, {selectedIncident.longitude.toFixed(4)}
                  </dd>
                </div>
                <div className="flex justify-between gap-2">
                  <dt className="text-slate-500">Reported</dt>
                  <dd className="text-slate-700 tabular-nums">
                    {formatRelativeTime(selectedIncident.reportedAt)} · {selectedIncident.reportedBy}
                  </dd>
                </div>
              </dl>

              <div className="pt-2 flex flex-col sm:flex-row lg:flex-col gap-2">
                <button
                  type="button"
                  onClick={() => onSelectIncident(selectedIncident.id)}
                  className="w-full inline-flex items-center justify-center gap-2 px-4 py-2 rounded-md bg-[#0F9488] hover:bg-[#0D7F75] text-white text-sm font-medium transition-colors cursor-pointer"
                >
                  <span>Open Full Details</span>
                  <ArrowUpRight className="w-4 h-4" aria-hidden="true" />
                </button>
                <button
                  type="button"
                  onClick={() => onReviewIncident(selectedIncident.id)}
                  className="w-full inline-flex items-center justify-center gap-2 px-4 py-2 rounded-md border border-slate-200 hover:bg-slate-50 text-[#0F2740] text-sm font-medium transition-colors cursor-pointer"
                >
                  <ClipboardCheck className="w-4 h-4" aria-hidden="true" />
                  <span>Open in Review Center</span>
                </button>
              </div>
            </div>
          ) : (
            <div className="py-12 text-center text-slate-500">
              <Crosshair className="w-8 h-8 text-slate-300 mx-auto mb-2" aria-hidden="true" />
              <p className="text-sm font-medium text-slate-700">No markers match current filters</p>
              <p className="text-xs text-slate-500 mt-1">
                Adjust severity or verification filters above to inspect incidents.
              </p>
            </div>
          )}
        </aside>
      </div>
    </div>
  );
}
