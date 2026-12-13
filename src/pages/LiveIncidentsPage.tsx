import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
} from 'react';
import {
  AlertCircle,
  ArrowUpRight,
  ClipboardCheck,
  Crosshair,
  Eye,
  MapPin,
  Move,
  RotateCcw,
  X,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import { EvidenceImage } from '../components/EvidenceImage.tsx';
import {
  DuplicateStatusIndicator,
  formatRelativeTime,
  getSeverityColor,
  RecordOriginIndicator,
  ReviewStatusIndicator,
  SeverityIndicator,
} from '../components/SeverityIndicator.tsx';
import type { Incident, SeverityLevel } from '../types/incident.ts';

interface LiveIncidentsPageProps {
  incidents: Incident[];
  onSelectIncident: (id: string) => void;
  onReviewIncident: (id: string) => void;
}

type MapPresetFilter = 'all_active' | 'priority' | 'field';

interface MarkerCluster {
  key: string;
  x: number;
  y: number;
  incidents: Incident[];
  highestSeverity: SeverityLevel;
  hasFieldReport: boolean;
}

// Preserved exact DEMO basin geographic bounds
const BOUNDS = {
  minLat: 45.498,
  maxLat: 45.54,
  minLon: -122.692,
  maxLon: -122.642,
};

const MIN_ZOOM = 1;
const MAX_ZOOM = 2.5;
const ZOOM_STEP = 0.25;

const SEVERITY_RANK: Record<SeverityLevel, number> = {
  critical: 4,
  high: 3,
  medium: 2,
  low: 1,
};

const SEVERITY_LEGEND: Array<{ key: SeverityLevel; code: string; label: string }> = [
  { key: 'critical', code: 'C', label: 'Critical' },
  { key: 'high', code: 'H', label: 'High' },
  { key: 'medium', code: 'M', label: 'Medium' },
  { key: 'low', code: 'L', label: 'Low' },
];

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
    lat >= BOUNDS.minLat &&
    lat <= BOUNDS.maxLat &&
    lon >= BOUNDS.minLon &&
    lon <= BOUNDS.maxLon
  );
}

// Preserved exact linear projection within BOUNDS (only invoked for in-bounds coordinates)
function projectToPercent(lat: number, lon: number) {
  const x = ((lon - BOUNDS.minLon) / (BOUNDS.maxLon - BOUNDS.minLon)) * 100;
  const y = (1 - (lat - BOUNDS.minLat) / (BOUNDS.maxLat - BOUNDS.minLat)) * 100;
  return {
    x: Math.max(5, Math.min(95, x)),
    y: Math.max(8, Math.min(92, y)),
  };
}

function buildMarkerClusters(items: Incident[], zoom: number): MarkerCluster[] {
  // Proximity threshold shrinks as the user zooms in, separating nearby markers naturally
  // Coincident coordinates (0 distance) remain grouped into an accessible cluster selector
  const thresholdPercent = 4.6 / Math.max(1, zoom);
  const clusters: Array<{
    points: Array<{ inc: Incident; x: number; y: number }>;
    cx: number;
    cy: number;
  }> = [];

  for (const inc of items) {
    const { x, y } = projectToPercent(inc.latitude, inc.longitude);
    let matched = false;
    for (const cluster of clusters) {
      const dist = Math.hypot(cluster.cx - x, cluster.cy - y);
      if (dist <= thresholdPercent) {
        cluster.points.push({ inc, x, y });
        const count = cluster.points.length;
        cluster.cx = cluster.points.reduce((sum, p) => sum + p.x, 0) / count;
        cluster.cy = cluster.points.reduce((sum, p) => sum + p.y, 0) / count;
        matched = true;
        break;
      }
    }
    if (!matched) {
      clusters.push({ points: [{ inc, x, y }], cx: x, cy: y });
    }
  }

  return clusters.map((cluster) => {
    const sortedIncidents = cluster.points
      .map((p) => p.inc)
      .sort((a, b) => {
        const sevDiff = SEVERITY_RANK[b.severity] - SEVERITY_RANK[a.severity];
        if (sevDiff !== 0) return sevDiff;
        return new Date(b.reportedAt).getTime() - new Date(a.reportedAt).getTime();
      });

    return {
      key: sortedIncidents.map((i) => i.id).join('+'),
      x: cluster.cx,
      y: cluster.cy,
      incidents: sortedIncidents,
      highestSeverity: sortedIncidents[0].severity,
      hasFieldReport: sortedIncidents.some((i) => !i.isDemo),
    };
  });
}

