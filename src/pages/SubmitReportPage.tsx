import { useRef, useState, type ChangeEvent, type FormEvent } from 'react';
import { ImagePlus, Loader2, MapPin, Trash2 } from 'lucide-react';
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
}

const SECTOR_PRESETS: Array<{ label: string; sector: string; lat: number; lon: number }> = [
  { label: 'North Basin (DEMO Grid)', sector: 'North Basin', lat: 45.526, lon: -122.675 },
  { label: 'Central Channel (DEMO Grid)', sector: 'Central Channel', lat: 45.518, lon: -122.669 },
  { label: 'Harborfront (DEMO Grid)', sector: 'Harborfront', lat: 45.509, lon: -122.658 },
  { label: 'East Residential (DEMO Grid)', sector: 'East Residential', lat: 45.529, lon: -122.651 },
  { label: 'South Greenway (DEMO Grid)', sector: 'South Greenway', lat: 45.505, lon: -122.672 },
];

export function SubmitReportPage({
  geminiConfigured,
  onSubmitReport,
  onCancel,
}: SubmitReportPageProps) {
  const fileInputRef = useRef<HTMLInputElement>(null);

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
  const [runAiAnalysis, setRunAiAnalysis] = useState(geminiConfigured);
  const [submitting, setSubmitting] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const handleImageChange = async (e: ChangeEvent<HTMLInputElement>) => {
    setErrorMessage(null);
    const file = e.target.files?.[0];
    if (!file) return;

    setOptimizingImage(true);
    try {
      const optimized = await optimizeEvidenceImage(file);
      setEvidenceImageDataUrl(optimized.dataUrl);
      setEvidenceFileName(file.name);
      setEvidenceMetaText(
        `Optimized JPEG · ${optimized.width}×${optimized.height}px · ${Math.round(
          optimized.byteSize / 1024
        )} KB (from ${Math.round(optimized.originalByteSize / 1024)} KB)`
      );
    } catch (err) {
      setEvidenceImageDataUrl(undefined);
      setEvidenceFileName('');
      setEvidenceMetaText('');
      if (fileInputRef.current) fileInputRef.current.value = '';
      setErrorMessage(
        err instanceof Error
          ? err.message
          : 'Image optimization failed. Please retry with another photo.'
      );
    } finally {
      setOptimizingImage(false);
    }
  };

  const applyPreset = (preset: (typeof SECTOR_PRESETS)[number]) => {
    setSector(preset.sector);
    setLatitude(preset.lat.toFixed(4));
    setLongitude(preset.lon.toFixed(4));
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setErrorMessage(null);

    const latNum = Number(latitude);
    const lonNum = Number(longitude);
    if (!Number.isFinite(latNum) || !Number.isFinite(lonNum)) {
      setErrorMessage('Latitude and longitude must be valid decimal numbers.');
      return;
    }

    setSubmitting(true);
    try {
      await onSubmitReport({
        title: title.trim(),
        description: description.trim(),
        category,
        severity,
        locationName: locationName.trim(),
        sector: sector.trim() || 'Field Submission',
        latitude: latNum,
        longitude: lonNum,
        reportedBy: reportedBy.trim() || 'Field Reporter',
        evidenceImageDataUrl,
        evidenceCaption: evidenceCaption.trim() || undefined,
        runAiAnalysis,
      });
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : 'Unable to submit incident report.');
      setSubmitting(false);
    }
  };

  return (
    <div className="max-w-4xl mx-auto">
      <form
        onSubmit={handleSubmit}
        className="bg-white border border-slate-200 rounded-lg divide-y divide-slate-200"
      >
        <div className="p-6">
          <h2 className="text-lg font-bold text-[#0F2740]">Submit Flood Incident Report</h2>
          <p className="text-sm text-slate-500 mt-1">
            Submitted reports enter the queue as <span className="font-medium text-slate-700">Unverified</span> for human review. Do not submit real-world life-safety emergencies here.
          </p>
        </div>

        {/* Core Incident Details */}
        <div className="p-6 space-y-5">
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div className="md:col-span-2">
              <label htmlFor="report-title" className="block text-xs font-semibold text-slate-700 mb-1.5">
                Incident Summary Title <span className="text-red-600">*</span>
              </label>
              <input
                id="report-title"
                type="text"
                required
                maxLength={140}
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder="e.g., Standing water across eastbound lanes near Cedar Bridge"
                className="w-full px-3.5 py-2 text-sm bg-white border border-slate-200 rounded-md focus:outline-none focus:border-[#0F9488]"
              />
            </div>

            <div>
              <label htmlFor="report-category" className="block text-xs font-semibold text-slate-700 mb-1.5">
                Hazard Category
              </label>
              <select
                id="report-category"
                value={category}
                onChange={(e) => setCategory(e.target.value as HazardCategory)}
                className="w-full px-3.5 py-2 text-sm bg-white border border-slate-200 rounded-md focus:outline-none focus:border-[#0F9488]"
              >
                <option value="Road Flooding">Road Flooding</option>
                <option value="River Overflow">River Overflow</option>
                <option value="Drainage Backup">Drainage Backup</option>
                <option value="Coastal Surge">Coastal Surge</option>
                <option value="Infrastructure Risk">Infrastructure Risk</option>
              </select>
            </div>

            <div>
              <label htmlFor="report-severity" className="block text-xs font-semibold text-slate-700 mb-1.5">
                Initial Severity Estimate
              </label>
              <select
                id="report-severity"
                value={severity}
                onChange={(e) => setSeverity(e.target.value as SeverityLevel)}
                className="w-full px-3.5 py-2 text-sm bg-white border border-slate-200 rounded-md focus:outline-none focus:border-[#0F9488]"
              >
                <option value="critical">Critical — Impassable / Immediate structural risk</option>
                <option value="high">High — Significant flooding or rapid rise</option>
                <option value="medium">Medium — Localized ponding or drainage backup</option>
                <option value="low">Low — Minor runoff / advisory condition</option>
              </select>
            </div>

            <div className="md:col-span-2">
              <label htmlFor="report-description" className="block text-xs font-semibold text-slate-700 mb-1.5">
                Observed Conditions &amp; Description <span className="text-red-600">*</span>
              </label>
              <textarea
                id="report-description"
                required
                rows={4}
                maxLength={2000}
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                placeholder="Describe water depth reference points, flow direction, blocked access, or nearby infrastructure..."
                className="w-full px-3.5 py-2 text-sm bg-white border border-slate-200 rounded-md focus:outline-none focus:border-[#0F9488]"
              />
            </div>
          </div>
        </div>

        {/* Location & Reporter */}
        <div className="p-6 space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-sm font-semibold text-[#0F2740]">
              <MapPin className="w-4 h-4 text-[#0F9488]" aria-hidden="true" />
              <span>Location &amp; Coordinates</span>
            </div>
            <div className="flex flex-wrap gap-1.5">
              {SECTOR_PRESETS.map((preset) => (
                <button
                  key={preset.sector}
                  type="button"
                  onClick={() => applyPreset(preset)}
                  className="px-2.5 py-1 text-xs rounded border border-slate-200 bg-slate-50 hover:bg-slate-100 text-slate-700 cursor-pointer"
                >
                  {preset.sector}
                </button>
              ))}
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div>
              <label htmlFor="report-location" className="block text-xs font-semibold text-slate-700 mb-1.5">
                Location Name / Landmark <span className="text-red-600">*</span>
              </label>
              <input
                id="report-location"
                type="text"
                required
                value={locationName}
                onChange={(e) => setLocationName(e.target.value)}
                placeholder="e.g., Cedar St & 4th Ave Crossing"
                className="w-full px-3.5 py-2 text-sm bg-white border border-slate-200 rounded-md focus:outline-none focus:border-[#0F9488]"
              />
            </div>

            <div>
              <label htmlFor="report-sector" className="block text-xs font-semibold text-slate-700 mb-1.5">
                Operational Sector
              </label>
              <input
                id="report-sector"
                type="text"
                value={sector}
                onChange={(e) => setSector(e.target.value)}
                className="w-full px-3.5 py-2 text-sm bg-white border border-slate-200 rounded-md focus:outline-none focus:border-[#0F9488]"
              />
            </div>

            <div>
              <label htmlFor="report-lat" className="block text-xs font-semibold text-slate-700 mb-1.5">
                Latitude
              </label>
              <input
                id="report-lat"
                type="number"
                step="0.0001"
                value={latitude}
                onChange={(e) => setLatitude(e.target.value)}
                className="w-full px-3.5 py-2 text-sm font-mono tabular-nums bg-white border border-slate-200 rounded-md focus:outline-none focus:border-[#0F9488]"
              />
            </div>

            <div>
              <label htmlFor="report-lon" className="block text-xs font-semibold text-slate-700 mb-1.5">
                Longitude
              </label>
              <input
                id="report-lon"
                type="number"
                step="0.0001"
                value={longitude}
                onChange={(e) => setLongitude(e.target.value)}
                className="w-full px-3.5 py-2 text-sm font-mono tabular-nums bg-white border border-slate-200 rounded-md focus:outline-none focus:border-[#0F9488]"
              />
            </div>

            <div className="md:col-span-2">
              <label htmlFor="report-reporter" className="block text-xs font-semibold text-slate-700 mb-1.5">
                Reporter Name or Unit
              </label>
              <input
                id="report-reporter"
                type="text"
                value={reportedBy}
                onChange={(e) => setReportedBy(e.target.value)}
                placeholder="e.g., Field Observer Unit 12"
                className="w-full px-3.5 py-2 text-sm bg-white border border-slate-200 rounded-md focus:outline-none focus:border-[#0F9488]"
              />
            </div>
          </div>
        </div>

        {/* Photographic Evidence Upload */}
        <div className="p-6 space-y-4">
          <div className="flex items-center justify-between gap-2">
            <div>
              <h3 className="text-sm font-semibold text-[#0F2740]">Photographic Evidence</h3>
              <p className="text-xs text-slate-500 mt-0.5">
                JPEG, PNG, or WebP — resized client-side (max 1024px, optimized JPEG &le; 400 KB) for Firestore MVP storage
              </p>
            </div>
            {evidenceImageDataUrl && (
              <button
                type="button"
                onClick={() => {
                  setEvidenceImageDataUrl(undefined);
                  setEvidenceFileName('');
                  setEvidenceMetaText('');
                  if (fileInputRef.current) fileInputRef.current.value = '';
                }}
                className="inline-flex items-center gap-1.5 text-xs font-medium text-red-700 hover:text-red-800 cursor-pointer"
              >
                <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                <span>Remove image</span>
              </button>
            )}
          </div>

          <input
            ref={fileInputRef}
            type="file"
            accept="image/jpeg,image/png,image/webp"
            onChange={handleImageChange}
            className="hidden"
            id="evidence-upload-input"
          />

          {optimizingImage ? (
            <div className="flex flex-col items-center justify-center border border-dashed border-slate-300 rounded-lg p-8 bg-slate-50 text-center">
              <Loader2 className="w-7 h-7 text-[#0F9488] animate-spin mb-2" aria-hidden="true" />
              <span className="text-sm font-medium text-[#0F2740]">
                Resizing and optimizing photograph...
              </span>
              <span className="text-xs text-slate-500 mt-1">
                Target output &le; 400 KB JPEG
              </span>
            </div>
          ) : !evidenceImageDataUrl ? (
            <label
              htmlFor="evidence-upload-input"
              className="flex flex-col items-center justify-center border border-dashed border-slate-300 rounded-lg p-8 bg-slate-50 hover:bg-slate-100/70 transition-colors cursor-pointer text-center"
            >
              <ImagePlus className="w-8 h-8 text-slate-400 mb-2" aria-hidden="true" />
              <span className="text-sm font-medium text-[#0F2740]">
                Click to attach field photograph
              </span>
              <span className="text-xs text-slate-500 mt-1">
                Optional — text-only reports remain supported
              </span>
            </label>
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 items-start">
              <img
                src={evidenceImageDataUrl}
                alt="Uploaded evidence preview"
                className="w-full h-44 object-cover rounded-md border border-slate-200"
              />
              <div className="space-y-2">
                <p className="text-xs font-mono text-slate-700 truncate">
                  Attached: {evidenceFileName}
                </p>
                {evidenceMetaText && (
                  <p className="text-xs text-[#0F9488] font-medium">
                    {evidenceMetaText}
                  </p>
                )}
                <label htmlFor="evidence-caption" className="block text-xs font-semibold text-slate-700">
                  Photo Caption / Viewing Angle
                </label>
                <input
                  id="evidence-caption"
                  type="text"
                  value={evidenceCaption}
                  onChange={(e) => setEvidenceCaption(e.target.value)}
                  placeholder="e.g., Looking north toward rail bridge pillar"
                  className="w-full px-3 py-2 text-sm bg-white border border-slate-200 rounded-md focus:outline-none focus:border-[#0F9488]"
                />
              </div>
            </div>
          )}

          {errorMessage && (
            <p className="text-xs font-medium text-red-700 bg-red-50 border border-red-200 rounded-md px-3 py-2" role="alert">
              {errorMessage}
            </p>
          )}

          <label className="flex items-start gap-2.5 pt-2 cursor-pointer">
            <input
              type="checkbox"
              checked={runAiAnalysis}
              onChange={(e) => setRunAiAnalysis(e.target.checked)}
              className="mt-0.5 rounded border-slate-300 text-[#0F9488] focus:ring-[#0F9488]"
            />
            <span className="text-xs text-slate-700 leading-relaxed">
              <span className="font-semibold text-[#0F2740]">
                Run server-side Gemini multimodal analysis on submit
              </span>{' '}
              —{' '}
              {geminiConfigured
                ? 'Gemini API is active on the server and will inspect the text and image.'
                : 'Requires GEMINI_API_KEY in server Secrets; report will still be saved if unconfigured.'}
            </span>
          </label>
        </div>

        {/* Footer Actions */}
        <div className="p-6 bg-slate-50/70 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          {errorMessage ? (
            <p className="text-xs font-medium text-red-700">{errorMessage}</p>
          ) : (
            <span className="text-xs text-slate-500">
              Fields marked with <span className="text-red-600">*</span> are required.
            </span>
          )}

          <div className="flex items-center justify-end gap-3 shrink-0">
            <button
              type="button"
              onClick={onCancel}
              className="px-4 py-2 rounded-md border border-slate-200 bg-white hover:bg-slate-50 text-sm font-medium text-slate-700 cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={submitting || optimizingImage}
              className="inline-flex items-center gap-2 px-5 py-2 rounded-md bg-[#0F9488] hover:bg-[#0D7F75] disabled:opacity-60 text-white text-sm font-medium transition-colors cursor-pointer"
            >
              {submitting && <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />}
              <span>{submitting ? 'Submitting Report...' : 'Submit Incident Report'}</span>
            </button>
          </div>
        </div>
      </form>
    </div>
  );
}
