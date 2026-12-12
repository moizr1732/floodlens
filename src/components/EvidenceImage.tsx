import { useEffect, useState } from 'react';
import { CameraOff } from 'lucide-react';

interface EvidenceImageProps {
  src?: string;
  alt: string;
  className?: string;
  emptyLabel?: string;
}

export function EvidenceImage({
  src,
  alt,
  className = 'w-full h-56 object-cover',
  emptyLabel = 'No field photograph attached',
}: EvidenceImageProps) {
  const [hasError, setHasError] = useState(false);

  // Reset image load error state whenever the target evidence source changes
  useEffect(() => {
    setHasError(false);
  }, [src]);

  if (!src || hasError) {
    return (
      <div
        role="img"
        aria-label={emptyLabel}
        className={`flex flex-col items-center justify-center bg-[#F1F5F9] border border-slate-200/90 rounded-lg text-slate-600 p-6 text-center ${className}`}
      >
        <div className="w-10 h-10 rounded-lg bg-white border border-slate-200/80 flex items-center justify-center mb-2.5">
          <CameraOff className="w-5 h-5 text-slate-400" aria-hidden="true" />
        </div>
        <p className="text-xs font-semibold text-[#0F2740]">
          {hasError && src ? 'Field photograph unavailable' : emptyLabel}
        </p>
        <p className="text-xs text-slate-500 mt-1 max-w-[260px] leading-relaxed">
          Text observation, coordinates, and verification metadata remain intact for review.
        </p>
      </div>
    );
  }

  return (
    <img
      src={src}
      alt={alt}
      referrerPolicy="no-referrer"
      onError={() => setHasError(true)}
      className={`rounded-lg border border-slate-200/90 bg-slate-100 ${className}`}
    />
  );
}