export function LiveIncidentsPage({
  incidents,
  onSelectIncident,
  onReviewIncident,
}: LiveIncidentsPageProps) {
  const [presetFilter, setPresetFilter] = useState<MapPresetFilter>('all_active');
  const [includeDismissed, setIncludeDismissed] = useState(false);
  const [zoom, setZoom] = useState(1);
  const [pan, setPan] = useState<{ x: number; y: number }>({ x: 0, y: 0 });
  const [isDragging, setIsDragging] = useState(false);
  const [hoveredIncidentId, setHoveredIncidentId] = useState<string | null>(null);
  const [inspectedId, setInspectedId] = useState<string | null>(null);
  const [openClusterKey, setOpenClusterKey] = useState<string | null>(null);

  const viewportRef = useRef<HTMLDivElement | null>(null);
  const dragStateRef = useRef<{
    pointerId: number;
    startX: number;
    startY: number;
    originPanX: number;
    originPanY: number;
  } | null>(null);

  const visibleIncidents = useMemo(() => {
    return incidents.filter((inc) => {
      if (!includeDismissed && inc.reviewStatus === 'dismissed') return false;
      if (presetFilter === 'priority') {
        return inc.severity === 'critical' || inc.severity === 'high';
      }
      if (presetFilter === 'field') {
        return !inc.isDemo;
      }
      return true;
    });
  }, [incidents, presetFilter, includeDismissed]);

  const { inBasinIncidents, outOfBasinIncidents } = useMemo(() => {
    const inBasin: Incident[] = [];
    const outOfBasin: Incident[] = [];
    for (const inc of visibleIncidents) {
      if (isWithinBasinBounds(inc.latitude, inc.longitude)) {
        inBasin.push(inc);
      } else {
        outOfBasin.push(inc);
      }
    }
    return { inBasinIncidents: inBasin, outOfBasinIncidents: outOfBasin };
  }, [visibleIncidents]);

  const clusters = useMemo(
    () => buildMarkerClusters(inBasinIncidents, zoom),
    [inBasinIncidents, zoom]
  );

  const activeCluster = useMemo(
    () => (openClusterKey ? clusters.find((c) => c.key === openClusterKey) ?? null : null),
    [clusters, openClusterKey]
  );

  // Clamp pan offset dynamically so markers remain reachable at every zoom level
  const clampPan = useCallback(
    (nextX: number, nextY: number, targetZoom: number) => {
      const rect = viewportRef.current?.getBoundingClientRect();
      const width = rect?.width ?? 760;
      const height = rect?.height ?? 480;
      const maxX = Math.max(48, ((targetZoom - 1) * width) / 2 + 48);
      const maxY = Math.max(40, ((targetZoom - 1) * height) / 2 + 40);
      return {
        x: Math.max(-maxX, Math.min(maxX, nextX)),
        y: Math.max(-maxY, Math.min(maxY, nextY)),
      };
    },
    []
  );

  const applyZoom = useCallback(
    (nextZoom: number) => {
      const clampedZoom = Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, Number(nextZoom.toFixed(2))));
      setZoom(clampedZoom);
      setPan((prev) =>
        clampedZoom === 1 ? { x: 0, y: 0 } : clampPan(prev.x, prev.y, clampedZoom)
      );
      setOpenClusterKey(null);
    },
    [clampPan]
  );

  const handleResetView = useCallback(() => {
    setZoom(1);
    setPan({ x: 0, y: 0 });
    setOpenClusterKey(null);
  }, []);

  // Dismiss open cluster popover on Escape
  useEffect(() => {
    if (!openClusterKey) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpenClusterKey(null);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [openClusterKey]);

  const handlePointerDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (e.button !== 0 && e.pointerType === 'mouse') return;
    const target = e.target as HTMLElement;
    if (target.closest('button') || target.closest('[data-map-overlay="true"]')) {
      return;
    }
    setOpenClusterKey(null);
    dragStateRef.current = {
      pointerId: e.pointerId,
      startX: e.clientX,
      startY: e.clientY,
      originPanX: pan.x,
      originPanY: pan.y,
    };
    e.currentTarget.setPointerCapture(e.pointerId);
    setIsDragging(true);
  };

  const handlePointerMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    const drag = dragStateRef.current;
    if (!drag || drag.pointerId !== e.pointerId) return;
    const dx = e.clientX - drag.startX;
    const dy = e.clientY - drag.startY;
    setPan(clampPan(drag.originPanX + dx, drag.originPanY + dy, zoom));
  };

  const handlePointerUpOrCancel = (e: ReactPointerEvent<HTMLDivElement>) => {
    const drag = dragStateRef.current;
    if (!drag || drag.pointerId !== e.pointerId) return;
    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId);
    }
    dragStateRef.current = null;
    setIsDragging(false);
  };

  const previewIncident = useMemo(() => {
    if (hoveredIncidentId) {
      const hovered = visibleIncidents.find((i) => i.id === hoveredIncidentId);
      if (hovered) return hovered;
    }
    if (inspectedId) {
      const inspected = visibleIncidents.find((i) => i.id === inspectedId);
      if (inspected) return inspected;
    }
    return inBasinIncidents[0] ?? outOfBasinIncidents[0] ?? null;
  }, [hoveredIncidentId, inspectedId, visibleIncidents, inBasinIncidents, outOfBasinIncidents]);

  const previewIsOutOfBasin = previewIncident
    ? !isWithinBasinBounds(previewIncident.latitude, previewIncident.longitude)
    : false;

  const focusIncidentOnMap = (inc: Incident) => {
    setInspectedId(inc.id);
    setHoveredIncidentId(null);
    setOpenClusterKey(null);
    if (!isWithinBasinBounds(inc.latitude, inc.longitude)) return;

    const { x, y } = projectToPercent(inc.latitude, inc.longitude);
    const rect = viewportRef.current?.getBoundingClientRect();
    const width = rect?.width ?? 760;
    const height = rect?.height ?? 480;
    const targetZoom = Math.max(zoom, 1.5);
    const desiredPanX = ((50 - x) / 100) * width * targetZoom;
    const desiredPanY = ((50 - y) / 100) * height * targetZoom;
    setZoom(targetZoom);
    setPan(clampPan(desiredPanX, desiredPanY, targetZoom));
  };

  const isViewModified = zoom !== 1 || pan.x !== 0 || pan.y !== 0;

  return (
    <div className="space-y-5">
      {/* Compact Tactical Map Filter & Status Bar */}
      <div className="bg-white border border-slate-200/90 rounded-xl px-4 py-3.5 flex flex-col md:flex-row md:items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2">
          <div
            className="inline-flex flex-wrap items-center p-1 bg-slate-100 rounded-lg gap-0.5"
            role="group"
            aria-label="Map incident filter"
          >
            {(
              [
                { id: 'all_active', label: 'All Active' },
                { id: 'priority', label: 'Critical & High' },
                { id: 'field', label: 'Field Reports' },
              ] as const
            ).map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => {
                  setPresetFilter(tab.id);
                  setOpenClusterKey(null);
                }}
                aria-pressed={presetFilter === tab.id}
                className={`px-3 py-1.5 text-xs font-semibold rounded-md transition-colors whitespace-nowrap cursor-pointer ${
                  presetFilter === tab.id
                    ? 'bg-[#0F2740] text-white'
                    : 'text-slate-600 hover:text-[#0F2740]'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>

          <label className="inline-flex items-center gap-2 text-xs font-medium text-slate-600 pl-1 cursor-pointer select-none whitespace-nowrap">
            <input
              type="checkbox"
              checked={includeDismissed}
              onChange={(e) => setIncludeDismissed(e.target.checked)}
              className="rounded border-slate-300 text-[#0F9488] focus:ring-[#0F9488]"
            />
            <span>Include dismissed</span>
          </label>
        </div>

        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-slate-600 tabular-nums">
          <span>
            <strong className="font-semibold text-[#0F2740]">{inBasinIncidents.length}</strong>{' '}
            plotted in basin
          </span>
          {outOfBasinIncidents.length > 0 && (
            <>
              <span className="text-slate-300" aria-hidden="true">
                ·
              </span>
              <span className="font-medium text-[#B45309]">
                {outOfBasinIncidents.length} outside basin bounds
              </span>
            </>
          )}
        </div>
      </div>

      {/* Main Split: Dark Tactical Map (2/3) + Synchronized Inspector (1/3) */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-stretch">
        {/* Dark Tactical Basin Map Container */}
        <section
          aria-label="Interactive dark tactical incident map"
          className="lg:col-span-8 bg-[#0B1D30] text-slate-100 border border-[#173A59] rounded-xl overflow-hidden flex flex-col"
        >
          {/* Dark Map Header & Zoom/Pan Controls */}
          <div className="px-4 py-3 bg-[#0F2740] border-b border-white/10 flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2 text-xs text-slate-200 min-w-0">
              <MapPin className="w-4 h-4 text-[#5EEAD4] shrink-0" aria-hidden="true" />
              <span className="font-semibold text-white truncate">
                DEMO Basin Coordinate Grid
              </span>
              <span className="text-slate-400" aria-hidden="true">
                ·
              </span>
              <span className="text-slate-300/85 sm:hidden whitespace-nowrap">
                Tap pin to inspect below
              </span>
              <span className="text-slate-300/85 hidden sm:inline items-center gap-1 whitespace-nowrap">
                Drag to pan · Click marker for details
              </span>
            </div>

            <div className="flex items-center gap-1.5 shrink-0">
              <button
                type="button"
                onClick={() => applyZoom(zoom - ZOOM_STEP)}
                disabled={zoom <= MIN_ZOOM}
                className="inline-flex items-center justify-center w-9 h-9 rounded-lg bg-[#173A59] hover:bg-[#1E4A70] border border-white/10 text-slate-100 disabled:opacity-40 transition-colors cursor-pointer"
                aria-label="Zoom out map"
                title="Zoom out"
              >
                <ZoomOut className="w-4 h-4" />
              </button>
              <span className="text-xs font-mono tabular-nums text-slate-200 px-1.5 min-w-[46px] text-center">
                {zoom.toFixed(2)}x
              </span>
              <button
                type="button"
                onClick={() => applyZoom(zoom + ZOOM_STEP)}
                disabled={zoom >= MAX_ZOOM}
                className="inline-flex items-center justify-center w-9 h-9 rounded-lg bg-[#173A59] hover:bg-[#1E4A70] border border-white/10 text-slate-100 disabled:opacity-40 transition-colors cursor-pointer"
                aria-label="Zoom in map"
                title="Zoom in"
              >
                <ZoomIn className="w-4 h-4" />
              </button>
              <button
                type="button"
                onClick={handleResetView}
                disabled={!isViewModified}
                className="inline-flex items-center gap-1.5 h-9 px-2.5 rounded-lg bg-[#173A59] hover:bg-[#1E4A70] border border-white/10 text-xs font-medium text-slate-100 disabled:opacity-40 transition-colors whitespace-nowrap cursor-pointer"
                aria-label="Reset map view"
                title="Reset zoom and pan"
              >
                <RotateCcw className="w-3.5 h-3.5" aria-hidden="true" />
                <span className="hidden sm:inline">Reset View</span>
              </button>
            </div>
          </div>

          {/* Interactive Pan & Zoom Viewport */}
          <div
            ref={viewportRef}
            onPointerDown={handlePointerDown}
            onPointerMove={handlePointerMove}
            onPointerUp={handlePointerUpOrCancel}
            onPointerCancel={handlePointerUpOrCancel}
            className={`relative flex-1 min-h-[300px] sm:min-h-[450px] lg:min-h-[500px] bg-[#0B1D30] overflow-hidden select-none touch-none ${
              isDragging ? 'cursor-grabbing' : 'cursor-grab'
            }`}
          >
            {/* Transformed Map Layer */}
            <div
              className="absolute inset-0 origin-center will-change-transform"
              style={{
                transform: `translate3d(${pan.x}px, ${pan.y}px, 0) scale(${zoom})`,
                transition: isDragging ? 'none' : 'transform 160ms cubic-bezier(0.16, 1, 0.3, 1)',
              }}
            >
              {/* Dark Tactical Hydro-Basin SVG */}
              <svg
                viewBox="0 0 800 520"
                className="w-full h-full object-cover"
                preserveAspectRatio="none"
                aria-hidden="true"
              >
                {/* Basin Zone Fill Boundaries */}
                <polygon
                  points="0,0 385,0 360,210 0,275"
                  fill="rgba(23, 58, 89, 0.22)"
                />
                <polygon
                  points="385,0 800,0 800,315 445,235"
                  fill="rgba(15, 39, 64, 0.28)"
                />
                <polygon
                  points="0,350 415,270 800,385 800,520 0,520"
                  fill="rgba(23, 58, 89, 0.16)"
                />

                {/* Topographic Contour Lines */}
                <path
                  d="M -20 110 Q 210 75, 405 142 T 820 105"
                  fill="none"
                  stroke="rgba(148, 163, 184, 0.09)"
                  strokeWidth="1"
                  strokeDasharray="4 6"
                />
                <path
                  d="M -20 425 Q 250 385, 480 448 T 820 415"
                  fill="none"
                  stroke="rgba(148, 163, 184, 0.09)"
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
                    stroke="rgba(148, 163, 184, 0.14)"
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
                    stroke="rgba(148, 163, 184, 0.14)"
                    strokeWidth="0.75"
                  />
                ))}

                {/* Arterial Roads */}
                <path
                  d="M 40 160 L 760 190"
                  stroke="rgba(226, 232, 240, 0.24)"
                  strokeWidth="4"
                  strokeLinecap="round"
                />
                <path
                  d="M 190 30 L 235 490"
                  stroke="rgba(226, 232, 240, 0.22)"
                  strokeWidth="3.5"
                  strokeLinecap="round"
                />
                <path
                  d="M 460 20 L 510 500"
                  stroke="rgba(226, 232, 240, 0.24)"
                  strokeWidth="4"
                  strokeLinecap="round"
                />
                <path
                  d="M 70 365 L 740 330"
                  stroke="rgba(226, 232, 240, 0.2)"
                  strokeWidth="3.5"
                  strokeLinecap="round"
                />

                {/* Floodplain & Primary River Channel */}
                <path
                  d="M 0 320 C 180 280, 280 210, 420 240 C 560 270, 660 390, 800 355"
                  fill="none"
                  stroke="rgba(15, 148, 136, 0.28)"
                  strokeWidth="36"
                  strokeLinecap="round"
                />
                <path
                  d="M 0 320 C 180 280, 280 210, 420 240 C 560 270, 660 390, 800 355"
                  fill="none"
                  stroke="#0F9488"
                  strokeWidth="12"
                  strokeLinecap="round"
                  opacity="0.88"
                />
                <path
                  d="M 0 320 C 180 280, 280 210, 420 240 C 560 270, 660 390, 800 355"
                  fill="none"
                  stroke="#5EEAD4"
                  strokeWidth="2.5"
                  strokeLinecap="round"
                  opacity="0.65"
                />

                {/* North Tributary */}
                <path
                  d="M 330 0 C 345 100, 370 175, 420 240"
                  fill="none"
                  stroke="#14B8A6"
                  strokeWidth="7.5"
                  strokeLinecap="round"
                  opacity="0.6"
                />

                {/* Sector Reference Labels */}
                <text
                  x="56"
                  y="56"
                  fill="rgba(203, 213, 225, 0.6)"
                  fontSize="11"
                  fontFamily="Plus Jakarta Sans, sans-serif"
                  fontWeight="600"
                >
                  North Basin (DEMO)
                </text>
                <text
                  x="524"
                  y="62"
                  fill="rgba(203, 213, 225, 0.6)"
                  fontSize="11"
                  fontFamily="Plus Jakarta Sans, sans-serif"
                  fontWeight="600"
                >
                  East Residential (DEMO)
                </text>
                <text
                  x="272"
                  y="292"
                  fill="rgba(94, 234, 212, 0.8)"
                  fontSize="11"
                  fontFamily="Plus Jakarta Sans, sans-serif"
                  fontWeight="600"
                >
                  Central Channel (DEMO)
                </text>
                <text
                  x="546"
                  y="468"
                  fill="rgba(203, 213, 225, 0.6)"
                  fontSize="11"
                  fontFamily="Plus Jakarta Sans, sans-serif"
                  fontWeight="600"
                >
                  Harborfront (DEMO)
                </text>
                <text
                  x="62"
                  y="468"
                  fill="rgba(203, 213, 225, 0.6)"
                  fontSize="11"
                  fontFamily="Plus Jakarta Sans, sans-serif"
                  fontWeight="600"
                >
                  South Greenway (DEMO)
                </text>

                {/* Geographic Bounds Labels */}
                <text
                  x="14"
                  y="22"
                  fill="rgba(148, 163, 184, 0.58)"
                  fontSize="10"
                  fontFamily="JetBrains Mono, monospace"
                >
                  45.540°N · 122.692°W
                </text>
                <text
                  x="654"
                  y="506"
                  fill="rgba(148, 163, 184, 0.58)"
                  fontSize="10"
                  fontFamily="JetBrains Mono, monospace"
                >
                  45.498°N · 122.642°W
                </text>
              </svg>

              {/* Plotted Markers & Overlap Clusters (inverse-scaled so markers remain crisp & accessible at all zoom levels) */}
              {clusters.map((cluster) => {
                const isCluster = cluster.incidents.length > 1;
                const primary = cluster.incidents[0];
                const color = getSeverityColor(cluster.highestSeverity);
                const isSelected =
                  !isCluster && previewIncident?.id === primary.id;
                const isOpenCluster = isCluster && openClusterKey === cluster.key;

                return (
                  <div
                    key={cluster.key}
                    style={{
                      left: `${cluster.x}%`,
                      top: `${cluster.y}%`,
                      transform: `translate(-50%, -50%) scale(${1 / zoom})`,
                    }}
                    className={`absolute ${
                      isSelected || isOpenCluster ? 'z-30' : 'z-10 hover:z-20 focus-within:z-20'
                    }`}
                  >
                    {isCluster ? (
                      <button
                        type="button"
                        onClick={() => {
                          setOpenClusterKey((prev) =>
                            prev === cluster.key ? null : cluster.key
                          );
                          setInspectedId(primary.id);
                        }}
                        onMouseEnter={() => {
                          setHoveredIncidentId(primary.id);
                          setInspectedId(primary.id);
                        }}
                        onFocus={() => {
                          setHoveredIncidentId(primary.id);
                          setInspectedId(primary.id);
                        }}
                        onMouseLeave={() => setHoveredIncidentId(null)}
                        aria-expanded={isOpenCluster}
                        aria-label={`${cluster.incidents.length} overlapping incidents near ${primary.locationName}. Click to choose incident.`}
                        className="group flex flex-col items-center cursor-pointer"
                      >
                        <span
                          style={{ backgroundColor: color }}
                          className={`flex items-center justify-center w-10 h-10 rounded-full text-white text-xs font-mono font-bold shadow-md transition-transform duration-150 ${
                            isOpenCluster
                              ? 'scale-110 ring-2 ring-[#5EEAD4] ring-offset-2 ring-offset-[#0B1D30]'
                              : cluster.hasFieldReport
                                ? 'ring-2 ring-[#5EEAD4] group-hover:scale-110'
                                : 'ring-2 ring-white/75 group-hover:scale-110'
                          }`}
                        >
                          {cluster.incidents.length}
                        </span>
                        <span className="mt-1 px-1.5 py-0.5 rounded bg-[#0F2740]/95 border border-white/20 text-[10px] font-mono text-white whitespace-nowrap">
                          {cluster.incidents.length} overlapping
                        </span>
                      </button>
                    ) : (
                      <button
                        type="button"
                        onClick={() => onSelectIncident(primary.id)}
                        onMouseEnter={() => {
                          setHoveredIncidentId(primary.id);
                          setInspectedId(primary.id);
                        }}
                        onFocus={() => {
                          setHoveredIncidentId(primary.id);
                          setInspectedId(primary.id);
                        }}
                        onMouseLeave={() => setHoveredIncidentId(null)}
                        aria-label={`Open ${primary.id}: ${primary.title} (${primary.severity}, ${primary.reviewStatus})`}
                        className="group flex flex-col items-center cursor-pointer"
                      >
                        <span
                          style={{ backgroundColor: color }}
                          className={`flex items-center justify-center w-9 h-9 rounded-lg text-white text-xs font-mono font-bold shadow-md transition-transform duration-150 ${
                            isSelected
                              ? 'scale-110 ring-2 ring-[#5EEAD4] ring-offset-2 ring-offset-[#0B1D30]'
                              : !primary.isDemo
                                ? 'ring-2 ring-[#5EEAD4]/85 group-hover:scale-110'
                                : 'ring-1 ring-white/50 group-hover:scale-110'
                          }`}
                        >
                          {primary.severity.charAt(0).toUpperCase()}
                        </span>
                        <span
                          className={`mt-1 px-1.5 py-0.5 rounded text-[10px] font-mono whitespace-nowrap transition-colors ${
                            isSelected
                              ? 'bg-[#173A59] text-white border border-[#5EEAD4]/70'
                              : 'bg-[#0B1D30]/92 text-slate-200 border border-white/15'
                          }`}
                        >
                          {primary.id}
                        </span>
                      </button>
                    )}
                  </div>
                );
              })}
            </div>

            {/* Empty In-Basin Overlay */}
            {inBasinIncidents.length === 0 && (
              <div
                data-map-overlay="true"
                className="absolute inset-0 flex flex-col items-center justify-center text-center p-6 bg-[#0B1D30]/75 z-20"
              >
                <Crosshair className="w-8 h-8 text-slate-400 mb-2" aria-hidden="true" />
                <p className="text-sm font-semibold text-white">
                  No matching incidents inside DEMO basin bounds
                </p>
                <p className="text-xs text-slate-300 mt-1 max-w-sm leading-relaxed">
                  {outOfBasinIncidents.length > 0
                    ? `${outOfBasinIncidents.length} matching incident${
                        outOfBasinIncidents.length === 1 ? ' uses' : 's use'
                      } coordinates outside this basin grid and ${
                        outOfBasinIncidents.length === 1 ? 'is' : 'are'
                      } listed below without distortion.`
                    : 'Adjust the map filter above to display incidents.'}
                </p>
              </div>
            )}

            {/* Overlapping Cluster Selection Drawer (accessible on desktop & mobile) */}
            {activeCluster && (
              <div
                data-map-overlay="true"
                role="dialog"
                aria-label="Select overlapping incident"
                className="absolute top-3 right-3 left-3 sm:left-auto sm:w-80 bg-[#0F2740]/98 border border-[#5EEAD4]/40 rounded-xl shadow-xl z-40 overflow-hidden"
              >
                <div className="px-3.5 py-2.5 bg-[#173A59] border-b border-white/10 flex items-center justify-between gap-2">
                  <span className="text-xs font-semibold text-white">
                    Overlapping Markers ({activeCluster.incidents.length})
                  </span>
                  <div className="flex items-center gap-1.5">
                    {zoom < MAX_ZOOM && (
                      <button
                        type="button"
                        onClick={() => applyZoom(zoom + 0.5)}
                        className="text-[11px] font-medium text-[#5EEAD4] hover:text-white px-1.5 py-0.5 rounded cursor-pointer"
                      >
                        Zoom in
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => setOpenClusterKey(null)}
                      className="p-1 rounded text-slate-300 hover:text-white cursor-pointer"
                      aria-label="Close overlapping markers selector"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
                <ul className="divide-y divide-white/10 max-h-60 overflow-y-auto fl-scroll">
                  {activeCluster.incidents.map((inc) => (
                    <li key={inc.id} className="p-3 hover:bg-[#173A59]/70 transition-colors">
                      <div className="flex items-center justify-between gap-2 text-[11px]">
                        <span className="flex items-center gap-1.5 font-mono font-semibold text-white">
                          <span
                            className="w-2 h-2 rounded-xs shrink-0"
                            style={{ backgroundColor: getSeverityColor(inc.severity) }}
                            aria-hidden="true"
                          />
                          <span>{inc.id}</span>
                          <span className="text-slate-400" aria-hidden="true">
                            ·
                          </span>
                          <RecordOriginIndicator isDemo={inc.isDemo} onDark />
                        </span>
                        <span className="text-slate-300 capitalize">{inc.severity}</span>
                      </div>
                      <p className="mt-1 text-xs font-medium text-slate-100 line-clamp-1">
                        {inc.title}
                      </p>
                      <div className="mt-2 flex items-center justify-between gap-2 text-[11px]">
                        <span className="text-slate-300 truncate">{inc.locationName}</span>
                        <div className="flex items-center gap-2 shrink-0">
                          <button
                            type="button"
                            onClick={() => {
                              setInspectedId(inc.id);
                              setOpenClusterKey(null);
                            }}
                            className="text-slate-200 hover:text-white font-medium cursor-pointer"
                          >
                            Preview
                          </button>
                          <button
                            type="button"
                            onClick={() => onSelectIncident(inc.id)}
                            className="text-[#5EEAD4] hover:text-white font-semibold cursor-pointer"
                          >
                            Details →
                          </button>
                        </div>
                      </div>
                    </li>
                  ))}
                </ul>
              </div>
            )}

            {/* Live Hover / Focus Preview HUD (desktop & tablet; mobile uses full inspector below) */}
            {previewIncident && !previewIsOutOfBasin && (
              <div
                data-map-overlay="true"
                className="hidden sm:block absolute bottom-3 left-3 right-3 sm:right-auto sm:max-w-md bg-[#0F2740]/95 border border-white/15 rounded-lg px-3.5 py-2.5 backdrop-blur-xs z-20 pointer-events-auto"
              >
                <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] text-slate-300">
                  <span className="font-mono font-semibold text-white">
                    {previewIncident.id}
                  </span>
                  <span aria-hidden="true">·</span>
                  <RecordOriginIndicator isDemo={previewIncident.isDemo} onDark />
                  <span aria-hidden="true">·</span>
                  <span
                    className="font-semibold capitalize"
                    style={{
                      color:
                        previewIncident.severity === 'low'
                          ? '#CBD5E1'
                          : getSeverityColor(previewIncident.severity),
                    }}
                  >
                    {previewIncident.severity}
                  </span>
                  <span aria-hidden="true">·</span>
                  <span className="capitalize text-slate-200">
                    {previewIncident.reviewStatus.replace('_', ' ')}
                  </span>
                </div>
                <p className="mt-0.5 text-xs sm:text-sm font-semibold text-white truncate">
                  {previewIncident.title}
                </p>
                <div className="mt-1 flex items-center justify-between gap-3 text-[11px] text-slate-300">
                  <span className="truncate">{previewIncident.locationName}</span>
                  <button
                    type="button"
                    onClick={() => onSelectIncident(previewIncident.id)}
                    className="inline-flex items-center gap-1 font-semibold text-[#5EEAD4] hover:text-white whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    <span>Open Details</span>
                    <ArrowUpRight className="w-3 h-3" aria-hidden="true" />
                  </button>
                </div>
              </div>
            )}
          </div>

          {/* Dark Map Legend Footer */}
          <div className="px-4 py-2.5 bg-[#0F2740] border-t border-white/10 flex flex-wrap items-center justify-between gap-x-4 gap-y-1.5 text-[11px] text-slate-300">
            <div className="flex flex-wrap items-center gap-x-3.5 gap-y-1">
              {SEVERITY_LEGEND.map((item) => (
                <span key={item.key} className="inline-flex items-center gap-1.5">
                  <span
                    className="w-2.5 h-2.5 rounded-xs shrink-0"
                    style={{ backgroundColor: getSeverityColor(item.key) }}
                    aria-hidden="true"
                  />
                  <span>
                    {item.code} · {item.label}
                  </span>
                </span>
              ))}
            </div>
            <div className="flex items-center gap-3">
              <span className="inline-flex items-center gap-1.5">
                <span
                  className="w-2.5 h-2.5 rounded-xs ring-2 ring-[#5EEAD4] bg-transparent shrink-0"
                  aria-hidden="true"
                />
                <span>Field Report</span>
              </span>
              <span className="hidden sm:inline-flex items-center gap-1 text-slate-400">
                <Move className="w-3 h-3" aria-hidden="true" />
                <span>Mouse/touch pan</span>
              </span>
            </div>
          </div>
        </section>

        {/* Synchronized Side / Bottom Incident Inspector */}
        <aside
          aria-label="Selected incident inspector"
          className="lg:col-span-4 bg-white border border-slate-200/90 rounded-xl p-5 flex flex-col justify-between gap-5"
        >
          {previewIncident ? (
            <div className="space-y-4">
              <div className="space-y-1.5">
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                  <span className="flex items-center gap-2 font-mono font-semibold text-[#0F2740]">
                    <span>{previewIncident.id}</span>
                    <span className="text-slate-300" aria-hidden="true">
                      ·
                    </span>
                    <RecordOriginIndicator isDemo={previewIncident.isDemo} />
                  </span>
                  <span className="text-slate-500 tabular-nums">
                    {formatRelativeTime(previewIncident.reportedAt)}
                  </span>
                </div>

                <h2 className="text-base font-bold text-[#0F2740] leading-snug">
                  {previewIncident.title}
                </h2>
              </div>

              <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 pb-1">
                <SeverityIndicator severity={previewIncident.severity} />
                <ReviewStatusIndicator status={previewIncident.reviewStatus} />
                {previewIncident.duplicateAssessment &&
                  previewIncident.duplicateAssessment.status !== 'none' && (
                    <DuplicateStatusIndicator
                      status={previewIncident.duplicateAssessment.status}
                    />
                  )}
              </div>

              {previewIsOutOfBasin && (
                <div className="rounded-lg bg-amber-50 border border-amber-200/90 px-3 py-2 text-xs text-amber-900 flex items-start gap-2">
                  <AlertCircle className="w-4 h-4 text-amber-700 shrink-0 mt-0.5" aria-hidden="true" />
                  <span>
                    Coordinates lie outside the synthetic DEMO basin grid and are not plotted on the
                    map canvas.
                  </span>
                </div>
              )}

              <EvidenceImage
                src={previewIncident.evidenceImageUrl}
                alt={previewIncident.title}
                className="w-full h-44 object-cover"
              />

              <p className="text-sm text-slate-700 leading-relaxed line-clamp-4">
                {previewIncident.description}
              </p>

              <dl className="border-t border-slate-100 pt-3 space-y-2 text-xs">
                <div className="flex justify-between gap-3">
                  <dt className="text-slate-500 shrink-0">Location</dt>
                  <dd className="font-medium text-[#0F2740] text-right">
                    {previewIncident.locationName}
                  </dd>
                </div>
                <div className="flex justify-between gap-3">
                  <dt className="text-slate-500 shrink-0">Sector</dt>
                  <dd className="text-slate-700 text-right">{previewIncident.sector}</dd>
                </div>
                <div className="flex justify-between gap-3">
                  <dt className="text-slate-500 shrink-0">Coordinates</dt>
                  <dd className="font-mono tabular-nums text-slate-700 text-right">
                    {isFiniteCoordinate(previewIncident.latitude, previewIncident.longitude)
                      ? `${previewIncident.latitude.toFixed(4)}, ${previewIncident.longitude.toFixed(4)}`
                      : 'Unavailable'}
                  </dd>
                </div>
                <div className="flex justify-between gap-3">
                  <dt className="text-slate-500 shrink-0">Reporter</dt>
                  <dd className="text-slate-700 text-right truncate">
                    {previewIncident.reportedBy}
                  </dd>
                </div>
              </dl>

              <div className="pt-2 flex flex-col gap-2">
                <button
                  type="button"
                  onClick={() => onSelectIncident(previewIncident.id)}
                  className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-lg bg-[#0F9488] hover:bg-[#0D7F75] text-white text-sm font-semibold transition-colors cursor-pointer"
                >
                  <span>Open Full Details</span>
                  <ArrowUpRight className="w-4 h-4" aria-hidden="true" />
                </button>
                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={() => onReviewIncident(previewIncident.id)}
                    className="inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg border border-slate-200 hover:bg-slate-50 text-[#0F2740] text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap"
                  >
                    <ClipboardCheck className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>Review</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => focusIncidentOnMap(previewIncident)}
                    disabled={previewIsOutOfBasin}
                    className="inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg border border-slate-200 hover:bg-slate-50 disabled:opacity-45 text-[#0F2740] text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap"
                  >
                    <Crosshair className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>Center Pin</span>
                  </button>
                </div>
              </div>
            </div>
          ) : (
            <div className="py-12 text-center text-slate-500">
              <Crosshair className="w-8 h-8 text-slate-300 mx-auto mb-2" aria-hidden="true" />
              <p className="text-sm font-semibold text-[#0F2740]">No markers match current filters</p>
              <p className="text-xs text-slate-500 mt-1">
                Switch filter presets above to inspect active incidents.
              </p>
            </div>
          )}

          {/* Quick-Select Strip for Accessible Keyboard / Mobile Switching */}
          {inBasinIncidents.length > 1 && (
            <div className="pt-4 border-t border-slate-100 space-y-2">
              <div className="flex items-center justify-between text-[11px] font-semibold text-slate-500">
                <span>Plotted Basin Markers</span>
                <span className="font-mono tabular-nums">{inBasinIncidents.length}</span>
              </div>
              <div className="flex flex-wrap gap-1.5">
                {inBasinIncidents.map((inc) => {
                  const active = previewIncident?.id === inc.id;
                  return (
                    <button
                      key={inc.id}
                      type="button"
                      onClick={() => focusIncidentOnMap(inc)}
                      className={`inline-flex items-center gap-1.5 px-2 py-1 rounded-md text-[11px] font-mono transition-colors cursor-pointer ${
                        active
                          ? 'bg-[#0F2740] text-white'
                          : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
                      }`}
                    >
                      <span
                        className="w-2 h-2 rounded-xs shrink-0"
                        style={{ backgroundColor: getSeverityColor(inc.severity) }}
                        aria-hidden="true"
                      />
                      <span>{inc.id}</span>
                    </button>
                  );
                })}
              </div>
            </div>
          )}
        </aside>
      </div>

      {/* Honest Disclosure Panel for Out-of-Bounds / Missing-Coordinate Incidents */}
      {outOfBasinIncidents.length > 0 && (
        <section
          aria-label="Incidents outside visible basin map bounds"
          className="bg-white border border-amber-200/90 rounded-xl overflow-hidden"
        >
          <div className="px-5 py-3.5 bg-amber-50/70 border-b border-amber-200/70 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
            <div className="flex items-start gap-2.5">
              <AlertCircle className="w-4 h-4 text-amber-700 shrink-0 mt-0.5" aria-hidden="true" />
              <div>
                <h2 className="text-sm font-semibold text-[#0F2740]">
                  Incidents Outside DEMO Basin Boundaries ({outOfBasinIncidents.length})
                </h2>
                <p className="text-xs text-slate-600 mt-0.5">
                  These records carry coordinates outside the synthetic basin grid (45.498°N–45.540°N,
                  122.692°W–122.642°W). FloodLens preserves their true coordinates and never forces
                  them onto the map.
                </p>
              </div>
            </div>
          </div>

          <ul className="divide-y divide-slate-100">
            {outOfBasinIncidents.map((inc) => {
              const isSelected = previewIncident?.id === inc.id;
              return (
                <li
                  key={inc.id}
                  className={`px-5 py-3.5 flex flex-col md:flex-row md:items-center justify-between gap-3 transition-colors ${
                    isSelected ? 'bg-[#F8FAFC]' : 'hover:bg-[#F8FAFC]'
                  }`}
                >
                  <div className="min-w-0 space-y-1">
                    <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-xs">
                      <span className="font-mono font-semibold text-[#0F2740]">{inc.id}</span>
                      <span className="text-slate-300" aria-hidden="true">
                        ·
                      </span>
                      <RecordOriginIndicator isDemo={inc.isDemo} />
                      <span className="text-slate-300" aria-hidden="true">
                        ·
                      </span>
                      <SeverityIndicator severity={inc.severity} />
                      <span className="text-slate-300" aria-hidden="true">
                        ·
                      </span>
                      <ReviewStatusIndicator status={inc.reviewStatus} />
                    </div>
                    <p className="text-sm font-semibold text-[#0F2740]">{inc.title}</p>
                    <p className="text-xs text-slate-500 flex flex-wrap items-center gap-x-2 gap-y-0.5">
                      <span>{inc.locationName}</span>
                      <span aria-hidden="true">·</span>
                      <span className="font-mono tabular-nums text-slate-600">
                        {isFiniteCoordinate(inc.latitude, inc.longitude)
                          ? `${inc.latitude.toFixed(4)}, ${inc.longitude.toFixed(4)}`
                          : 'Coordinates unavailable'}
                      </span>
                      <span aria-hidden="true">·</span>
                      <span className="tabular-nums">{formatRelativeTime(inc.reportedAt)}</span>
                    </p>
                  </div>

                  <div className="flex items-center gap-2 shrink-0">
                    <button
                      type="button"
                      onClick={() => {
                        setInspectedId(inc.id);
                        setHoveredIncidentId(null);
                      }}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-xs font-semibold text-[#0F2740] cursor-pointer whitespace-nowrap"
                    >
                      <Eye className="w-3.5 h-3.5 text-slate-500" aria-hidden="true" />
                      <span>Preview</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => onSelectIncident(inc.id)}
                      className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-[#0F9488] hover:bg-[#0D7F75] text-white text-xs font-semibold cursor-pointer whitespace-nowrap"
                    >
                      <span>View Details</span>
                      <ArrowUpRight className="w-3.5 h-3.5" aria-hidden="true" />
                    </button>
                  </div>
                </li>
              );
            })}
          </ul>
        </section>
      )}
    </div>
  );
}
