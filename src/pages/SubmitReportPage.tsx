import { useRef, useState, type ChangeEvent, type FormEvent } from 'react';
import {
  AlertCircle,
  Camera,
  CheckCircle2,
  Cpu,
  ImagePlus,
  Info,
  Loader2,
  Lock,
  LogIn,
  MapPin,
  RefreshCw,
  ShieldAlert,
  Trash2,
} from 'lucide-react';
import { optimizeEvidenceImage } from '../utils/imageOptimizer.ts';
import type {
  CreateIncidentPayload,
  HazardCategory,
  SeverityLevel,
} from '../types/incident.ts';

interface SubmitReportPageProps {
  geminiConfigured: boolean;
  onSubmitReport: (payload: CreateIncidentPayload) => Promise<void>;
  onCancel: () => void;
  isAuthenticated?: boolean;
  onRequireAuth?: () => void;
}

const SECTOR_PRESETS: Array<{ label: string; sector: string; lat: number; lon: number }> = [
  { label: 'North Basin', sector: 'North Basin', lat: 45.526, lon: -122.675 },
  { label: 'Central Channel', sector: 'Central Channel', lat: 45.518, lon: -122.669 },
  { label: 'Harborfront', sector: 'Harborfront', lat: 45.509, lon: -122.658 },
  { label: 'East Residential', sector: 'East Residential', lat: 45.529, lon: -122.651 },
  { label: 'South Greenway', sector: 'South Greenway', lat: 45.505, lon: -122.672 },
];

const DEMO_BASIN_BOUNDS = {
  minLat: 45.498,
  maxLat: 45.54,
  minLon: -122.692,
  maxLon: -122.642,
};

function isValidCoordinateBounds(lat: number, lon: number): boolean {
  return (
    Number.isFinite(lat) &&
    Number.isFinite(lon) &&
    lat >= -90 &&
    lat <= 90 &&
    lon >= -180 &&
    lon <= 180
  );
}

