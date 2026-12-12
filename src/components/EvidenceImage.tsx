import { useState } from 'react';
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

  if (!src || hasError) {
    return (
      <div
        className={`flex flex-col items-center justify-center bg-slate-100 border border-slate-200 rounded-md text-slate-500 p-6 text-center ${className}`}
      >
        <CameraOff className="w-7 h-7 text-slate-400 mb-2" aria-hidden="true" />
        <p className="text-xs font-medium text-slate-600">{emptyLabel}</p>
        <p className="text-xs text-slate-400 mt-0.5">
          Text observation and coordinate metadata remain available for review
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
      className={`rounded-md border border-slate-200 bg-slate-100 ${className}`}
    />
  );
}