export function SubmitReportPage({
  geminiConfigured,
  onSubmitReport,
  onCancel,
  isAuthenticated = false,
  onRequireAuth,
}: SubmitReportPageProps) {
  const fileInputRef = useRef<HTMLInputElement>(null);
  const submitLockRef = useRef(false);

  const [title, setTitle] = useState('');
  const [category, setCategory] = useState<HazardCategory>('Road Flooding');
  const [severity, setSeverity] = useState<SeverityLevel>('high');
  const [locationName, setLocationName] = useState('');
  const [sector, setSector] = useState('North Basin');
  const [latitude, setLatitude] = useState('45.5240');
  const [longitude, setLongitude] = useState('-122.6740');
  const [reportedBy, setReportedBy] = useState('');
  const [description, setDescription] = useState('');
  const [evidenceImageDataUrl, setEvidenceImageDataUrl] = useState<string | undefined>(undefined);
  const [evidenceFileName, setEvidenceFileName] = useState<string>('');
  const [evidenceMetaText, setEvidenceMetaText] = useState<string>('');
  const [evidenceCaption, setEvidenceCaption] = useState('');
  const [optimizingImage, setOptimizingImage] = useState(false);
  const [optimizingFileName, setOptimizingFileName] = useState('');
  const [imageError, setImageError] = useState<string | null>(null);
  const [runAiAnalysis, setRunAiAnalysis] = useState(geminiConfigured);
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [submitSuccess, setSubmitSuccess] = useState<string | null>(null);

  const parsedLat = Number(latitude);
  const parsedLon = Number(longitude);
  const coordsValid =
    latitude.trim() !== '' &&
    longitude.trim() !== '' &&
    isValidCoordinateBounds(parsedLat, parsedLon);
  const coordsInDemoBasin =
    coordsValid &&
    parsedLat >= DEMO_BASIN_BOUNDS.minLat &&
    parsedLat <= DEMO_BASIN_BOUNDS.maxLat &&
    parsedLon >= DEMO_BASIN_BOUNDS.minLon &&
    parsedLon <= DEMO_BASIN_BOUNDS.maxLon;

  const section1Ready = title.trim().length > 0 && description.trim().length > 0;
  const section2Ready = locationName.trim().length > 0 && coordsValid;

  const handleImageChange = async (e: ChangeEvent<HTMLInputElement>) => {
    setImageError(null);
    setSubmitError(null);
    const file = e.target.files?.[0];
    if (!file) return;

    setOptimizingImage(true);
    setOptimizingFileName(file.name);
    try {
      const optimized = await optimizeEvidenceImage(file);
      const savedPct =
        optimized.originalByteSize > 0
          ? Math.max(
              0,
              Math.round((1 - optimized.byteSize / optimized.originalByteSize) * 100)
            )
          : 0;
      setEvidenceImageDataUrl(optimized.dataUrl);
      setEvidenceFileName(file.name);
      setEvidenceMetaText(
        `Optimized JPEG · ${optimized.width}×${optimized.height}px · ${Math.round(
          optimized.byteSize / 1024
        )} KB (from ${Math.round(optimized.originalByteSize / 1024)} KB${
          savedPct > 0 ? `, -${savedPct}%` : ''
        })`
      );
    } catch (err) {
      setEvidenceImageDataUrl(undefined);
      setEvidenceFileName('');
      setEvidenceMetaText('');
      if (fileInputRef.current) fileInputRef.current.value = '';
      setImageError(
        err instanceof Error
          ? err.message
          : 'Image optimization failed. Try another JPEG, PNG, or WebP photograph.'
      );
    } finally {
      setOptimizingImage(false);
      setOptimizingFileName('');
    }
  };

  const clearEvidenceImage = () => {
    setEvidenceImageDataUrl(undefined);
    setEvidenceFileName('');
    setEvidenceMetaText('');
    setEvidenceCaption('');
    setImageError(null);
    if (fileInputRef.current) fileInputRef.current.value = '';
  };

  const applyPreset = (preset: (typeof SECTOR_PRESETS)[number]) => {
    setSector(preset.sector);
    setLatitude(preset.lat.toFixed(4));
    setLongitude(preset.lon.toFixed(4));
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (submitLockRef.current || submitting || optimizingImage) return;

    if (!isAuthenticated) {
      setSubmitError('Please sign in to submit a field incident report.');
      onRequireAuth?.();
      return;
    }

    setSubmitError(null);
    setSubmitSuccess(null);

    const trimmedTitle = title.trim();
    const trimmedDesc = description.trim();
    const trimmedLocation = locationName.trim();

    if (!trimmedTitle || !trimmedDesc || !trimmedLocation) {
      setSubmitError(
        'Incident summary title, observed conditions description, and location name are required.'
      );
      return;
    }

    if (!coordsValid) {
      setSubmitError(
        'Coordinates must be valid decimal numbers: latitude between -90 and 90, longitude between -180 and 180.'
      );
      return;
    }

    submitLockRef.current = true;
    setSubmitting(true);
    try {
      await onSubmitReport({
        title: trimmedTitle,
        description: trimmedDesc,
        category,
        severity,
        locationName: trimmedLocation,
        sector: sector.trim() || 'Field Submission',
        latitude: parsedLat,
        longitude: parsedLon,
        reportedBy: reportedBy.trim() || 'Field Reporter',
        evidenceImageDataUrl,
        evidenceCaption: evidenceCaption.trim() || undefined,
        runAiAnalysis,
      });
      setSubmitSuccess(
        'Report submitted as Unverified and queued for human review. Opening incident details...'
      );
    } catch (err) {
      const message =
        err instanceof Error ? err.message : 'Unable to submit incident report. Please retry.';
      setSubmitError(message);
    } finally {
      submitLockRef.current = false;
      setSubmitting(false);
    }
  };

  return (
    <div className="max-w-4xl mx-auto space-y-5 min-w-0">
      {/* Intake Transparency & Non-Dispatch Banner */}
      <div className="bg-[#0F2740] text-slate-100 border border-[#173A59] rounded-xl p-5 flex flex-col sm:flex-row sm:items-start justify-between gap-4">
        <div className="space-y-1.5 min-w-0">
          <div className="flex items-center gap-2">
            <ShieldAlert className="w-4 h-4 text-[#5EEAD4] shrink-0" aria-hidden="true" />
            <h2 className="text-base sm:text-lg font-bold text-white">
              Submit Field Flood Incident Report
            </h2>
          </div>
          <p className="text-xs sm:text-sm text-slate-200 leading-relaxed">
            New submissions enter the triage queue as{' '}
            <strong className="font-semibold text-white">Unverified</strong> and require human
            corroboration. Submitting a report does not automatically verify an emergency or
            dispatch life-safety responders.
          </p>
        </div>

        {/* Guided Section Readiness Indicator */}
        <ol
          aria-label="Submission section readiness"
          className="flex flex-wrap sm:flex-col gap-x-3 gap-y-1.5 sm:gap-2 text-[11px] font-medium text-slate-300 shrink-0"
        >
          <li className="flex items-center gap-1.5 whitespace-nowrap">
            <CheckCircle2
              className={`w-3.5 h-3.5 shrink-0 ${
                section1Ready ? 'text-[#5EEAD4]' : 'text-slate-500'
              }`}
              aria-hidden="true"
            />
            <span className={section1Ready ? 'text-white' : ''}>01. Hazard</span>
          </li>
          <li className="flex items-center gap-1.5 whitespace-nowrap">
            <CheckCircle2
              className={`w-3.5 h-3.5 shrink-0 ${
                section2Ready ? 'text-[#5EEAD4]' : 'text-slate-500'
              }`}
              aria-hidden="true"
            />
            <span className={section2Ready ? 'text-white' : ''}>02. Location</span>
          </li>
          <li className="flex items-center gap-1.5 whitespace-nowrap">
            <Camera
              className={`w-3.5 h-3.5 shrink-0 ${
                evidenceImageDataUrl ? 'text-[#5EEAD4]' : 'text-slate-400'
              }`}
              aria-hidden="true"
            />
            <span className={evidenceImageDataUrl ? 'text-white' : ''}>03. Evidence (opt)</span>
          </li>
        </ol>
      </div>

      {/* Sign-In Required Notice for Unauthenticated Visitors */}
      {!isAuthenticated && (
        <div
          role="status"
          className="bg-amber-50 border border-amber-200 rounded-xl px-4 sm:px-5 py-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs sm:text-sm text-amber-950"
        >
          <div className="flex items-start gap-2.5 min-w-0">
            <Lock className="w-4 h-4 text-amber-700 shrink-0 mt-0.5" aria-hidden="true" />
            <p className="leading-relaxed">
              <strong className="font-semibold">Sign in required to submit reports.</strong>{' '}
              Signed-in citizens, reviewers, and admins can submit field incident reports for human
              triage.
            </p>
          </div>
          {onRequireAuth && (
            <button
              type="button"
              onClick={onRequireAuth}
              className="inline-flex items-center justify-center gap-1.5 px-3.5 py-2 rounded-lg bg-[#0F2740] hover:bg-[#173A59] text-white text-xs font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <LogIn className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Sign In</span>
            </button>
          )}
        </div>
      )}

      {/* Main Structured Intake Form */}
      <form
        onSubmit={handleSubmit}
        noValidate
        className="bg-white border border-slate-200/90 rounded-xl divide-y divide-slate-200/80 overflow-hidden"
      >
        {/* SECTION 01: Core Incident Details */}
        <section aria-labelledby="intake-step-1" className="p-5 sm:p-6 space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 id="intake-step-1" className="text-sm sm:text-base font-bold text-[#0F2740]">
                01. Hazard Classification &amp; Observed Conditions
              </h3>
              <p className="text-xs text-slate-500 mt-0.5">
                Title and observed conditions are required; original wording is preserved verbatim
                for human reviewers.
              </p>
            </div>
            <span className="text-xs text-slate-500">
              <span className="text-red-600 font-semibold">*</span> Required
            </span>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div className="md:col-span-2">
              <div className="flex items-center justify-between mb-1.5">
                <label
                  htmlFor="report-title"
                  className="text-xs font-semibold text-slate-700"
                >
                  Incident Summary Title <span className="text-red-600">*</span>
                </label>
                <span className="text-[11px] font-mono text-slate-400 tabular-nums">
                  {title.length}/140
                </span>
              </div>
              <input
                id="report-title"
                type="text"
                required
                maxLength={140}
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                disabled={submitting}
                placeholder="e.g., Standing water across eastbound lanes near Cedar Bridge"
                className="w-full px-3.5 py-2.5 text-sm bg-white border border-slate-200 rounded-lg text-[#0F2740] placeholder:text-slate-400 focus:outline-none focus:border-[#0F9488] disabled:bg-slate-50"
              />
            </div>

            <div>
              <label
                htmlFor="report-category"
                className="block text-xs font-semibold text-slate-700 mb-1.5"
              >
                Hazard Category <span className="font-normal text-slate-400">(Optional)</span>
              </label>
              <select
                id="report-category"
                value={category}
                onChange={(e) => setCategory(e.target.value as HazardCategory)}
                disabled={submitting}
                className="w-full px-3.5 py-2.5 text-sm bg-white border border-slate-200 rounded-lg text-[#0F2740] focus:outline-none focus:border-[#0F9488] disabled:bg-slate-50"
              >
                <option value="Road Flooding">Road Flooding</option>
                <option value="River Overflow">River Overflow</option>
                <option value="Drainage Backup">Drainage Backup</option>
                <option value="Coastal Surge">Coastal Surge</option>
                <option value="Infrastructure Risk">Infrastructure Risk</option>
              </select>
            </div>

            <div>
              <label
                htmlFor="report-severity"
                className="block text-xs font-semibold text-slate-700 mb-1.5"
              >
                Initial Severity Estimate{' '}
                <span className="font-normal text-slate-400">(Unverified)</span>
              </label>
              <select
                id="report-severity"
                value={severity}
                onChange={(e) => setSeverity(e.target.value as SeverityLevel)}
                disabled={submitting}
                className="w-full px-3.5 py-2.5 text-sm bg-white border border-slate-200 rounded-lg text-[#0F2740] focus:outline-none focus:border-[#0F9488] disabled:bg-slate-50"
              >
                <option value="critical">Critical — Impassable / Immediate structural risk</option>
                <option value="high">High — Significant flooding or rapid rise</option>
                <option value="medium">Medium — Localized ponding or drainage backup</option>
                <option value="low">Low — Minor runoff / advisory condition</option>
              </select>
            </div>

            <div className="md:col-span-2">
              <div className="flex items-center justify-between mb-1.5">
                <label
                  htmlFor="report-description"
                  className="text-xs font-semibold text-slate-700"
                >
                  Observed Conditions &amp; Description <span className="text-red-600">*</span>
                </label>
                <span className="text-[11px] font-mono text-slate-400 tabular-nums">
                  {description.length}/2000
                </span>
              </div>
              <textarea
                id="report-description"
                required
                rows={4}
                maxLength={2000}
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                disabled={submitting}
                placeholder="Describe water depth relative to curbs or tires, flow speed, blocked lanes, or nearby infrastructure..."
                className="w-full px-3.5 py-2.5 text-sm bg-white border border-slate-200 rounded-lg text-[#0F2740] placeholder:text-slate-400 focus:outline-none focus:border-[#0F9488] disabled:bg-slate-50"
              />
            </div>
          </div>
        </section>

        {/* SECTION 02: Location, Coordinates & Reporter */}
        <section aria-labelledby="intake-step-2" className="p-5 sm:p-6 space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3">
            <div>
              <h3
                id="intake-step-2"
                className="text-sm sm:text-base font-bold text-[#0F2740] flex items-center gap-2"
              >
                <MapPin className="w-4 h-4 text-[#0F9488] shrink-0" aria-hidden="true" />
                <span>02. Location, Coordinates &amp; Source</span>
              </h3>
              <p className="text-xs text-slate-500 mt-0.5">
                Location name is required; decimal coordinates accept any valid latitude (-90 to 90)
                and longitude (-180 to 180).
              </p>
            </div>
          </div>

          {/* Optional DEMO Basin Coordinate Presets */}
          <div className="rounded-lg bg-[#F8FAFC] border border-slate-200/80 p-3 space-y-2">
            <span className="block text-[11px] font-semibold text-slate-600">
              Optional DEMO Basin Coordinate Presets (for quick map plotting):
            </span>
            <div className="flex flex-wrap gap-1.5">
              {SECTOR_PRESETS.map((preset) => (
                <button
                  key={preset.sector}
                  type="button"
                  disabled={submitting}
                  onClick={() => applyPreset(preset)}
                  className="px-2.5 py-1.5 text-xs font-medium rounded-md border border-slate-200 bg-white hover:bg-slate-100 text-[#0F2740] transition-colors cursor-pointer disabled:opacity-50"
                >
                  {preset.label}
                </button>
              ))}
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div>
              <div className="flex items-center justify-between mb-1.5">
                <label
                  htmlFor="report-location"
                  className="text-xs font-semibold text-slate-700"
                >
                  Location Name / Landmark <span className="text-red-600">*</span>
                </label>
                <span className="text-[11px] font-mono text-slate-400 tabular-nums">
                  {locationName.length}/140
                </span>
              </div>
              <input
                id="report-location"
                type="text"
                required
                maxLength={140}
                value={locationName}
                onChange={(e) => setLocationName(e.target.value)}
                disabled={submitting}
                placeholder="e.g., Cedar St & 4th Ave Crossing"
                className="w-full px-3.5 py-2.5 text-sm bg-white border border-slate-200 rounded-lg text-[#0F2740] placeholder:text-slate-400 focus:outline-none focus:border-[#0F9488] disabled:bg-slate-50"
              />
            </div>

            <div>
              <label
                htmlFor="report-sector"
                className="block text-xs font-semibold text-slate-700 mb-1.5"
              >
                Operational Sector{' '}
                <span className="font-normal text-slate-400">(Optional · defaults to Field Submission)</span>
              </label>
              <input
                id="report-sector"
                type="text"
                maxLength={80}
                value={sector}
                onChange={(e) => setSector(e.target.value)}
                disabled={submitting}
                className="w-full px-3.5 py-2.5 text-sm bg-white border border-slate-200 rounded-lg text-[#0F2740] focus:outline-none focus:border-[#0F9488] disabled:bg-slate-50"
              />
            </div>

            <div>
              <label
                htmlFor="report-lat"
                className="block text-xs font-semibold text-slate-700 mb-1.5"
              >
                Latitude (Decimal, -90 to 90)
              </label>
              <input
                id="report-lat"
                type="number"
                step="0.0001"
                min={-90}
                max={90}
                value={latitude}
                onChange={(e) => setLatitude(e.target.value)}
                disabled={submitting}
                className="w-full px-3.5 py-2.5 text-sm font-mono tabular-nums bg-white border border-slate-200 rounded-lg text-[#0F2740] focus:outline-none focus:border-[#0F9488] disabled:bg-slate-50"
              />
            </div>

            <div>
              <label
                htmlFor="report-lon"
                className="block text-xs font-semibold text-slate-700 mb-1.5"
              >
                Longitude (Decimal, -180 to 180)
              </label>
              <input
                id="report-lon"
                type="number"
                step="0.0001"
                min={-180}
                max={180}
                value={longitude}
                onChange={(e) => setLongitude(e.target.value)}
                disabled={submitting}
                className="w-full px-3.5 py-2.5 text-sm font-mono tabular-nums bg-white border border-slate-200 rounded-lg text-[#0F2740] focus:outline-none focus:border-[#0F9488] disabled:bg-slate-50"
              />
            </div>

            {/* Coordinate Feedback Hint */}
            <div className="md:col-span-2 text-xs flex items-start gap-2 text-slate-600">
              <Info className="w-3.5 h-3.5 text-slate-400 shrink-0 mt-0.5" aria-hidden="true" />
              <span>
                {!coordsValid ? (
                  <span className="text-red-700 font-medium">
                    Enter valid decimal latitude (-90..90) and longitude (-180..180).
                  </span>
                ) : coordsInDemoBasin ? (
                  'Coordinates fall inside the DEMO Basin Grid and will plot directly on the tactical map.'
                ) : (
                  'Coordinates fall outside the DEMO Basin Grid — FloodLens will save your exact coordinates and list the incident cleanly in the out-of-bounds disclosure panel.'
                )}
              </span>
            </div>

            <div className="md:col-span-2">
              <label
                htmlFor="report-reporter"
                className="block text-xs font-semibold text-slate-700 mb-1.5"
              >
                Reporter Name or Unit{' '}
                <span className="font-normal text-slate-400">(Optional · defaults to Field Reporter)</span>
              </label>
              <input
                id="report-reporter"
                type="text"
                maxLength={80}
                value={reportedBy}
                onChange={(e) => setReportedBy(e.target.value)}
                disabled={submitting}
                placeholder="e.g., Field Observer Unit 12 or Community Volunteer"
                className="w-full px-3.5 py-2.5 text-sm bg-white border border-slate-200 rounded-lg text-[#0F2740] placeholder:text-slate-400 focus:outline-none focus:border-[#0F9488] disabled:bg-slate-50"
              />
            </div>
          </div>
        </section>

        {/* SECTION 03: Photographic Evidence & AI Advisory Option */}
        <section aria-labelledby="intake-step-3" className="p-5 sm:p-6 space-y-4">
          <div className="flex flex-wrap items-start justify-between gap-2">
            <div>
              <h3 id="intake-step-3" className="text-sm sm:text-base font-bold text-[#0F2740]">
                03. Photographic Evidence &amp; AI Screening{' '}
                <span className="font-normal text-xs text-slate-400">(Optional)</span>
              </h3>
              <p className="text-xs text-slate-500 mt-0.5">
                JPEG, PNG, or WebP (max 15 MB input) — optimized client-side to &le; 1024px and
                &le; 400 KB JPEG before upload.
              </p>
            </div>
            {evidenceImageDataUrl && !optimizingImage && (
              <div className="flex items-center gap-3">
                <button
                  type="button"
                  disabled={submitting}
                  onClick={() => fileInputRef.current?.click()}
                  className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#0F9488] hover:text-[#0D7F75] cursor-pointer disabled:opacity-50"
                >
                  <RefreshCw className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>Replace</span>
                </button>
                <button
                  type="button"
                  disabled={submitting}
                  onClick={clearEvidenceImage}
                  className="inline-flex items-center gap-1.5 text-xs font-semibold text-red-700 hover:text-red-800 cursor-pointer disabled:opacity-50"
                >
                  <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>Remove</span>
                </button>
              </div>
            )}
          </div>

          <input
            ref={fileInputRef}
            type="file"
            accept="image/jpeg,image/png,image/webp"
            onChange={handleImageChange}
            disabled={submitting || optimizingImage}
            className="hidden"
            id="evidence-upload-input"
          />

          {optimizingImage ? (
            <div
              role="status"
              aria-live="polite"
              className="flex flex-col items-center justify-center border border-dashed border-[#0F9488]/60 rounded-xl p-8 bg-[#F0FDFA]/70 text-center space-y-1.5"
            >
              <Loader2 className="w-7 h-7 text-[#0F9488] animate-spin" aria-hidden="true" />
              <span className="text-sm font-semibold text-[#0F2740]">
                Optimizing photograph in browser...
              </span>
              <span className="text-xs text-slate-600 truncate max-w-full">
                {optimizingFileName} · resizing to &le; 1024px and compressing to &le; 400 KB JPEG
              </span>
            </div>
          ) : !evidenceImageDataUrl ? (
            <label
              htmlFor="evidence-upload-input"
              className={`flex flex-col items-center justify-center border border-dashed border-slate-300 rounded-xl p-7 sm:p-8 bg-[#F8FAFC] hover:bg-slate-100/80 transition-colors text-center ${
                submitting ? 'opacity-60 pointer-events-none' : 'cursor-pointer'
              }`}
            >
              <div className="w-11 h-11 rounded-lg bg-white border border-slate-200 flex items-center justify-center mb-2.5">
                <ImagePlus className="w-5 h-5 text-[#0F9488]" aria-hidden="true" />
              </div>
              <span className="text-sm font-semibold text-[#0F2740]">
                Click to attach a field photograph
              </span>
              <span className="text-xs text-slate-500 mt-1">
                Optional — text-only reports remain fully supported
              </span>
            </label>
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-12 gap-4 items-start rounded-xl border border-slate-200/90 bg-[#F8FAFC] p-3.5">
              <div className="sm:col-span-5 rounded-lg overflow-hidden bg-[#0B1D30] border border-[#173A59]">
                <img
                  src={evidenceImageDataUrl}
                  alt="Optimized field evidence preview"
                  className="w-full h-44 object-cover"
                />
              </div>
              <div className="sm:col-span-7 space-y-3 min-w-0">
                <div className="space-y-1">
                  <p className="text-xs font-mono font-semibold text-[#0F2740] truncate">
                    {evidenceFileName}
                  </p>
                  {evidenceMetaText && (
                    <p className="text-xs font-medium text-[#0F766E] tabular-nums">
                      {evidenceMetaText}
                    </p>
                  )}
                </div>

                <div>
                  <div className="flex items-center justify-between mb-1">
                    <label
                      htmlFor="evidence-caption"
                      className="text-xs font-semibold text-slate-700"
                    >
                      Photo Caption / Viewing Angle{' '}
                      <span className="font-normal text-slate-400">(Optional)</span>
                    </label>
                    <span className="text-[11px] font-mono text-slate-400 tabular-nums">
                      {evidenceCaption.length}/180
                    </span>
                  </div>
                  <input
                    id="evidence-caption"
                    type="text"
                    maxLength={180}
                    value={evidenceCaption}
                    onChange={(e) => setEvidenceCaption(e.target.value)}
                    disabled={submitting}
                    placeholder="e.g., Looking north toward rail bridge pillar"
                    className="w-full px-3 py-2 text-sm bg-white border border-slate-200 rounded-lg focus:outline-none focus:border-[#0F9488] disabled:bg-slate-50"
                  />
                </div>
              </div>
            </div>
          )}

          {imageError && (
            <div
              role="alert"
              className="flex items-start gap-2.5 text-xs font-medium text-red-800 bg-red-50 border border-red-200 rounded-lg px-3.5 py-2.5"
            >
              <AlertCircle className="w-4 h-4 text-red-600 shrink-0 mt-0.5" aria-hidden="true" />
              <span>{imageError}</span>
            </div>
          )}

          {/* Optional Server-Side Gemini Advisory Analysis */}
          <label className="flex items-start gap-3 p-3.5 rounded-lg bg-[#F8FAFC] border border-slate-200/80 cursor-pointer">
            <input
              type="checkbox"
              checked={runAiAnalysis}
              onChange={(e) => setRunAiAnalysis(e.target.checked)}
              disabled={submitting}
              className="mt-0.5 rounded border-slate-300 text-[#0F9488] focus:ring-[#0F9488]"
            />
            <span className="text-xs text-slate-700 leading-relaxed">
              <span className="inline-flex items-center gap-1.5 font-semibold text-[#0F2740]">
                <Cpu className="w-3.5 h-3.5 text-[#0F9488]" aria-hidden="true" />
                <span>Run server-side Gemini multimodal advisory analysis on submit</span>
              </span>
              <span className="block text-slate-500 mt-0.5">
                {geminiConfigured
                  ? 'Gemini API is active on the server and will generate advisory hazard notes. Human verification is still required.'
                  : 'Requires GEMINI_KEY_API or GEMINI_API_KEY in server Secrets. Your report will still be saved if AI is unavailable.'}
              </span>
            </span>
          </label>
        </section>

        {/* Submission Feedback & Footer Actions */}
        <div className="p-5 sm:p-6 bg-[#F8FAFC] space-y-4">
          {submitError && (
            <div
              role="alert"
              className="flex items-start gap-2.5 text-xs sm:text-sm font-medium text-red-900 bg-red-50 border border-red-200 rounded-lg px-4 py-3"
            >
              <AlertCircle className="w-4 h-4 text-red-600 shrink-0 mt-0.5" aria-hidden="true" />
              <span>{submitError}</span>
            </div>
          )}

          {submitSuccess && (
            <div
              role="status"
              className="flex items-start gap-2.5 text-xs sm:text-sm font-medium text-emerald-900 bg-emerald-50 border border-emerald-200 rounded-lg px-4 py-3"
            >
              <CheckCircle2 className="w-4 h-4 text-[#15803D] shrink-0 mt-0.5" aria-hidden="true" />
              <span>{submitSuccess}</span>
            </div>
          )}

          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <p className="text-xs text-slate-500">
              Submitted reports are saved as <strong className="text-[#0F2740]">Unverified</strong>{' '}
              and screened automatically for nearby duplicates.
            </p>

            <div className="flex flex-col-reverse sm:flex-row sm:items-center justify-end gap-2.5 sm:gap-3 shrink-0 w-full sm:w-auto">
              <button
                type="button"
                onClick={onCancel}
                disabled={submitting}
                className="w-full sm:w-auto px-4 py-2.5 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 disabled:opacity-50 text-sm font-semibold text-slate-700 transition-colors cursor-pointer"
              >
                Cancel
              </button>
              {!isAuthenticated ? (
                <button
                  type="button"
                  onClick={() => onRequireAuth?.()}
                  className="w-full sm:w-auto inline-flex items-center justify-center gap-2 px-5 py-2.5 rounded-lg bg-[#0F2740] hover:bg-[#173A59] text-white text-sm font-semibold transition-colors cursor-pointer whitespace-nowrap"
                >
                  <LogIn className="w-4 h-4" aria-hidden="true" />
                  <span>Sign In to Submit Report</span>
                </button>
              ) : (
                <button
                  type="submit"
                  disabled={submitting || optimizingImage}
                  className="w-full sm:w-auto inline-flex items-center justify-center gap-2 px-5 py-2.5 rounded-lg bg-[#0F9488] hover:bg-[#0D7F75] disabled:opacity-60 text-white text-sm font-semibold transition-colors cursor-pointer disabled:cursor-not-allowed whitespace-nowrap"
                >
                  {submitting && <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />}
                  <span>
                    {submitting
                      ? 'Submitting Report...'
                      : optimizingImage
                        ? 'Optimizing Photo...'
                        : 'Submit Incident Report'}
                  </span>
                </button>
              )}
            </div>
          </div>
        </div>
      </form>
    </div>
  );
}
